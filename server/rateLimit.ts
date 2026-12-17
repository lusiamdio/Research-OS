import type { Request } from 'express';
import { checkRateLimitInDb } from './db.ts';

/**
 * Extracts the client IP as resolved by Express (with `trust proxy` set to 1,
 * Express returns the rightmost X-Forwarded-For hop added by the trusted proxy,
 * ignoring spoofed leftmost entries).
 */
export function getClientIp(req: Request): string {
  const raw = String(req.ip || req.socket?.remoteAddress || 'unknown').trim();
  const normalized = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  return (normalized || 'unknown').slice(0, 64);
}

export async function checkRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
}): Promise<{ allowed: boolean; retryAfterSec: number }> {
  return checkRateLimitInDb(params);
}
