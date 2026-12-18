import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'silacia-sec-'));
const tmpDbPath = path.join(tmpDir, 'test.sqlite');

process.env.SILACIA_SQLITE_PATH = tmpDbPath;
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex'); // 48 chars
process.env.ADMIN_PASSCODE = 'legacy-passcode-must-be-ignored-12345';
process.env.NODE_ENV = 'test';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.RESEND_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.ORCID_CLIENT_ID;
delete process.env.ORCID_CLIENT_SECRET;
delete process.env.K_SERVICE;
delete process.env.TRUST_PROXY;
delete process.env.TRUSTED_CLIENT_IP_HEADER;
delete process.env.APP_URL;
delete process.env.PUBLIC_APP_URL;
delete process.env.ALLOWED_ORIGINS;
for (const k of Object.keys(process.env)) {
  if (/^DEEP_?SEEK/i.test(k)) delete process.env[k];
}

const { createApp } = await import('../server.ts');
const {
  callDeepSeekChat,
  getDeepSeekApiKeys,
  getDeepSeekBaseUrl,
  resetDeepSeekCooldownsForTests,
} = await import('../server/deepseek.ts');
const {
  SESSION_COOKIE_NAME,
  adminUpdatePolicy,
  assertSessionSecretReady,
  completeVerifiedOrcidLogin,
  completeVerifiedOryLogin,
  linkVerifiedOrcidToUser,
  unlinkOrcidFromUser,
} = await import('../server/auth.ts');
const {
  DEFAULT_DATA_RESIDENCY,
  assertDatabaseReady,
  getAdminPolicy,
  getUserByEmail,
  insertOAuthState,
  reserveResearchTokensInDb,
  resetSqliteForTests,
  saveAuthChallenge,
  settleResearchTokensInDb,
  verifyDatabaseSchema,
} = await import('../server/db.ts');
const { createOrcidOAuthState, consumeOrcidOAuthState } = await import(
  '../server/oauth.ts'
);
const { createOryOAuthState, consumeOryOAuthState } = await import(
  '../server/ory.ts'
);
const { checkRateLimit, getClientIp } = await import('../server/rateLimit.ts');
const { formatGeminiError } = await import('../server/gemini.ts');
const { computeCitationTraceabilityPct } = await import('../server/agents.ts');
const {
  calculateCompletedResearchTokenCost,
  calculatePartialFailedResearchCost,
  estimateResearchTokenCost,
} = await import('../src/utils/tokenPricing.ts');

let server: http.Server;
let baseUrl = '';

function extractCookieValue(res: Response, name: string): string | null {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  const list =
    typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie') as string]
        : [];
  for (const raw of list) {
    const first = raw.split(';', 1)[0] || '';
    const eq = first.indexOf('=');
    if (eq > 0 && first.slice(0, eq).trim() === name) {
      return first.slice(eq + 1).trim();
    }
  }
  return null;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function withSqlite<T>(fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(tmpDbPath);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

async function registerUser(
  email: string,
  extra: Record<string, unknown> = {}
): Promise<{
  res: Response;
  body: Record<string, unknown>;
  cookie: string | null;
}> {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'SILACIA-App',
    },
    body: JSON.stringify({
      fullName: 'Dr. Test Researcher',
      email,
      password: 'Password123!',
      country: 'Kenya',
      organisation: 'Test Institute',
      role: 'Academic researcher',
      ...extra,
    }),
  });
  const body = (await res.json()) as Record<string, unknown>;
  const cookie = extractCookieValue(res, SESSION_COOKIE_NAME);
  return { res, body, cookie };
}

