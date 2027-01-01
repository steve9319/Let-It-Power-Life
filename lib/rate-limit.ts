import { db } from "@/lib/db";

export type RateLimitRule = {
  bucket: string;
  max: number;
  windowMs: number;
};

/**
 * Record one hit and reject if any bucket is over its limit.
 * Insert-then-count is fail-closed under concurrency: two overlapping
 * requests can both be rejected, but they cannot both sneak past the cap.
 */
export async function consumeRateLimits(rules: RateLimitRule[]): Promise<boolean> {
  const now = new Date();
  const createdIds: string[] = [];

  try {
    for (const rule of rules) {
      const since = new Date(now.getTime() - rule.windowMs);
      await db.rateLimitEvent.deleteMany({
        where: { bucket: rule.bucket, createdAt: { lt: since } },
      });
      const event = await db.rateLimitEvent.create({ data: { bucket: rule.bucket } });
      createdIds.push(event.id);
      const count = await db.rateLimitEvent.count({
        where: { bucket: rule.bucket, createdAt: { gte: since } },
      });
      if (count > rule.max) {
        await db.rateLimitEvent.deleteMany({ where: { id: { in: createdIds } } });
        return false;
      }
    }
    return true;
  } catch (err) {
    if (createdIds.length > 0) {
      await db.rateLimitEvent.deleteMany({ where: { id: { in: createdIds } } }).catch(() => undefined);
    }
    throw err;
  }
}

export async function countRateLimit(bucket: string, windowMs: number): Promise<number> {
  const since = new Date(Date.now() - windowMs);
  return db.rateLimitEvent.count({
    where: { bucket, createdAt: { gte: since } },
  });
}
