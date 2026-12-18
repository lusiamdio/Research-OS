import net from 'node:net';
import type { Request } from 'express';
import { checkRateLimitInDb } from './db.ts';

const ALLOWED_CLIENT_IP_HEADERS = new Set([
  'cf-connecting-ip',
  'true-client-ip',
  'fastly-client-ip',
  'fly-client-ip',
  'x-envoy-external-address',
  'x-real-ip',
  'x-client-ip',
]);

function normalizeIp(raw: string | undefined | null): string {
  const trimmed = String(raw || '').trim();
  const unwrapped = trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
  return unwrapped.slice(0, 64);
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  const normalized = normalizeIp(ip).toLowerCase();
  if (!normalized) return false;
  if (normalized === '::1' || normalized === 'localhost') return true;
  const v = net.isIP(normalized);
  if (v === 4) {
    const [a, b] = normalized.split('.').map(Number);
    if (a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT used by managed proxies
    return false;
  }
  if (v === 6) {
    return (
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    );
  }
  return false;
}

/**
 * Returns the configured single-IP platform header name if explicitly set to an
 * allowlisted header via TRUSTED_CLIENT_IP_HEADER.
 */
export function getConfiguredClientIpHeader(): string | null {
  const raw = (process.env.TRUSTED_CLIENT_IP_HEADER || '').trim().toLowerCase();
  return ALLOWED_CLIENT_IP_HEADERS.has(raw) ? raw : null;
}

/**
 * True only when running behind an explicitly configured reverse proxy
 * (TRUST_PROXY=true/1, an allowlisted TRUSTED_CLIENT_IP_HEADER, or Google Cloud Run's K_SERVICE).
 */
export function isTrustedProxyEnabled(): boolean {
  const flag = (process.env.TRUST_PROXY || '').trim().toLowerCase();
  if (flag === 'false' || flag === '0') return false;
  if (flag === 'true' || flag === '1') return true;
  if (getConfiguredClientIpHeader() !== null) return true;
  return Boolean((process.env.K_SERVICE || '').trim());
}

/**
 * True when both proxy trust is enabled and the immediate TCP peer is a
 * loopback/private/link-local proxy address (never a direct public caller).
 */
export function isTrustedProxyRequest(req: Request): boolean {
  if (!isTrustedProxyEnabled()) return false;
  const peer = normalizeIp(req.socket?.remoteAddress);
  return isPrivateOrLoopbackIp(peer);
}

/**
 * Extracts the client IP without trusting caller-supplied X-Forwarded-For on
 * direct connections. Proxy headers are read only when the server is behind a
 * trusted proxy (and the TCP peer is a private/loopback proxy address), using
 * TRUSTED_CLIENT_IP_HEADER if set or the rightmost X-Forwarded-For hop added
 * by the platform edge.
 */
export function getClientIp(req: Request): string {
  const peer = normalizeIp(req.socket?.remoteAddress);
  if (isTrustedProxyEnabled() && isPrivateOrLoopbackIp(peer)) {
    const platformHeader = getConfiguredClientIpHeader();
    if (platformHeader) {
      const headerVal = req.headers[platformHeader];
      const rawHeader = Array.isArray(headerVal) ? headerVal[0] : headerVal;
      const candidate = normalizeIp(String(rawHeader || '').split(',')[0]);
      if (candidate && net.isIP(candidate) !== 0) {
        return candidate;
      }
    } else {
      const xff = req.headers['x-forwarded-for'];
      const rawXff = Array.isArray(xff) ? xff.join(',') : String(xff || '');
      const hops = rawXff
        .split(',')
        .map((part) => normalizeIp(part))
        .filter((part) => part.length > 0);
      const rightmost = hops[hops.length - 1];
      if (rightmost && net.isIP(rightmost) !== 0) {
        return rightmost;
      }
    }
  }
  return peer || 'unknown';
}

export async function checkRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
}): Promise<{ allowed: boolean; retryAfterSec: number }> {
  return checkRateLimitInDb(params);
}
