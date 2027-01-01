import { headers } from "next/headers";

/** Best-effort client IP from the incoming request (Vercel / proxies). */
export async function getClientIp(): Promise<string> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 128);
  }
  const realIp = h.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 128);
  return "unknown";
}

export async function getRequestHostname(): Promise<string | null> {
  const h = await headers();
  const raw = (h.get("x-forwarded-host") || h.get("host") || "").split(",")[0]?.trim().toLowerCase();
  if (!raw) return null;
  return raw.replace(/:\d+$/, "");
}
