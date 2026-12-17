import type { Request } from 'express';

interface RateBucket {
  count: number;
  resetAt: number;
}

const MAX_BUCKETS = 10_000;
const globalStore = globalThis as typeof globalThis & {
  __silaciaRateBuckets?: Map<string, RateBucket>;
};
const buckets = (globalStore.__silaciaRateBuckets ??= new Map<string, RateBucket>());

export function getClientIp(req: Request): string {
  return String(req.ip || req.socket?.remoteAddress || 'unknown')
    .trim()
    .slice(0, 64);
}

function pruneExpired(now: number): void {
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.resetAt <= now) {
      buckets.delete(key);
    }
  }
  while (buckets.size >= MAX_BUCKETS) {
    const oldest = buckets.keys().next().value;
    if (!oldest) break;
    buckets.delete(oldest);
  }
}

export function checkRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
}): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  if (buckets.size >= MAX_BUCKETS) {
    pruneExpired(now);
  }
  const existing = buckets.get(params.key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(params.key, { count: 1, resetAt: now + params.windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= params.limit) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}
