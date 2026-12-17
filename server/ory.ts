import crypto from 'node:crypto';

export const ORY_CALLBACK_PATH = '/auth/ory/callback';
export const ORY_STATE_COOKIE_NAME = 'ory_oauth_state_nonce';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IPV4_LITERAL_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/;

interface PendingOryState {
  nonceHash: string;
  codeVerifier: string;
  redirectUri: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __silaciaOryStates?: Map<string, PendingOryState>;
};
const pendingStates = (globalStore.__silaciaOryStates ??= new Map());

function stripMatchingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isDisallowedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || !host.includes('.') || host.includes(':')) return true;
  if (IPV4_LITERAL_REGEX.test(host)) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain')
  ) {
    return true;
  }
  return false;
}

export function getOrySdkOrigin(): string | null {
  const raw = stripMatchingQuotes(process.env['ORY_SDK_URL'] || '');
  if (!raw || /^MY_/i.test(raw)) return null;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      isDisallowedHostname(parsed.hostname)
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function getOryClientId(): string {
  return stripMatchingQuotes(process.env['ORY_CLIENT_ID'] || '');
}

function getOryClientSecret(): string {
  return stripMatchingQuotes(process.env['ORY_CLIENT_SECRET'] || '');
}

export function isOrySdkConfigured(): boolean {
  return getOrySdkOrigin() !== null;
}

export function isOrySsoConfigured(): boolean {
  const origin = getOrySdkOrigin();
  if (!origin) return false;
  const id = getOryClientId();
  const secret = getOryClientSecret();
  return (
    id.length >= 6 &&
    secret.length >= 10 &&
    !/^MY_/i.test(id) &&
    !/^MY_/i.test(secret)
  );
}

export function getOryEndpoints(): {
  authorizeUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
} | null {
  const origin = getOrySdkOrigin();
  if (!origin) return null;
  return {
    authorizeUrl: `${origin}/oauth2/auth`,
    tokenUrl: `${origin}/oauth2/token`,
    userinfoUrl: `${origin}/userinfo`,
  };
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function sha256Base64Url(value: string): string {
  return crypto.createHash('sha256').update(value, 'ascii').digest('base64url');
}

export function createOryOAuthState(redirectUri: string): {
  state: string;
  nonce: string;
  codeChallenge: string;
} {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = sha256Base64Url(codeVerifier);

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    redirectUri,
    expiresAt: now + STATE_TTL_MS,
  });

  return { state, nonce, codeChallenge };
}

export function consumeOryOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
):
  | { valid: true; redirectUri: string; codeVerifier: string }
  | { valid: false } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return { valid: false };
  }

  return {
    valid: true,
    redirectUri: entry.redirectUri,
    codeVerifier: entry.codeVerifier,
  };
}

export function buildOryAuthorizeUrl(params: {
  redirectUri: string;
  state: string;
  codeChallenge: string;
  loginHint?: string;
}): string {
  const endpoints = getOryEndpoints();
  if (!endpoints) {
    throw new Error('Ory SDK URL is not configured.');
  }
  const url = new URL(endpoints.authorizeUrl);
  url.searchParams.set('client_id', getOryClientId());
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid profile email');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');

  if (params.loginHint) {
    const cleaned = params.loginHint.trim().toLowerCase();
    if (cleaned.length <= 254 && EMAIL_REGEX.test(cleaned)) {
      url.searchParams.set('login_hint', cleaned);
    }
  }
  return url.toString();
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit
): Promise<{ status: number; ok: boolean; json: T | null }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...init,
      redirect: 'error',
      signal: controller.signal,
    });
    const text = await res.text();
    let json: T | null = null;
    try {
      json = JSON.parse(text) as T;
    } catch {
      json = null;
    }
    return { status: res.status, ok: res.ok, json };
  } finally {
    clearTimeout(timeout);
  }
}

