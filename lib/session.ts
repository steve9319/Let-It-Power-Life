import crypto from "crypto";
import { cookies } from "next/headers";
import { db } from "@/lib/db";

const MIN_SECRET_LENGTH = 32;
const DEV_FALLBACK_SECRET = "dev-only-secret-not-for-production!!";

const REQUESTOR_COOKIE = "lipl_requestor";
const ADMIN_COOKIE = "lipl_admin";
const REQUESTOR_MAX_AGE_SEC = 60 * 60 * 2; // 2 hours
const ADMIN_MAX_AGE_SEC = 60 * 60 * 8; // 8 hours

type SessionType = "admin" | "requestor";

type SessionPayload = {
  t: SessionType;
  s: string;
  exp: number;
  ver: number;
};

export function sessionSecret(): string {
  const value = (process.env.SESSION_SECRET ?? "").trim();
  if (process.env.NODE_ENV === "production") {
    if (value.length < MIN_SECRET_LENGTH) {
      throw new Error("SESSION_SECRET must be set to at least 32 characters in production.");
    }
    return value;
  }
  if (value.length >= MIN_SECRET_LENGTH) return value;
  if (value) return value;
  return DEV_FALLBACK_SECRET;
}

function hmac(value: string): string {
  return crypto.createHmac("sha256", sessionSecret()).update(value).digest("hex");
}

export function sign(value: string): string {
  const sig = hmac(value);
  return `${Buffer.from(value).toString("base64url")}.${sig}`;
}

export function unsign(token: string | undefined | null): string | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot < 0) return null;
  const value = Buffer.from(token.slice(0, dot), "base64url").toString();
  const expected = hmac(value);
  const given = token.slice(dot + 1);
  if (expected.length !== given.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given))) return null;
  return value;
}

function parsePayload(raw: string | null): SessionPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SessionPayload;
    if (parsed.t !== "admin" && parsed.t !== "requestor") return null;
    if (typeof parsed.s !== "string" || !parsed.s) return null;
    if (typeof parsed.exp !== "number" || typeof parsed.ver !== "number") return null;
    if (parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function sessionKey(type: SessionType, subject: string): string {
  return type === "admin" ? "admin" : `requestor:${subject}`;
}

async function currentVersion(type: SessionType, subject: string): Promise<number> {
  const row = await db.sessionVersion.findUnique({ where: { id: sessionKey(type, subject) } });
  return row?.version ?? 1;
}

async function bumpVersion(type: SessionType, subject: string): Promise<number> {
  const id = sessionKey(type, subject);
  const row = await db.sessionVersion.upsert({
    where: { id },
    create: { id, version: 2 },
    update: { version: { increment: 1 } },
  });
  return row.version;
}

async function issueCookie(name: string, type: SessionType, subject: string, maxAge: number) {
  const ver = await currentVersion(type, subject);
  const payload: SessionPayload = {
    t: type,
    s: subject,
    exp: Date.now() + maxAge * 1000,
    ver,
  };
  const jar = await cookies();
  jar.set(name, sign(JSON.stringify(payload)), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge,
    path: "/",
  });
}

async function readSession(name: string, type: SessionType): Promise<SessionPayload | null> {
  const jar = await cookies();
  const payload = parsePayload(unsign(jar.get(name)?.value));
  if (!payload || payload.t !== type) return null;
  const ver = await currentVersion(type, payload.s);
  if (payload.ver !== ver) return null;
  return payload;
}

export async function setRequestorEmail(email: string) {
  await issueCookie(REQUESTOR_COOKIE, "requestor", email.toLowerCase(), REQUESTOR_MAX_AGE_SEC);
}

export async function getRequestorEmail(): Promise<string | null> {
  const payload = await readSession(REQUESTOR_COOKIE, "requestor");
  return payload?.s ?? null;
}

export async function clearRequestorEmail() {
  const email = await getRequestorEmail();
  if (email) await bumpVersion("requestor", email);
  const jar = await cookies();
  jar.delete(REQUESTOR_COOKIE);
}

export async function setAdminSession() {
  await issueCookie(ADMIN_COOKIE, "admin", "admin", ADMIN_MAX_AGE_SEC);
}

export async function isAdmin(): Promise<boolean> {
  const payload = await readSession(ADMIN_COOKIE, "admin");
  return payload?.s === "admin";
}

export async function clearAdminSession() {
  await bumpVersion("admin", "admin");
  const jar = await cookies();
  jar.delete(ADMIN_COOKIE);
}
