import { getClientIp, getRequestHostname } from "@/lib/client-ip";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export const TURNSTILE_ACTION = "otp-request";

function turnstileConfigured(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY?.trim() && process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim());
}

function allowedHostnames(requestHost: string | null): Set<string> {
  const hosts = new Set<string>();
  if (requestHost) hosts.add(requestHost);
  for (const extra of (process.env.TURNSTILE_HOSTNAMES ?? "").split(",")) {
    const hostname = extra.trim().toLowerCase().replace(/:\d+$/, "");
    if (hostname) hosts.add(hostname);
  }
  if (process.env.NODE_ENV !== "production") {
    hosts.add("localhost");
    hosts.add("127.0.0.1");
  }
  return hosts;
}

/**
 * Verify a Turnstile token on the code-request step.
 * Production fails closed when keys are missing. Local dev skips the check
 * so the site can still be run without Cloudflare credentials.
 */
export async function verifyTurnstileToken(
  token: string | undefined | null
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!turnstileConfigured()) {
    if (process.env.NODE_ENV === "production") {
      console.error("[turnstile] keys are not configured");
      return { ok: false, error: "Verification is temporarily unavailable. Please try again later." };
    }
    console.warn("[turnstile] keys missing — skipping bot check in non-production");
    return { ok: true };
  }

  if (typeof token !== "string" || token.length === 0 || token.length > 2048) {
    return { ok: false, error: "Please complete the bot check and try again." };
  }

  const secret = process.env.TURNSTILE_SECRET_KEY!.trim();
  const remoteip = await getClientIp();
  const requestHost = await getRequestHostname();
  const hostnames = allowedHostnames(requestHost);

  let result: { success?: boolean; action?: string; hostname?: string };
  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        secret,
        response: token,
        ...(remoteip && remoteip !== "unknown" ? { remoteip } : {}),
      }),
    });
    if (!response.ok) throw new Error(`siteverify ${response.status}`);
    result = (await response.json()) as { success?: boolean; action?: string; hostname?: string };
  } catch (err) {
    console.error("[turnstile] siteverify failed:", err instanceof Error ? err.message : err);
    return { ok: false, error: "Please complete the bot check and try again." };
  }

  const hostname = (result.hostname ?? "").toLowerCase();
  if (result.success !== true || result.action !== TURNSTILE_ACTION || !hostnames.has(hostname)) {
    return { ok: false, error: "Please complete the bot check and try again." };
  }
  return { ok: true };
}
