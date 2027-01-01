import crypto from "crypto";
import { db } from "@/lib/db";
import { sendOtpEmail } from "@/lib/mail";
import { consumeRateLimits } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/client-ip";
import { sessionSecret } from "@/lib/session";
import { verifyTurnstileToken } from "@/lib/turnstile";

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_ATTEMPTS = 5;
const RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const EMAIL_RATE_MAX = 3;
const IP_RATE_MAX = 10;
const GLOBAL_RATE_MAX = 40;
const GENERIC_SEND_ERROR =
  "We couldn't send the verification email right now. Please try again shortly, or contact us if it persists.";

function hashOtp(email: string, code: string): string {
  return crypto.createHmac("sha256", sessionSecret()).update(`${email}:${code}`).digest("hex");
}

function hashesEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export async function requestOtp(
  rawEmail: string,
  turnstileToken?: string
): Promise<{ ok: boolean; error?: string }> {
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return { ok: false, error: "Please enter a valid email address." };
  }

  const bot = await verifyTurnstileToken(turnstileToken);
  if (!bot.ok) return bot;

  const ip = await getClientIp();
  const allowed = await consumeRateLimits([
    { bucket: `otp:email:${email}`, max: EMAIL_RATE_MAX, windowMs: RATE_WINDOW_MS },
    { bucket: `otp:ip:${ip}`, max: IP_RATE_MAX, windowMs: RATE_WINDOW_MS },
    { bucket: "otp:global", max: GLOBAL_RATE_MAX, windowMs: RATE_WINDOW_MS },
  ]);
  if (!allowed) {
    return { ok: false, error: "Too many codes requested. Please wait 15 minutes and try again." };
  }

  const now = new Date();
  await db.otp.deleteMany({ where: { expiresAt: { lt: now } } });
  await db.otp.updateMany({
    where: { email, consumed: false },
    data: { consumed: true },
  });

  const code = crypto.randomInt(100000, 1000000).toString();
  await db.otp.create({
    data: { email, code: hashOtp(email, code), expiresAt: new Date(Date.now() + OTP_TTL_MS) },
  });
  try {
    await sendOtpEmail(email, code);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.error("[otp] email send failed:", detail);
    return { ok: false, error: GENERIC_SEND_ERROR };
  }
  return { ok: true };
}

export async function verifyOtp(rawEmail: string, rawCode: string): Promise<{ ok: boolean; error?: string }> {
  const email = rawEmail.trim().toLowerCase();
  const code = rawCode.trim();
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, error: "Incorrect code. Please check and try again." };
  }

  const otp = await db.otp.findFirst({
    where: { email, consumed: false, expiresAt: { gte: new Date() } },
    orderBy: { createdAt: "desc" },
  });
  if (!otp) return { ok: false, error: "Code expired or not found. Please request a new code." };

  const reserved = await db.otp.updateMany({
    where: { id: otp.id, consumed: false, attempts: { lt: MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (reserved.count !== 1) {
    return { ok: false, error: "Too many wrong attempts. Please request a new code." };
  }

  if (!hashesEqual(otp.code, hashOtp(email, code))) {
    return { ok: false, error: "Incorrect code. Please check and try again." };
  }

  const consumed = await db.otp.updateMany({
    where: { id: otp.id, consumed: false },
    data: { consumed: true },
  });
  if (consumed.count !== 1) {
    return { ok: false, error: "Code expired or not found. Please request a new code." };
  }
  return { ok: true };
}
