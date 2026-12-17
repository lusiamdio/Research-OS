import type { Request } from 'express';
import Stripe from 'stripe';
import { isHttpsRequest } from './auth.ts';

let cachedKey = '';
let cachedClient: Stripe | null = null;

export function getStripeSecretKey(): string {
  return (process.env.STRIPE_SECRET_KEY || '').trim();
}

export function getStripeWebhookSecret(): string {
  return (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
}

export function isStripeConfigured(): boolean {
  const key = getStripeSecretKey();
  return /^(sk|rk)_(test|live)_\S{10,}$/.test(key);
}

export function isStripeWebhookConfigured(): boolean {
  const secret = getStripeWebhookSecret();
  return /^whsec_\S{10,}$/.test(secret);
}

export function getStripeMode(): 'live' | 'test' | null {
  const key = getStripeSecretKey();
  if (/^(sk|rk)_live_\S{10,}$/.test(key)) return 'live';
  if (/^(sk|rk)_test_\S{10,}$/.test(key)) return 'test';
  return null;
}

export function getStripeClient(): Stripe | null {
  const key = getStripeSecretKey();
  if (!/^(sk|rk)_(test|live)_\S{10,}$/.test(key)) {
    return null;
  }
  if (!cachedClient || cachedKey !== key) {
    cachedClient = new Stripe(key);
    cachedKey = key;
  }
  return cachedClient;
}

export function isValidStripeSessionId(sessionId: unknown): sessionId is string {
  return (
    typeof sessionId === 'string' &&
    /^cs_[A-Za-z0-9_]{10,128}$/.test(sessionId.trim())
  );
}

export const DEFAULT_PRODUCTION_ORIGIN = 'https://silacia.co.za';
export const DEFAULT_STRIPE_WEBHOOK_URL = `${DEFAULT_PRODUCTION_ORIGIN}/api/stripe/webhook`;

const BUILTIN_PRODUCTION_HOSTS = new Set(['silacia.co.za', 'www.silacia.co.za']);

function parseValidHttpOrigin(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'MY_APP_URL') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed;
    }
  } catch {
    // ignore invalid URL
  }
  return null;
}

export function getPublicAppOrigin(): string {
  const configured = parseValidHttpOrigin(process.env.PUBLIC_APP_URL || '');
  return configured ? configured.origin : DEFAULT_PRODUCTION_ORIGIN;
}

export function getStripeWebhookEndpointUrl(): string {
  return `${getPublicAppOrigin()}/api/stripe/webhook`;
}

export function resolveTrustedAppOrigin(req: Request): string {
  const forwardedHost = (
    (req.headers['x-forwarded-host'] as string | undefined) ||
    req.headers.host ||
    ''
  )
    .split(',')[0]
    .trim()
    .toLowerCase();

  const publicUrl = parseValidHttpOrigin(process.env.PUBLIC_APP_URL || '');
  const envUrl = parseValidHttpOrigin(process.env.APP_URL || '');

  const allowedOriginsByHost = new Map<string, string>();
  for (const host of BUILTIN_PRODUCTION_HOSTS) {
    allowedOriginsByHost.set(host, `https://${host}`);
  }
  if (publicUrl) {
    allowedOriginsByHost.set(publicUrl.host.toLowerCase(), publicUrl.origin);
  }
  if (envUrl) {
    const envHost = envUrl.host.toLowerCase();
    allowedOriginsByHost.set(envHost, envUrl.origin);
    if (envHost.startsWith('ais-dev-')) {
      const pairedHost = envHost.replace(/^ais-dev-/, 'ais-pre-');
      allowedOriginsByHost.set(pairedHost, `https://${pairedHost}`);
    }
  }

  if (forwardedHost && allowedOriginsByHost.has(forwardedHost)) {
    return allowedOriginsByHost.get(forwardedHost)!;
  }

  if (publicUrl) {
    return publicUrl.origin;
  }
  if (envUrl) {
    return envUrl.origin;
  }

  const directHost = (req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (directHost && /^(localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(directHost)) {
    const proto = isHttpsRequest(req) ? 'https' : 'http';
    return `${proto}://${directHost}`;
  }

  return DEFAULT_PRODUCTION_ORIGIN;
}

export function formatStripeError(err: unknown): {
  status: number;
  message: string;
} {
  if (err instanceof Stripe.errors.StripeAuthenticationError) {
    return {
      status: 502,
      message:
        'Stripe checkout authentication failed. Please contact the platform administrator.',
    };
  }
  if (err instanceof Stripe.errors.StripeInvalidRequestError) {
    return {
      status: 400,
      message: 'Unable to create Stripe checkout for the requested token pack.',
    };
  }
  if (err instanceof Stripe.errors.StripeRateLimitError) {
    return {
      status: 429,
      message: 'Stripe is temporarily busy. Please try again in a moment.',
    };
  }
  return {
    status: 502,
    message: 'Unable to reach Stripe Checkout right now. Please try again.',
  };
}