export async function exchangeOryCodeAndFetchProfile(params: {
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<
  | {
      ok: true;
      sub: string;
      email?: string;
      emailVerified: boolean;
      fullName: string;
    }
  | { ok: false; error: string }
> {
  const endpoints = getOryEndpoints();
  if (!endpoints || !isOrySsoConfigured()) {
    return { ok: false, error: 'Institutional SSO is not configured.' };
  }

  const clientId = getOryClientId();
  const clientSecret = getOryClientSecret();

  interface TokenResponse {
    access_token?: unknown;
    error?: unknown;
  }

  try {
    const basicCreds = Buffer.from(
      `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`,
      'utf8'
    ).toString('base64');

    const basicBody = new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: params.redirectUri,
      code_verifier: params.codeVerifier,
    });

    let tokenResult = await fetchJsonWithTimeout<TokenResponse>(
      endpoints.tokenUrl,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${basicCreds}`,
        },
        body: basicBody.toString(),
      }
    );

    if (
      tokenResult.status === 401 &&
      tokenResult.json?.error === 'invalid_client'
    ) {
      const postBody = new URLSearchParams({
        grant_type: 'authorization_code',
        code: params.code,
        redirect_uri: params.redirectUri,
        code_verifier: params.codeVerifier,
        client_id: clientId,
        client_secret: clientSecret,
      });
      tokenResult = await fetchJsonWithTimeout<TokenResponse>(
        endpoints.tokenUrl,
        {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: postBody.toString(),
        }
      );
    }

    if (!tokenResult.json) {
      console.error('Ory token exchange returned non-JSON:', tokenResult.status);
      return {
        ok: false,
        error: 'Institutional SSO provider returned an unexpected response.',
      };
    }

    const accessToken =
      typeof tokenResult.json.access_token === 'string'
        ? tokenResult.json.access_token.trim()
        : '';

    if (!tokenResult.ok || !accessToken) {
      const errCode =
        typeof tokenResult.json.error === 'string'
          ? tokenResult.json.error.slice(0, 64)
          : 'unknown';
      console.error('Ory token exchange failed:', tokenResult.status, errCode);
      return {
        ok: false,
        error: 'Unable to verify your institutional sign-in.',
      };
    }

    interface UserInfoResponse {
      sub?: unknown;
      email?: unknown;
      email_verified?: unknown;
      name?: unknown;
      given_name?: unknown;
      family_name?: unknown;
    }

    const userInfoResult = await fetchJsonWithTimeout<UserInfoResponse>(
      endpoints.userinfoUrl,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );

    if (!userInfoResult.ok || !userInfoResult.json) {
      console.error('Ory userinfo request failed:', userInfoResult.status);
      return {
        ok: false,
        error: 'Unable to retrieve your institutional profile.',
      };
    }

    const sub =
      typeof userInfoResult.json.sub === 'string'
        ? userInfoResult.json.sub.trim()
        : '';
    if (!sub || sub.length > 256) {
      return {
        ok: false,
        error: 'Institutional SSO provider returned an invalid identity.',
      };
    }

    const rawEmail =
      typeof userInfoResult.json.email === 'string'
        ? userInfoResult.json.email.trim().toLowerCase()
        : '';
    const email =
      rawEmail && rawEmail.length <= 254 && EMAIL_REGEX.test(rawEmail)
        ? rawEmail
        : undefined;
    const emailVerified = Boolean(
      email && userInfoResult.json.email_verified === true
    );

    const directName =
      typeof userInfoResult.json.name === 'string'
        ? userInfoResult.json.name.trim()
        : '';
    const givenName =
      typeof userInfoResult.json.given_name === 'string'
        ? userInfoResult.json.given_name.trim()
        : '';
    const familyName =
      typeof userInfoResult.json.family_name === 'string'
        ? userInfoResult.json.family_name.trim()
        : '';
    const combinedName = `${givenName} ${familyName}`.trim();
    const fallbackName = email ? email.split('@')[0] : 'Institutional Researcher';
    const fullName = (directName || combinedName || fallbackName).slice(0, 120);

    return { ok: true, sub, email, emailVerified, fullName };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach the institutional sign-in provider right now.',
    };
  }
}