before(async () => {
  const app = await createApp({ includeFrontend: false, schemaReady: true });
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  resetSqliteForTests();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('SILACIA security & metering regression suite', () => {
  it('C1: removes admin claim endpoint and hides admin status from unauthenticated callers', async () => {
    const claimRes = await fetch(`${baseUrl}/api/auth/admin/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
      },
      body: JSON.stringify({
        fullName: 'Attacker',
        email: 'attacker@example.org',
        password: 'Password123!',
        organisation: 'None',
      }),
    });
    assert.equal(claimRes.status, 404);

    const statusRes = await fetch(`${baseUrl}/api/auth/status`);
    assert.equal(statusRes.status, 200);
    const status = (await statusRes.json()) as Record<string, unknown>;
    assert.equal('adminConfigured' in status, false);
    assert.equal('adminClaimed' in status, false);
  });

  it('C2: rejects ADMIN_PASSCODE sign-in and requires MFA for promoted administrators', async () => {
    const passcodeRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
      },
      body: JSON.stringify({
        email: 'ghost-admin@example.org',
        password: process.env.ADMIN_PASSCODE,
        accessTier: 'administrator',
      }),
    });
    assert.equal(passcodeRes.status, 401);
    assert.equal(extractCookieValue(passcodeRes, SESSION_COOKIE_NAME), null);
    assert.equal(await getUserByEmail('ghost-admin@example.org'), null);

    const adminEmail = 'promoted-admin@example.org';
    const reg = await registerUser(adminEmail);
    assert.equal(reg.res.status, 200);
    const stored = await getUserByEmail(adminEmail);
    assert.ok(stored);

    withSqlite((db) => {
      db.prepare(
        `UPDATE users SET access_tier = 'administrator', mfa_enabled = 0 WHERE id = ?`
      ).run(stored.profile.id);
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
      },
      body: JSON.stringify({
        email: adminEmail,
        password: 'Password123!',
        accessTier: 'administrator',
      }),
    });
    assert.equal(loginRes.status, 503);
    assert.equal(extractCookieValue(loginRes, SESSION_COOKIE_NAME), null);
  });

  it('C3: drops /api/auth/orcid/verify, ignores manual ORCID fields, and allows OAuth-only link/unlink', async () => {
    const verifyRes = await fetch(`${baseUrl}/api/auth/orcid/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
      },
      body: JSON.stringify({ orcidId: '0000-0002-1825-0097' }),
    });
    assert.equal(verifyRes.status, 404);

    const unauthLink = await fetch(`${baseUrl}/api/auth/orcid/url?mode=link`);
    assert.equal(unauthLink.status, 401);

    const reg1 = await registerUser('orcid-user-1@example.org', {
      orcidId: '0000-0002-1825-0097',
      orcidVerifiedName: 'Spoofed Scholar',
    });
    assert.equal(reg1.res.status, 200);
    assert.ok(reg1.cookie);
    const u1 = reg1.body.user as Record<string, unknown>;
    assert.equal(u1.orcidId, undefined);
    assert.equal(u1.orcidVerifiedName, undefined);

    const patchRes = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg1.cookie}`,
      },
      body: JSON.stringify({
        orcidId: '0000-0002-1825-0097',
        orcidVerifiedName: 'Spoofed Scholar',
      }),
    });
    assert.equal(patchRes.status, 200);
    const patchBody = (await patchRes.json()) as {
      user: Record<string, unknown>;
    };
    assert.equal(patchBody.user.orcidId, undefined);

    const user1Id = String(u1.id);
    const linked = await linkVerifiedOrcidToUser({
      userId: user1Id,
      orcidId: '0000-0002-1825-0097',
      verifiedName: 'Josiah Carberry',
    });
    assert.ok('user' in linked);
    assert.equal(linked.user.orcidId, '0000-0002-1825-0097');
    assert.equal(linked.user.orcidVerifiedName, 'Josiah Carberry');

    const reg2 = await registerUser('orcid-user-2@example.org');
    assert.equal(reg2.res.status, 200);
    const user2Id = String((reg2.body.user as Record<string, unknown>).id);
    const dup = await linkVerifiedOrcidToUser({
      userId: user2Id,
      orcidId: '0000-0002-1825-0097',
      verifiedName: 'Josiah Carberry',
    });
    assert.ok('error' in dup);
    assert.equal(dup.status, 409);

    const unlinked = await unlinkOrcidFromUser(user1Id);
    assert.ok('user' in unlinked);
    assert.equal(unlinked.user.orcidId, undefined);

    const orcidOnly = await completeVerifiedOrcidLogin({
      orcidId: '0000-0001-5109-3700',
      verifiedName: 'ORCID Only Researcher',
    });
    assert.ok('user' in orcidOnly);
    const blockedUnlink = await unlinkOrcidFromUser(orcidOnly.user.id);
    assert.ok('error' in blockedUnlink);
    assert.equal(blockedUnlink.status, 400);
  });

  it('H1: prices research runs from server work, not client methodology', () => {
    const scoping = estimateResearchTokenCost({
      methodology: 'scoping_review',
    });
    const deep = estimateResearchTokenCost({ methodology: 'deep_research' });
    assert.deepEqual(scoping, deep);
    assert.equal(scoping.reserve, 100);

    const light = calculateCompletedResearchTokenCost({
      modelCalls: 1,
      sourceCount: 2,
      claimCount: 1,
      sectionCount: 1,
    });
    const heavy = calculateCompletedResearchTokenCost({
      modelCalls: 8,
      sourceCount: 20,
      claimCount: 12,
      sectionCount: 6,
      webGroundingUsed: true,
      multilingualUsed: true,
    });
    assert.equal(light.cost, 10);
    assert.equal(heavy.cost, 100);
    assert.equal(calculatePartialFailedResearchCost(0), 0);
    assert.equal(calculatePartialFailedResearchCost(2), 16);
  });

  it('H2: reserves upfront, caps concurrency, settles idempotently, and refunds expired holds', async () => {
    const email = 'reserve-user@example.org';
    const reg = await registerUser(email);
    assert.equal(reg.res.status, 200);
    const userId = String((reg.body.user as Record<string, unknown>).id);

    withSqlite((db) => {
      db.prepare('UPDATE users SET token_balance = 250 WHERE id = ?').run(
        userId
      );
    });

    const r1 = await reserveResearchTokensInDb({
      reservationId: 'res_test_1',
      userId,
      amount: 100,
      kind: 'research_run',
      referenceId: 'run_1',
      maxConcurrent: 2,
      ttlSeconds: 300,
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.tokenBalance, 150);

    const r2 = await reserveResearchTokensInDb({
      reservationId: 'res_test_2',
      userId,
      amount: 100,
      kind: 'research_run',
      referenceId: 'run_2',
      maxConcurrent: 2,
      ttlSeconds: 300,
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.tokenBalance, 50);

    const r3 = await reserveResearchTokensInDb({
      reservationId: 'res_test_3',
      userId,
      amount: 100,
      kind: 'research_run',
      referenceId: 'run_3',
      maxConcurrent: 2,
      ttlSeconds: 300,
    });
    assert.equal(r3.ok, false);
    assert.equal(r3.reason, 'CONCURRENT_LIMIT');

    const s1 = await settleResearchTokensInDb({
      reservationId: 'res_test_1',
      actualCost: 30,
      referenceId: 'run_1',
      description: 'Test run 1',
    });
    assert.equal(s1.settled, true);
    assert.equal(s1.tokenBalance, 120);

    const s1Again = await settleResearchTokensInDb({
      reservationId: 'res_test_1',
      actualCost: 30,
      referenceId: 'run_1',
      description: 'Test run 1 repeat',
    });
    assert.equal(s1Again.settled, false);

    // Expire r2 and verify next reserve refunds its 100 hold before checking balance.
    withSqlite((db) => {
      db.prepare('UPDATE token_reservations SET expires_at = ? WHERE id = ?').run(
        Date.now() - 1000,
        'res_test_2'
      );
    });

    const tooBig = await reserveResearchTokensInDb({
      reservationId: 'res_test_big',
      userId,
      amount: 300,
      kind: 'research_run',
      referenceId: 'run_big',
      maxConcurrent: 2,
      ttlSeconds: 300,
    });
    assert.equal(tooBig.ok, false);
    assert.equal(tooBig.reason, 'INSUFFICIENT_TOKENS');
    assert.equal(tooBig.tokenBalance, 220);
  });

  it('H3: requires auth and balance on paid routes and separates JSON upload limits', async () => {
    const unauth = await fetch(`${baseUrl}/api/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'solar' }),
    });
    assert.equal(unauth.status, 401);

    const email = 'low-bal@example.org';
    const reg = await registerUser(email);
    assert.equal(reg.res.status, 200);
    assert.ok(reg.cookie);
    const userId = String((reg.body.user as Record<string, unknown>).id);
    withSqlite((db) => {
      db.prepare('UPDATE users SET token_balance = 5 WHERE id = ?').run(userId);
    });

    const poorRes = await fetch(`${baseUrl}/api/discover`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
      body: JSON.stringify({
        query: 'solar',
        includeWebGrounding: true,
        includeOpenAlex: false,
        includeCrossref: false,
        includeArxiv: false,
      }),
    });
    assert.equal(poorRes.status, 402);

    const bigLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
      },
      body: JSON.stringify({
        email: 'a@b.org',
        password: 'x'.repeat(1_200_000),
      }),
    });
    assert.equal(bigLogin.status, 413);

    const ingestOver1Mb = await fetch(`${baseUrl}/api/library/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
      body: JSON.stringify({
        title: 'Large JSON envelope test',
        fileName: 'note.txt',
        mimeType: 'text/plain',
        textContent: 'Small valid document body.',
        ignoredPadding: 'p'.repeat(1_300_000),
      }),
    });
    assert.equal(ingestOver1Mb.status, 200);
  });

  it('H4: persists rate limits in DB, ignores X-Forwarded-For on direct hits, and honors trusted proxy headers only behind a proxy peer', async () => {
    const key = `test-rl-${Date.now()}`;
    const first = await checkRateLimit({ key, limit: 2, windowMs: 60_000 });
    const second = await checkRateLimit({ key, limit: 2, windowMs: 60_000 });
    const third = await checkRateLimit({ key, limit: 2, windowMs: 60_000 });
    assert.equal(first.allowed, true);
    assert.equal(second.allowed, true);
    assert.equal(third.allowed, false);

    const directApp = await createApp({ includeFrontend: false, schemaReady: true });
    assert.equal(directApp.get('trust proxy'), false);

    const probeApp = express();
    probeApp.get('/ip', (req, res) => res.json({ ip: getClientIp(req) }));
    const probeSrv = http.createServer(probeApp);
    await new Promise<void>((resolve) =>
      probeSrv.listen(0, '127.0.0.1', () => resolve())
    );
    try {
      const pAddr = probeSrv.address() as AddressInfo;

      // Direct mode: X-Forwarded-For is completely ignored.
      const directRes = await fetch(`http://127.0.0.1:${pAddr.port}/ip`, {
        headers: { 'X-Forwarded-For': '1.2.3.4, 203.0.113.9' },
      });
      assert.equal(((await directRes.json()) as { ip: string }).ip, '127.0.0.1');

      // Explicit platform header mode: honors CF-Connecting-IP only, never falls back to XFF.
      process.env.TRUSTED_CLIENT_IP_HEADER = 'cf-connecting-ip';
      const cfRes = await fetch(`http://127.0.0.1:${pAddr.port}/ip`, {
        headers: {
          'CF-Connecting-IP': '198.51.100.77',
          'X-Forwarded-For': '1.2.3.4, 203.0.113.9',
        },
      });
      assert.equal(((await cfRes.json()) as { ip: string }).ip, '198.51.100.77');

      const cfMissingRes = await fetch(`http://127.0.0.1:${pAddr.port}/ip`, {
        headers: { 'X-Forwarded-For': '1.2.3.4, 203.0.113.9' },
      });
      assert.equal(((await cfMissingRes.json()) as { ip: string }).ip, '127.0.0.1');
      delete process.env.TRUSTED_CLIENT_IP_HEADER;

      // Cloud Run mode (K_SERVICE set): takes rightmost XFF hop from private/loopback peer.
      process.env.K_SERVICE = 'silacia-test';
      const cloudRunApp = await createApp({ includeFrontend: false, schemaReady: true });
      assert.equal(cloudRunApp.get('trust proxy'), 1);

      const xffRes = await fetch(`http://127.0.0.1:${pAddr.port}/ip`, {
        headers: { 'X-Forwarded-For': '1.2.3.4, 203.0.113.9' },
      });
      assert.equal(((await xffRes.json()) as { ip: string }).ip, '203.0.113.9');

      // Even with proxy trust enabled, a direct public TCP peer cannot spoof XFF.
      const fakePublicReq = {
        headers: { 'x-forwarded-for': '203.0.113.9' },
        socket: { remoteAddress: '198.51.100.5' },
      } as unknown as express.Request;
      assert.equal(getClientIp(fakePublicReq), '198.51.100.5');
    } finally {
      delete process.env.TRUSTED_CLIENT_IP_HEADER;
      delete process.env.K_SERVICE;
      delete process.env.TRUST_PROXY;
      await new Promise<void>((resolve) => probeSrv.close(() => resolve()));
    }
  });

  it('H5: verifies database schema readiness and fails closed when schemaReady is false', async () => {
    const check = await verifyDatabaseSchema();
    assert.equal(check.ready, true);

    const reg = await registerUser('schema-check@example.org');
    assert.equal(reg.res.status, 200);
    assert.ok(reg.cookie);

    const degradedApp = await createApp({
      includeFrontend: false,
      schemaReady: false,
    });
    const degradedSrv = http.createServer(degradedApp);
    await new Promise<void>((resolve) =>
      degradedSrv.listen(0, '127.0.0.1', () => resolve())
    );
    try {
      const dAddr = degradedSrv.address() as AddressInfo;
      const dUrl = `http://127.0.0.1:${dAddr.port}`;
      const health = (await (await fetch(`${dUrl}/api/health`)).json()) as Record<
        string,
        unknown
      >;
      assert.equal(health.ok, false);
      assert.equal(health.status, 'degraded');
      assert.equal('schemaReady' in health, false);

      const blocked = await fetch(`${dUrl}/api/research/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'SILACIA-App',
          Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
        },
        body: JSON.stringify({ question: 'test question here' }),
      });
      assert.equal(blocked.status, 503);
    } finally {
      await new Promise<void>((resolve) => degradedSrv.close(() => resolve()));
    }
  });

  it('H6: persists single-use OAuth states in DB and rejects short SESSION_SECRET in production', async () => {
    const oauthUser = await registerUser('oauth-state@example.org');
    assert.equal(oauthUser.res.status, 200);
    const oauthUserId = String(
      (oauthUser.body.user as Record<string, unknown>).id
    );
    const orcid = await createOrcidOAuthState({
      redirectUri: 'https://silacia.co.za/auth/orcid/callback',
      mode: 'link',
      userId: oauthUserId,
    });
    const okOrcid = await consumeOrcidOAuthState(orcid.state, orcid.nonce);
    assert.equal(okOrcid.valid, true);
    if (okOrcid.valid) {
      assert.equal(okOrcid.mode, 'link');
      assert.equal(okOrcid.userId, oauthUserId);
    }
    const replayOrcid = await consumeOrcidOAuthState(orcid.state, orcid.nonce);
    assert.equal(replayOrcid.valid, false);

    const orcidBadNonce = await createOrcidOAuthState({
      redirectUri: 'https://silacia.co.za/auth/orcid/callback',
    });
    const badRes = await consumeOrcidOAuthState(
      orcidBadNonce.state,
      'wrong-nonce'
    );
    assert.equal(badRes.valid, false);

    const ory = await createOryOAuthState(
      'https://silacia.co.za/auth/ory/callback'
    );
    const okOry = await consumeOryOAuthState(ory.state, ory.nonce);
    assert.equal(okOry.valid, true);
    assert.equal((await consumeOryOAuthState(ory.state, ory.nonce)).valid, false);

    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.SESSION_SECRET;
    try {
      process.env.NODE_ENV = 'production';
      process.env.SESSION_SECRET = 'too-short';
      assert.throws(() => assertSessionSecretReady());
    } finally {
      process.env.NODE_ENV = prevEnv;
      process.env.SESSION_SECRET = prevSecret;
    }
  });

  it('M1: sends security headers and strict framing headers in production', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res.headers.get('content-security-policy'));
    assert.ok(res.headers.get('referrer-policy'));
    assert.ok(res.headers.get('permissions-policy'));
    assert.equal(res.headers.get('x-powered-by'), null);

    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const prodApp = await createApp({
        includeFrontend: false,
        schemaReady: true,
      });
      const prodSrv = http.createServer(prodApp);
      await new Promise<void>((resolve) =>
        prodSrv.listen(0, '127.0.0.1', () => resolve())
      );
      try {
        const pAddr = prodSrv.address() as AddressInfo;
        const pRes = await fetch(`http://127.0.0.1:${pAddr.port}/api/health`);
        assert.equal(pRes.headers.get('x-frame-options'), 'DENY');
        assert.match(
          pRes.headers.get('content-security-policy') || '',
          /frame-ancestors 'none'/
        );
      } finally {
        await new Promise<void>((resolve) => prodSrv.close(() => resolve()));
      }
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('M2 & M3: omits token from JSON, enforces cookie+CSRF, rejects Bearer, and invalidates sessions on password reset', async () => {
    const email = 'session-hardening@example.org';
    const reg = await registerUser(email);
    assert.equal(reg.res.status, 200);
    assert.equal('token' in reg.body, false);
    assert.ok(reg.cookie);

    const sessRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: {
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
    });
    const sessBody = (await sessRes.json()) as Record<string, unknown>;
    assert.equal(sessBody.authenticated, true);
    assert.equal('token' in sessBody, false);

    const bearerRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        'X-Requested-With': 'SILACIA-App',
        Authorization: `Bearer ${reg.cookie}`,
      },
    });
    assert.equal(bearerRes.status, 401);

    const noCsrfRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
    });
    assert.equal(noCsrfRes.status, 403);

    const rawReset = crypto.randomBytes(24).toString('base64url');
    const resetHash = sha256Hex(rawReset);
    await saveAuthChallenge({
      id: resetHash,
      kind: 'reset',
      userIdOrEmail: email,
      secretCode: resetHash,
      expiresAt: Date.now() + 60_000,
      attempts: 0,
    });

    const resetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
      },
      body: JSON.stringify({
        token: rawReset,
        newPassword: 'UpdatedPassword456!',
      }),
    });
    assert.equal(resetRes.status, 200);

    const staleMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
    });
    assert.equal(staleMe.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
      },
      body: JSON.stringify({
        email,
        password: 'UpdatedPassword456!',
      }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = (await loginRes.json()) as Record<string, unknown>;
    assert.equal('token' in loginBody, false);
  });

  it('M4 & M7: defaults institutional MFA off and pins data residency to single-region', async () => {
    const policy = await getAdminPolicy();
    assert.equal(policy.requireInstitutionalMfa, false);
    assert.equal(policy.defaultDataResidency, DEFAULT_DATA_RESIDENCY);

    const updated = await adminUpdatePolicy({
      allowSelfRegistration: true,
    });
    assert.equal(updated.defaultDataResidency, DEFAULT_DATA_RESIDENCY);
  });

  it('M5: enforces workspace text length, per-item byte size, and dataset count quotas', async () => {
    const reg = await registerUser('quota-user@example.org');
    assert.equal(reg.res.status, 200);
    assert.ok(reg.cookie);

    const longTextRes = await fetch(`${baseUrl}/api/workspace/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
      body: JSON.stringify({
        document: {
          id: 'doc_long',
          title: 'Too long text',
          fileName: 'long.txt',
          mimeType: 'text/plain',
          uploadedAt: new Date().toISOString(),
          collection: 'Test',
          wordCount: 1,
          chunkCount: 0,
          chunks: [],
          rawText: 'a'.repeat(500_050),
        },
      }),
    });
    assert.equal(longTextRes.status, 413);

    const hugeDocRes = await fetch(`${baseUrl}/api/workspace/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
      body: JSON.stringify({
        document: {
          id: 'doc_huge',
          title: 'Huge chunks',
          fileName: 'huge.txt',
          mimeType: 'text/plain',
          uploadedAt: new Date().toISOString(),
          collection: 'Test',
          wordCount: 1,
          chunkCount: 4,
          chunks: [
            { id: 'c1', index: 1, text: 'x'.repeat(450_000) },
            { id: 'c2', index: 2, text: 'x'.repeat(450_000) },
            { id: 'c3', index: 3, text: 'x'.repeat(450_000) },
            { id: 'c4', index: 4, text: 'x'.repeat(450_000) },
          ],
          rawText: 'short',
        },
      }),
    });
    assert.equal(hugeDocRes.status, 413);

    for (let i = 1; i <= 20; i++) {
      const dsRes: Response = await fetch(`${baseUrl}/api/workspace/datasets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'SILACIA-App',
          Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
        },
        body: JSON.stringify({
          dataset: {
            id: `ds_${i}`,
            name: `Dataset ${i}`,
            sourceLabel: 'Test',
            createdAt: new Date().toISOString(),
            columns: ['a'],
            rows: [{ a: i }],
          },
        }),
      });
      assert.equal(dsRes.status, 200);
    }

    const ds21 = await fetch(`${baseUrl}/api/workspace/datasets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
      body: JSON.stringify({
        dataset: {
          id: 'ds_21',
          name: 'Dataset 21',
          sourceLabel: 'Test',
          createdAt: new Date().toISOString(),
          columns: ['a'],
          rows: [{ a: 21 }],
        },
      }),
    });
    assert.equal(ds21.status, 413);
  });

  it('M6: public asset guard passes and legacy public/assets directory is absent', () => {
    assert.equal(fs.existsSync(path.resolve('public/assets')), false);
    execFileSync(process.execPath, ['scripts/check-public-assets.mjs'], {
      stdio: 'pipe',
    });
  });

  it('M8: deletes user account and all related rows transactionally', async () => {
    const email = 'delete-me@example.org';
    const reg = await registerUser(email);
    assert.equal(reg.res.status, 200);
    assert.ok(reg.cookie);
    const userId = String((reg.body.user as Record<string, unknown>).id);

    await fetch(`${baseUrl}/api/workspace/datasets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
      body: JSON.stringify({
        dataset: {
          id: 'ds_del',
          name: 'To delete',
          sourceLabel: 'Test',
          createdAt: new Date().toISOString(),
          columns: ['x'],
          rows: [{ x: 1 }],
        },
      }),
    });

    await fetch(`${baseUrl}/api/workspace/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
      body: JSON.stringify({
        document: {
          id: 'doc_del',
          title: 'To delete',
          fileName: 'del.txt',
          mimeType: 'text/plain',
          uploadedAt: new Date().toISOString(),
          collection: 'Test',
          wordCount: 1,
          chunkCount: 0,
          chunks: [],
          rawText: 'bye',
        },
      }),
    });

    await fetch(`${baseUrl}/api/workspace/dossiers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
      body: JSON.stringify({
        dossier: {
          id: 'dos_del',
          question: 'Delete me?',
          createdAt: new Date().toISOString(),
          status: 'completed',
        },
      }),
    });

    withSqlite((db) => {
      db.prepare('UPDATE users SET token_balance = 100 WHERE id = ?').run(userId);
    });
    const resDel = await reserveResearchTokensInDb({
      reservationId: 'res_del',
      userId,
      amount: 10,
      kind: 'research_run',
      referenceId: 'ref_del',
      maxConcurrent: 2,
      ttlSeconds: 300,
    });
    assert.equal(resDel.ok, true);

    await saveAuthChallenge({
      id: 'ch_del',
      kind: 'reset',
      userIdOrEmail: email,
      secretCode: 'hash',
      expiresAt: Date.now() + 60_000,
      attempts: 0,
    });

    await insertOAuthState({
      state: 'st_del',
      provider: 'orcid',
      mode: 'link',
      userId,
      nonceHash: 'nh',
      codeVerifier: null,
      redirectUri: 'https://silacia.co.za/auth/orcid/callback',
      expiresAt: Date.now() + 60_000,
    });

    const delRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
      body: JSON.stringify({ password: 'Password123!' }),
    });
    assert.equal(delRes.status, 200);

    const counts = withSqlite((db) => ({
      users: (
        db.prepare('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(userId) as {
          c: number;
        }
      ).c,
      dossiers: (
        db
          .prepare('SELECT COUNT(*) AS c FROM dossiers WHERE user_id = ?')
          .get(userId) as { c: number }
      ).c,
      docs: (
        db
          .prepare('SELECT COUNT(*) AS c FROM library_documents WHERE user_id = ?')
          .get(userId) as { c: number }
      ).c,
      datasets: (
        db
          .prepare('SELECT COUNT(*) AS c FROM datasets WHERE user_id = ?')
          .get(userId) as { c: number }
      ).c,
      txs: (
        db
          .prepare('SELECT COUNT(*) AS c FROM token_transactions WHERE user_id = ?')
          .get(userId) as { c: number }
      ).c,
      reservations: (
        db
          .prepare('SELECT COUNT(*) AS c FROM token_reservations WHERE user_id = ?')
          .get(userId) as { c: number }
      ).c,
      challenges: (
        db
          .prepare(
            'SELECT COUNT(*) AS c FROM auth_challenges WHERE user_ref = ?'
          )
          .get(email) as { c: number }
      ).c,
      oauth: (
        db
          .prepare('SELECT COUNT(*) AS c FROM oauth_states WHERE user_id = ?')
          .get(userId) as { c: number }
      ).c,
      rateLimits: (
        db
          .prepare('SELECT COUNT(*) AS c FROM rate_limits WHERE bucket_key LIKE ?')
          .get(`%${userId}%`) as { c: number }
      ).c,
    }));

    assert.deepEqual(counts, {
      users: 0,
      dossiers: 0,
      docs: 0,
      datasets: 0,
      txs: 0,
      reservations: 0,
      challenges: 0,
      oauth: 0,
      rateLimits: 0,
    });
  });

  it('L1, L3 & L4: sanitizes Gemini errors, returns 0% traceability on empty claims, and removes /api/auth/sso', async () => {
    const prevErr = console.error;
    console.error = () => {};
    let formatted: { status: number; message: string };
    try {
      formatted = formatGeminiError(new Error('secret upstream boom'));
    } finally {
      console.error = prevErr;
    }
    assert.equal(formatted.message.includes('secret upstream boom'), false);
    assert.match(formatted.message, /err_[a-f0-9]{8}/);

    assert.equal(computeCitationTraceabilityPct([]), 0);
    assert.equal(
      computeCitationTraceabilityPct([
        { supportingSourceIds: ['s1'] },
        { supportingSourceIds: [] },
      ]),
      50
    );

    const ssoRes = await fetch(`${baseUrl}/api/auth/sso`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
      },
      body: JSON.stringify({ email: 'a@uct.ac.za' }),
    });
    assert.equal(ssoRes.status, 404);
  });

  it('DeepSeek: loads multi-key secrets safely, validates base URL, wraps array schemas, and fails over across keys', async () => {
    const keys = getDeepSeekApiKeys({
      DEEPSEEK_API_KEY: 'sk-test-primary-key-111111',
      DEEPSEEK_API_KEYS: 'sk-test-second-key-222222, MY_PLACEHOLDER_KEY, short',
      DEEPSEEK_API_KEY_3: 'sk-test-third-key-333333',
      DEEPSEEK_BASE_URL: 'https://api.deepseek.com',
      DEEPSEEK_MODEL: 'deepseek-chat',
      DEEPSEEK_KEY_ID: 'not-a-secret-key-identifier-1234',
      DEEPSEEK_USE_REASONER: 'true',
      OTHER_API_KEY: 'sk-unrelated-key-99999999',
    });
    assert.deepEqual(keys, [
      'sk-test-primary-key-111111',
      'sk-test-second-key-222222',
      'sk-test-third-key-333333',
    ]);

    assert.equal(
      getDeepSeekBaseUrl({ DEEPSEEK_BASE_URL: 'http://api.deepseek.com' }),
      'https://api.deepseek.com'
    );
    assert.equal(
      getDeepSeekBaseUrl({ DEEPSEEK_BASE_URL: 'https://169.254.169.254/latest' }),
      'https://api.deepseek.com'
    );
    assert.equal(
      getDeepSeekBaseUrl({ DEEPSEEK_BASE_URL: 'https://localhost:8080' }),
      'https://api.deepseek.com'
    );
    assert.equal(
      getDeepSeekBaseUrl({ DEEPSEEK_BASE_URL: 'https://user:pass@proxy.example.com' }),
      'https://api.deepseek.com'
    );
    assert.equal(
      getDeepSeekBaseUrl({ DEEPSEEK_BASE_URL: 'https://proxy.example.com/v1/' }),
      'https://proxy.example.com/v1'
    );

    const prevFetch = globalThis.fetch;
    resetDeepSeekCooldownsForTests();
    process.env.DEEPSEEK_API_KEY = 'sk-mock-alpha-1111111111';
    process.env.DEEPSEEK_API_KEY_2 = 'sk-mock-bravo-2222222222';
    const seenAuth: string[] = [];
    const seenRedirects: Array<RequestRedirect | undefined> = [];
    let sentSchemaHasItems = false;
    try {
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const headers = init?.headers as Record<string, string> | undefined;
        const auth = headers?.Authorization || '';
        seenAuth.push(auth);
        seenRedirects.push(init?.redirect);
        if (typeof init?.body === 'string') {
          const payload = JSON.parse(init.body) as {
            messages?: Array<{ content?: string }>;
            response_format?: { type?: string };
          };
          if (
            payload.messages?.[0]?.content?.includes('"items"') &&
            payload.response_format?.type === 'json_object'
          ) {
            sentSchemaHasItems = true;
          }
        }
        if (auth.includes('alpha')) {
          return new Response(JSON.stringify({ error: 'rate limit' }), { status: 429 });
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ items: [{ id: 'G1' }] }) } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const out = await callDeepSeekChat({
        prompt: 'Return gaps',
        jsonSchema: { type: 'ARRAY', items: { type: 'OBJECT', properties: { id: { type: 'STRING' } } } },
      });
      assert.equal(out, JSON.stringify([{ id: 'G1' }]));
      assert.equal(sentSchemaHasItems, true);
      assert.equal(seenAuth.length, 2);
      assert.ok(seenRedirects.every((r) => r === 'error'));

      // Verify raw keys never leak on auth failure
      globalThis.fetch = (async () =>
        new Response('invalid sk-mock-alpha-1111111111', { status: 401 })) as typeof fetch;
      resetDeepSeekCooldownsForTests();
      let caught: Error | null = null;
      try {
        await callDeepSeekChat({ prompt: 'hi' });
      } catch (err) {
        caught = err as Error;
      }
      assert.ok(caught);
      assert.equal(caught.message.includes('sk-mock-alpha'), false);
      assert.equal(caught.message.includes('sk-mock-bravo'), false);
    } finally {
      globalThis.fetch = prevFetch;
      delete process.env.DEEPSEEK_API_KEY;
      delete process.env.DEEPSEEK_API_KEY_2;
      resetDeepSeekCooldownsForTests();
    }
  });

  it('M15: withholds welcome grant and institutional upgrade until email confirmation (and for unverified Ory SSO)', async () => {
    const unauthSend = await fetch(`${baseUrl}/api/auth/email/send-verification`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'SILACIA-App' },
    });
    assert.equal(unauthSend.status, 401);

    const unauthVerify = await fetch(`${baseUrl}/api/auth/email/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
      },
      body: JSON.stringify({ code: '123456' }),
    });
    assert.equal(unauthVerify.status, 401);

    // Register with an accredited domain; must start at 0 tokens and individual tier (no directory leak).
    const reg = await registerUser('verify-me@uct.ac.za');
    assert.equal(reg.res.status, 200);
    assert.ok(reg.cookie);
    assert.equal(reg.body.emailVerificationRequired, true);
    const user = reg.body.user as Record<string, unknown>;
    const userId = String(user.id);
    assert.equal(user.tokenBalance, 0);
    assert.equal(user.welcomeBonusGranted, false);
    assert.equal(user.accessTier, 'individual');
    assert.equal(user.organisation, 'Test Institute');

    // Re-opening SQLite must NOT auto-backfill 100,000 tokens to unconfirmed accounts.
    resetSqliteForTests();
    const reopened = await getUserByEmail('verify-me@uct.ac.za');
    assert.ok(reopened);
    assert.equal(reopened.profile.tokenBalance, 0);
    assert.equal(reopened.profile.welcomeBonusGranted, false);

    // Paid AI route is blocked (402) before confirmation.
    const blockedPaid = await fetch(`${baseUrl}/api/discover`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
      body: JSON.stringify({
        query: 'renewable grid',
        includeWebGrounding: true,
        includeOpenAlex: false,
        includeCrossref: false,
        includeArxiv: false,
      }),
    });
    assert.equal(blockedPaid.status, 402);

    // Seed challenge and verify wrong code fails while valid 6-digit code grants 100,000 once + upgrades tier.
    await saveAuthChallenge({
      id: 'emv_test_1',
      kind: 'email_verify',
      userIdOrEmail: userId,
      secretCode: sha256Hex('482913'),
      expiresAt: Date.now() + 60_000,
      attempts: 0,
    });

    const badVerify = await fetch(`${baseUrl}/api/auth/email/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
      body: JSON.stringify({ challengeId: 'emv_test_1', code: '000000' }),
    });
    assert.equal(badVerify.status, 401);

    const okVerify = await fetch(`${baseUrl}/api/auth/email/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
      body: JSON.stringify({ challengeId: 'emv_test_1', code: '482913' }),
    });
    assert.equal(okVerify.status, 200);
    const okBody = (await okVerify.json()) as {
      granted: boolean;
      tokenBalance: number;
      user: Record<string, unknown>;
    };
    assert.equal(okBody.granted, true);
    assert.equal(okBody.tokenBalance, 100_000);
    assert.equal(okBody.user.welcomeBonusGranted, true);
    assert.equal(okBody.user.accessTier, 'institutional');

    // Replaying cannot double-grant.
    const replayVerify = await fetch(`${baseUrl}/api/auth/email/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
      body: JSON.stringify({ challengeId: 'emv_test_1', code: '482913' }),
    });
    assert.equal(replayVerify.status, 200);
    const replayBody = (await replayVerify.json()) as {
      granted: boolean;
      alreadyGranted: boolean;
      tokenBalance: number;
    };
    assert.equal(replayBody.granted, false);
    assert.equal(replayBody.alreadyGranted, true);
    assert.equal(replayBody.tokenBalance, 100_000);

    // End-to-end send-verification via mocked Resend API.
    const prevFetch = globalThis.fetch;
    process.env.RESEND_API_KEY = 're_test_mock_key_123456';
    let capturedEmailText = '';
    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === 'https://api.resend.com/emails') {
          const payload = JSON.parse(String(init?.body || '{}')) as { text?: string };
          capturedEmailText = payload.text || '';
          return new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 });
        }
        return prevFetch(input, init);
      }) as typeof fetch;

      const reg2 = await registerUser('verify-resend@example.org');
      assert.equal(reg2.res.status, 200);
      assert.ok(reg2.cookie);
      assert.equal(reg2.body.verificationEmailSent, true);
      assert.equal((reg2.body.user as Record<string, unknown>).tokenBalance, 0);
      const match = capturedEmailText.match(/\b(\d{6})\b/);
      assert.ok(match, 'expected 6-digit confirmation code in email body');

      const confirm2 = await fetch(`${baseUrl}/api/auth/email/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'SILACIA-App',
          Cookie: `${SESSION_COOKIE_NAME}=${reg2.cookie}`,
        },
        body: JSON.stringify({ code: match[1] }),
      });
      assert.equal(confirm2.status, 200);
      const confirm2Body = (await confirm2.json()) as {
        granted: boolean;
        tokenBalance: number;
      };
      assert.equal(confirm2Body.granted, true);
      assert.equal(confirm2Body.tokenBalance, 100_000);
    } finally {
      globalThis.fetch = prevFetch;
      delete process.env.RESEND_API_KEY;
    }

    // Ory SSO grants welcome tokens only when email_verified is true.
    const oryUnverified = await completeVerifiedOryLogin({
      oryIdentityId: 'ory-sub-unverified',
      email: 'unverified-ory@example.org',
      emailVerified: false,
      fullName: 'Unverified Ory',
    });
    assert.ok('user' in oryUnverified);
    assert.equal(oryUnverified.user.tokenBalance, 0);
    assert.equal(oryUnverified.user.welcomeBonusGranted, false);

    const oryVerified = await completeVerifiedOryLogin({
      oryIdentityId: 'ory-sub-verified',
      email: 'verified-ory@example.org',
      emailVerified: true,
      fullName: 'Verified Ory',
    });
    assert.ok('user' in oryVerified);
    assert.equal(oryVerified.user.tokenBalance, 100_000);
    assert.equal(oryVerified.user.welcomeBonusGranted, true);
  });

  it('M16: refuses to start or open local SQLite in production without Supabase', async () => {
    const prevEnv = process.env.NODE_ENV;
    resetSqliteForTests();
    try {
      process.env.NODE_ENV = 'production';
      assert.throws(() => assertDatabaseReady(), /SUPABASE_URL/);
      await assert.rejects(
        () => getUserByEmail('nobody@example.org'),
        /SQLite in production/i
      );
    } finally {
      process.env.NODE_ENV = prevEnv;
      resetSqliteForTests();
    }
  });

  it('L18: anonymous /api/health and /api/auth/status return minimal liveness only; admin overview keeps details', async () => {
    const health = (await (await fetch(`${baseUrl}/api/health`)).json()) as Record<
      string,
      unknown
    >;
    assert.deepEqual(Object.keys(health).sort(), ['ok', 'status', 'timestamp']);
    assert.equal(health.ok, true);
    assert.equal(health.status, 'operational');

    const authStatus = (await (
      await fetch(`${baseUrl}/api/auth/status`)
    ).json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(authStatus).sort(), ['ok', 'status']);
    assert.equal(authStatus.ok, true);
    assert.equal('institutionDirectories' in authStatus, false);
    assert.equal('oryAuthorizeOrigin' in authStatus, false);
    assert.equal('emailConfigured' in authStatus, false);
    assert.equal('orcidOauthConfigured' in authStatus, false);
    assert.equal('institutionalSsoConfigured' in authStatus, false);

    const unauthAdmin = await fetch(`${baseUrl}/api/admin/overview`);
    assert.equal(unauthAdmin.status, 401);

    const reg = await registerUser('l18-admin@example.org');
    assert.equal(reg.res.status, 200);
    assert.ok(reg.cookie);
    const userId = String((reg.body.user as Record<string, unknown>).id);

    const nonAdmin = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: {
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
    });
    assert.equal(nonAdmin.status, 403);

    withSqlite((db) => {
      db.prepare(`UPDATE users SET access_tier = 'administrator' WHERE id = ?`).run(
        userId
      );
    });

    const adminRes = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: {
        'X-Requested-With': 'SILACIA-App',
        Cookie: `${SESSION_COOKIE_NAME}=${reg.cookie}`,
      },
    });
    assert.equal(adminRes.status, 200);
    const adminBody = (await adminRes.json()) as {
      institutionDirectories: unknown[];
      configuration: Record<string, unknown>;
    };
    assert.ok(Array.isArray(adminBody.institutionDirectories));
    assert.ok(adminBody.institutionDirectories.length > 0);
    assert.equal('geminiConfigured' in adminBody.configuration, true);
    assert.equal('supabaseConfigured' in adminBody.configuration, true);
    assert.equal('schemaReady' in adminBody.configuration, true);
    assert.equal('deepseekConfigured' in adminBody.configuration, true);
    assert.equal('emailConfigured' in adminBody.configuration, true);
  });

  it('L19: CSRF check validates Origin/Referer against configured app origins and ignores X-Forwarded-Host', async () => {
    const prevAppUrl = process.env.APP_URL;
    const prevPublicUrl = process.env.PUBLIC_APP_URL;
    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.APP_URL = 'https://ais-dev-example.europe-west2.run.app';
      process.env.PUBLIC_APP_URL = 'https://app.example.org';

      const spoofed = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example',
          'X-Forwarded-Host': 'evil.example',
        },
      });
      assert.equal(spoofed.status, 403);

      const spoofedWithHeader = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example',
          'X-Forwarded-Host': 'evil.example',
          'X-Requested-With': 'SILACIA-App',
        },
      });
      assert.equal(spoofedWithHeader.status, 403);

      const spoofedReferer = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Referer: 'https://evil.example/phish',
          'X-Forwarded-Host': 'evil.example',
        },
      });
      assert.equal(spoofedReferer.status, 403);

      const validPublic = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Origin: 'https://app.example.org',
          'X-Forwarded-Host': 'evil.example',
        },
      });
      assert.equal(validPublic.status, 200);

      const validPairedPreview = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Origin: 'https://ais-pre-example.europe-west2.run.app',
        },
      });
      assert.equal(validPairedPreview.status, 200);

      process.env.NODE_ENV = 'production';
      const loopbackInProd = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Origin: 'http://127.0.0.1:3000',
          'X-Forwarded-Host': '127.0.0.1:3000',
        },
      });
      assert.equal(loopbackInProd.status, 403);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
      if (prevPublicUrl === undefined) delete process.env.PUBLIC_APP_URL;
      else process.env.PUBLIC_APP_URL = prevPublicUrl;
    }
  });

  it('M17, L20 & L21: discloses DeepSeek subprocessor, scrubs personal admin email, and ignores .env files', () => {
    const docs = fs.readFileSync(path.resolve('src/data/platformDocuments.ts'), 'utf8');
    assert.match(docs, /DeepSeek/);
    assert.match(docs, /People’s Republic of China/);

    const schema = fs.readFileSync(path.resolve('supabase/schema.sql'), 'utf8');
    assert.match(schema, /admin@example\.org/);
    assert.equal(/simao|lusimadio/i.test(schema), false);

    const gitignoreLines = fs
      .readFileSync(path.resolve('.gitignore'), 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim());
    assert.equal(gitignoreLines.includes('.env'), true);
    assert.equal(gitignoreLines.includes('.env.*'), true);
    assert.equal(gitignoreLines.includes('!.env.example'), true);
  });
});
