import crypto from 'node:crypto';
import { consumeOAuthStateAtomic, insertOAuthState } from './db.ts';

export const ORCID_AUTHORIZE_URL = 'https://orcid.org/oauth/authorize';
export const ORCID_TOKEN_URL = 'https://orcid.org/oauth/token';
const STATE_TTL_MS = 10 * 60 * 1000;
const TOKEN_TIMEOUT_MS = 10_000;

export const ORCID_STATE_COOKIE_NAME = 'oauth_state_nonce';
export const ORCID_CALLBACK_PATH = '/auth/orcid/callback';

function getOrcidClientId(): string {
  return (process.env.ORCID_CLIENT_ID || '').trim();
}

function getOrcidClientSecret(): string {
  return (process.env.ORCID_CLIENT_SECRET || '').trim();
}

export function isOrcidOauthConfigured(): boolean {
  const id = getOrcidClientId();
  const secret = getOrcidClientSecret();
  return (
    id.length >= 6 &&
    secret.length >= 10 &&
    !/^MY_/i.test(id) &&
    !/^MY_/i.test(secret)
  );
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export async function createOrcidOAuthState(params: {
  redirectUri: string;
  mode?: 'login' | 'link';
  userId?: string | null;
}): Promise<{
  state: string;
  nonce: string;
}> {
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  await insertOAuthState({
    state,
    provider: 'orcid',
    mode: params.mode === 'link' ? 'link' : 'login',
    userId: params.mode === 'link' ? params.userId || null : null,
    nonceHash: sha256Hex(nonce),
    codeVerifier: null,
    redirectUri: params.redirectUri,
    expiresAt: Date.now() + STATE_TTL_MS,
  });
  return { state, nonce };
}

export async function consumeOrcidOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): Promise<
  | { valid: true; redirectUri: string; mode: 'login' | 'link'; userId: string | null }
  | { valid: false }
> {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = await consumeOAuthStateAtomic(incomingState, 'orcid');
  if (!entry) return { valid: false };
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
    mode: entry.mode === 'link' ? 'link' : 'login',
    userId: entry.userId,
  };
}

export function buildOrcidAuthorizeUrl(params: {
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(ORCID_AUTHORIZE_URL);
  url.searchParams.set('client_id', getOrcidClientId());
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', '/authenticate');
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('state', params.state);
  return url.toString();
}

export async function exchangeOrcidCode(params: {
  code: string;
  redirectUri: string;
}): Promise<
  | { ok: true; orcidId: string; verifiedName: string }
  | { ok: false; error: string }
> {
  if (!isOrcidOauthConfigured()) {
    return { ok: false, error: 'ORCID sign-in is not configured.' };
  }

  const body = new URLSearchParams({
    client_id: getOrcidClientId(),
    client_secret: getOrcidClientSecret(),
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS);
  try {
    const res = await fetch(ORCID_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: controller.signal,
    });
    const text = await res.text();
    let json: { orcid?: unknown; name?: unknown; error?: unknown } = {};
    try {
      json = JSON.parse(text) as { orcid?: unknown; name?: unknown; error?: unknown };
    } catch {
      return { ok: false, error: 'ORCID returned an unexpected response.' };
    }
    if (!res.ok || typeof json.orcid !== 'string') {
      const errCode =
        typeof json.error === 'string' ? json.error.slice(0, 64) : 'unknown';
      console.error('ORCID token exchange failed:', res.status, errCode);
      return { ok: false, error: 'Unable to verify your ORCID sign-in.' };
    }
    const orcidId = json.orcid.trim().toUpperCase();
    if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(orcidId)) {
      return { ok: false, error: 'ORCID returned an invalid scholar identifier.' };
    }
    const verifiedName =
      typeof json.name === 'string' && json.name.trim()
        ? json.name.trim()
        : orcidId;
    return { ok: true, orcidId, verifiedName };
  } catch {
    return { ok: false, error: 'Unable to reach ORCID right now.' };
  } finally {
    clearTimeout(timeout);
  }
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string,
  cspNonce?: string
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : {
        type: 'OAUTH_AUTH_ERROR',
        error: errorMessage || 'Authentication failed.',
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Authentication successful. This window should close automatically.'
    : 'Authentication failed. You may close this window and try again.';
  const nonceAttr =
    cspNonce && /^[A-Za-z0-9+/=_-]+$/.test(cspNonce)
      ? ` nonce="${cspNonce}"`
      : '';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>SILACIA Authentication</title>
  </head>
  <body>
    <script${nonceAttr}>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
