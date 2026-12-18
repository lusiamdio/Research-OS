import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type {
  AuthAccessTier,
  InstitutionSsoDirectory,
  ResearchInterestOption,
  ResearchRoleOption,
  UserProfile,
} from '../src/types/research.ts';
import {
  DEFAULT_DATA_RESIDENCY,
  claimWelcomeBonusInDb,
  deleteAuthChallenge,
  deleteAuthChallengesForRef,
  deleteInstitutionDirectory,
  deleteUserById,
  getAdminPolicy,
  getAuthChallenge,
  getLatestAuthChallengeForRef,
  getUserByEmail,
  getUserById,
  getUserByOrcidId,
  getUserByOryIdentityId,
  incrementAuthChallengeAttempts,
  insertTokenTransactionRow,
  insertUser,
  isTokenRevokedInDb,
  isUniqueConstraintError,
  listAllUserProfiles,
  listInstitutionDirectories,
  revokeTokenInDb,
  saveAdminPolicy,
  saveAuthChallenge,
  updateUserRecord,
  upsertInstitutionDirectory,
  type AdminPolicySettings,
} from './db.ts';
import {
  isDeliverableEmail,
  isEmailConfigured,
  sendEmailVerificationEmail,
  sendMfaCodeEmail,
  sendPasswordResetEmail,
} from './email.ts';
import { isTrustedProxyRequest } from './rateLimit.ts';
import { WELCOME_FREE_TOKENS } from './tokens.ts';

let ephemeralDevSigningKey: string | null = null;

function getConfiguredSessionSecret(): string {
  return (process.env.SESSION_SECRET || '').trim();
}

export function isSessionSecretConfigured(): boolean {
  return getConfiguredSessionSecret().length >= 32;
}

function getSessionSigningKey(): string {
  const configured = getConfiguredSessionSecret();
  if (configured.length >= 32) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'SESSION_SECRET must be set to at least 32 characters in production.'
    );
  }
  if (!ephemeralDevSigningKey) {
    ephemeralDevSigningKey = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralDevSigningKey;
}

export function assertSessionSecretReady(): void {
  if (isSessionSecretConfigured()) return;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Refusing to start in production: SESSION_SECRET must be set to at least 32 characters.'
    );
  }
  console.warn(
    '[SILACIA] Warning: SESSION_SECRET is missing or shorter than 32 characters. Using an ephemeral development signing key; sessions will not survive restarts.'
  );
}

const MAX_PASSWORD_LENGTH = 256;
const MAX_MFA_ATTEMPTS = 5;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ORCID_REGEX = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export const TOKEN_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
export const SESSION_COOKIE_NAME = 'silacia_session';

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  if (!isTrustedProxyRequest(req)) return false;
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return forwardedProto === 'https';
}

export function setSessionCookie(
  req: Request,
  res: Response,
  token: string,
  rememberMe = true,
  options?: { partitioned?: boolean }
): void {
  const https = isHttpsRequest(req);
  const usePartitioned = https && options?.partitioned !== false;
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    path: '/',
    sameSite: https ? 'none' : 'lax',
    secure: https,
    ...(usePartitioned ? { partitioned: true } : {}),
    ...(rememberMe ? { maxAge: TOKEN_TTL_MS } : {}),
  });
}

export function clearSessionCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    path: '/',
    sameSite: https ? 'none' : 'lax',
    secure: https,
  });
  if (https) {
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      path: '/',
      sameSite: 'none',
      secure: true,
      partitioned: true,
    });
  }
}

function parseConfiguredOrigin(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'MY_APP_URL') return null;
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.hostname &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed;
    }
  } catch {
    // ignore malformed URL
  }
  return null;
}

export function getTrustedAppOrigins(): Set<string> {
  const origins = new Set<string>();
  const publicUrl = parseConfiguredOrigin(process.env.PUBLIC_APP_URL || '');
  const appUrl = parseConfiguredOrigin(process.env.APP_URL || '');

  if (publicUrl) {
    origins.add(publicUrl.origin.toLowerCase());
  } else {
    origins.add('https://silacia.co.za');
    origins.add('https://www.silacia.co.za');
  }

  if (appUrl) {
    origins.add(appUrl.origin.toLowerCase());
    if (appUrl.hostname.toLowerCase().startsWith('ais-dev-')) {
      const pairedHost = appUrl.host.toLowerCase().replace(/^ais-dev-/, 'ais-pre-');
      origins.add(`https://${pairedHost}`);
    }
  }

  const extra = (process.env.ALLOWED_ORIGINS || '').split(',');
  for (const entry of extra) {
    const parsed = parseConfiguredOrigin(entry);
    if (parsed) origins.add(parsed.origin.toLowerCase());
  }

  return origins;
}

export function hasTrustedCsrfOrigin(req: Request): boolean {
  const originHeader =
    (typeof req.headers.origin === 'string' && req.headers.origin.trim()) ||
    (typeof req.headers.referer === 'string' && req.headers.referer.trim()) ||
    '';

  if (originHeader) {
    let parsed: URL;
    try {
      parsed = new URL(originHeader);
    } catch {
      return false;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const candidateOrigin = parsed.origin.toLowerCase();
    if (getTrustedAppOrigins().has(candidateOrigin)) {
      return true;
    }
    if (
      process.env.NODE_ENV !== 'production' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  }

  // Same-origin GET requests may omit Origin/Referer; browsers cannot send a
  // custom header cross-origin without explicit CORS permission.
  return req.headers['x-requested-with'] === 'SILACIA-App';
}

export async function resolveSessionFromCookie(req: Request): Promise<{
  user: UserProfile;
  jti: string;
} | null> {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE_NAME] || '';
  if (!token) return null;
  const payload = await verifySessionToken(token);
  if (!payload) return null;
  const stored = await getUserById(payload.sub);
  if (!stored) return null;
  if (payload.ver !== (stored.tokenVersion ?? 1)) return null;
  return { user: stored.profile, jti: payload.jti };
}

export const VALID_ROLES: ResearchRoleOption[] = [
  'Academic researcher',
  'University student',
  'Research professional',
  'Policy analyst',
  'Government official',
  'Corporate R&D professional',
  'Institutional administrator',
];

export const VALID_INTERESTS: ResearchInterestOption[] = [
  'Artificial Intelligence',
  'Public Policy',
  'Economics',
  'Governance',
  'Education',
  'Climate & Sustainability',
  'Health Sciences',
  'International Relations',
  'Engineering',
  'Social Sciences',
];

function hashPassword(
  password: string,
  existingSalt?: string
): {
  salt: string;
  hash: string;
} {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(
  password: string,
  salt: string,
  expectedHash: string
): boolean {
  if (!password || !salt || !expectedHash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

interface SessionTokenPayload {
  sub: string;
  tier: AuthAccessTier;
  jti: string;
  ver: number;
  exp: number;
}

function signToken(payload: SessionTokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export async function verifySessionToken(
  token: string
): Promise<SessionTokenPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  let parsed: Partial<SessionTokenPayload>;
  try {
    parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Partial<SessionTokenPayload>;
  } catch {
    return null;
  }
  if (
    typeof parsed.sub !== 'string' ||
    !parsed.sub ||
    typeof parsed.jti !== 'string' ||
    !parsed.jti ||
    typeof parsed.exp !== 'number' ||
    typeof parsed.ver !== 'number' ||
    !Number.isInteger(parsed.ver) ||
    !parsed.tier
  ) {
    return null;
  }
  if (Date.now() > parsed.exp) return null;
  if (await isTokenRevokedInDb(parsed.jti)) return null;
  return parsed as SessionTokenPayload;
}

export function issueSessionForUser(
  profile: UserProfile,
  tokenVersion = 1
): {
  token: string;
  user: UserProfile;
} {
  const jti = crypto.randomBytes(16).toString('hex');
  const token = signToken({
    sub: profile.id,
    tier: profile.accessTier,
    jti,
    ver: Number.isInteger(tokenVersion) && tokenVersion > 0 ? tokenVersion : 1,
    exp: Date.now() + TOKEN_TTL_MS,
  });
  return { token, user: profile };
}

export interface AuthenticatedRequest extends Request {
  authUser?: UserProfile;
  authTokenJti?: string;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME] || '';
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!hasTrustedCsrfOrigin(req)) {
      res.status(403).json({ error: 'Cross-site request blocked.' });
      return;
    }
    const payload = await verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Invalid or expired session.' });
      return;
    }
    const stored = await getUserById(payload.sub);
    if (!stored) {
      res.status(401).json({ error: 'Account session no longer exists.' });
      return;
    }
    if (payload.ver !== (stored.tokenVersion ?? 1)) {
      res.status(401).json({ error: 'Session has been invalidated. Please sign in again.' });
      return;
    }
    req.authUser = stored.profile;
    req.authTokenJti = payload.jti;
  } catch (err) {
    next(err);
    return;
  }
  next();
}

export function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.authUser || req.authUser.accessTier !== 'administrator') {
    res
      .status(403)
      .json({ error: 'Administrator privileges are required for this action.' });
    return;
  }
  next();
}

export async function getPublicPolicySummary() {
  const policy = await getAdminPolicy();
  return {
    requireInstitutionalMfa: policy.requireInstitutionalMfa,
    allowSelfRegistration: policy.allowSelfRegistration,
    enforceOrcidForPublish: policy.enforceOrcidForPublish,
    defaultDataResidency: DEFAULT_DATA_RESIDENCY,
  };
}

export async function getAuthGatewayStatus() {
  return {
    ok: true,
    status: 'operational',
  };
}

const EMAIL_VERIFY_TTL_MS = 1000 * 60 * 15; // 15 minutes

function getDbErrorCode(err: unknown): string {
  if (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string'
  ) {
    return (err as { code: string }).code;
  }
  return '';
}

async function createAndSendEmailVerification(profile: {
  id: string;
  email: string;
  fullName: string;
}): Promise<
  | { ok: true; challengeId: string }
  | { ok: false; status: number; error: string }
> {
  if (!isDeliverableEmail(profile.email)) {
    return {
      ok: false,
      status: 400,
      error: 'Your account does not have a deliverable email address to verify.',
    };
  }
  if (!isEmailConfigured()) {
    return {
      ok: false,
      status: 503,
      error:
        'Email delivery is not configured yet. Please contact your administrator.',
    };
  }

  const challengeId = `emv_${crypto.randomBytes(16).toString('hex')}`;
  const code = String(crypto.randomInt(100000, 1000000));
  try {
    await deleteAuthChallengesForRef(profile.id, 'email_verify');
    await saveAuthChallenge({
      id: challengeId,
      kind: 'email_verify',
      userIdOrEmail: profile.id,
      secretCode: sha256Hex(code),
      expiresAt: Date.now() + EMAIL_VERIFY_TTL_MS,
      attempts: 0,
    });
  } catch (err) {
    const codeStr = getDbErrorCode(err);
    if (codeStr === '23514' || codeStr === '42P01') {
      return {
        ok: false,
        status: 503,
        error:
          'Email verification is temporarily unavailable while the latest database migration is pending.',
      };
    }
    throw err;
  }

  const sent = await sendEmailVerificationEmail({
    to: profile.email,
    fullName: profile.fullName,
    code,
  });
  if (!sent.ok) {
    await deleteAuthChallenge(challengeId).catch(() => {});
    return { ok: false, status: 502, error: sent.error };
  }

  return { ok: true, challengeId };
}

export async function registerResearcherAccount(input: {
  fullName: string;
  email: string;
  password: string;
  country: string;
  organisation: string;
  role: ResearchRoleOption;
  accessTier?: AuthAccessTier;
}): Promise<
  | {
      token: string;
      user: UserProfile;
      emailVerificationRequired: boolean;
      verificationEmailSent: boolean;
      verificationChallengeId?: string;
    }
  | { error: string; status: number }
> {
  const policy = await getAdminPolicy();
  if (!policy.allowSelfRegistration) {
    return {
      error:
        'Self-registration is currently restricted by your institutional administrator.',
      status: 403,
    };
  }

  const email = input.email.trim().toLowerCase();
  if (!EMAIL_REGEX.test(email)) {
    return { error: 'Enter a valid work or academic email address.', status: 400 };
  }
  if (input.fullName.trim().length < 2) {
    return { error: 'Full name is required.', status: 400 };
  }
  if (input.password.length < 8 || input.password.length > MAX_PASSWORD_LENGTH) {
    return {
      error: 'Password must be between 8 and 256 characters long.',
      status: 400,
    };
  }

  const safeRole: ResearchRoleOption = VALID_ROLES.includes(input.role)
    ? input.role === 'Institutional administrator'
      ? 'Research professional'
      : input.role
    : 'Academic researcher';

  const { salt, hash } = hashPassword(input.password);
  const now = new Date().toISOString();

  if (await getUserByEmail(email)) {
    return {
      error: 'An account with this email already exists. Please sign in.',
      status: 409,
    };
  }

  // Start with 0 tokens and individual tier until the email address is confirmed.
  // Both the 100,000-token welcome grant and accredited directory upgrade happen
  // strictly inside verifyEmailAndGrantWelcomeBonus after the 6-digit code matches.
  const profile: UserProfile = {
    id: `usr_${crypto.randomBytes(8).toString('hex')}`,
    fullName: input.fullName.trim(),
    email,
    country: input.country.trim() || 'South Africa',
    organisation: input.organisation.trim() || 'Independent Research',
    role: safeRole,
    accessTier: 'individual',
    interests: [],
    mfaEnabled: false,
    onboardingCompleted: false,
    ssoProvider: 'credentials',
    tokenBalance: 0,
    welcomeBonusGranted: false,
    createdAt: now,
    lastLoginAt: now,
  };

  try {
    await insertUser({
      profile,
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: 1,
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return {
        error: 'An account with this email already exists. Please sign in.',
        status: 409,
      };
    }
    throw err;
  }

  let verificationEmailSent = false;
  let verificationChallengeId: string | undefined;
  if (isEmailConfigured() && isDeliverableEmail(email)) {
    try {
      const sent = await createAndSendEmailVerification(profile);
      if (sent.ok) {
        verificationEmailSent = true;
        verificationChallengeId = sent.challengeId;
      }
    } catch {
      // Registration still succeeds with 0 tokens; user can retry from Token Wallet.
    }
  }

  return {
    ...issueSessionForUser(profile, 1),
    emailVerificationRequired: true,
    verificationEmailSent,
    ...(verificationChallengeId ? { verificationChallengeId } : {}),
  };
}

export async function requestEmailVerificationCode(userId: string): Promise<
  | { sent: true; challengeId: string; email: string }
  | { alreadyVerified: true; message: string }
  | { error: string; status: number }
> {
  const stored = await getUserById(userId);
  if (!stored) {
    return { error: 'Account not found.', status: 404 };
  }
  if (stored.profile.accessTier === 'administrator') {
    return {
      alreadyVerified: true,
      message: 'Administrator accounts do not require welcome-grant verification.',
    };
  }
  if (stored.profile.welcomeBonusGranted) {
    return {
      alreadyVerified: true,
      message: 'Your email is already confirmed and your welcome grant has been credited.',
    };
  }

  const sent = await createAndSendEmailVerification(stored.profile);
  if (!sent.ok) {
    return { error: sent.error, status: sent.status };
  }
  return {
    sent: true,
    challengeId: sent.challengeId,
    email: stored.profile.email,
  };
}

export async function verifyEmailAndGrantWelcomeBonus(input: {
  userId: string;
  code: string;
  challengeId?: string;
}): Promise<
  | {
      user: UserProfile;
      granted: boolean;
      alreadyGranted: boolean;
      tokenBalance: number;
    }
  | { error: string; status: number }
> {
  const code = input.code.trim();
  const challengeId = (input.challengeId || '').trim();
  if (!/^\d{6}$/.test(code)) {
    return { error: 'Enter a valid 6-digit confirmation code.', status: 400 };
  }

  const stored = await getUserById(input.userId);
  if (!stored) {
    return { error: 'Account not found.', status: 404 };
  }
  if (
    stored.profile.welcomeBonusGranted ||
    stored.profile.accessTier === 'administrator'
  ) {
    return {
      user: stored.profile,
      granted: false,
      alreadyGranted: true,
      tokenBalance: stored.profile.tokenBalance,
    };
  }

  const challenge = challengeId
    ? await getAuthChallenge(challengeId, 'email_verify')
    : await getLatestAuthChallengeForRef(input.userId, 'email_verify');

  if (
    !challenge ||
    challenge.userIdOrEmail !== input.userId ||
    Date.now() > challenge.expiresAt
  ) {
    if (challenge && challenge.userIdOrEmail === input.userId) {
      await deleteAuthChallenge(challenge.id);
    }
    return {
      error: 'Confirmation code expired or not found. Request a new code.',
      status: 401,
    };
  }

  if ((challenge.attempts ?? 0) >= MAX_MFA_ATTEMPTS) {
    await deleteAuthChallenge(challenge.id);
    return {
      error: 'Too many failed confirmation attempts. Request a new code.',
      status: 401,
    };
  }

  if (!timingSafeStringEqual(sha256Hex(code), challenge.secretCode)) {
    const attempts = await incrementAuthChallengeAttempts(challenge.id);
    if (attempts >= MAX_MFA_ATTEMPTS) {
      await deleteAuthChallenge(challenge.id);
      return {
        error: 'Too many failed confirmation attempts. Request a new code.',
        status: 401,
      };
    }
    return { error: 'Invalid 6-digit confirmation code.', status: 401 };
  }

  let claimed: { granted: boolean; tokenBalance: number; reason?: string };
  try {
    claimed = await claimWelcomeBonusInDb({
      userId: input.userId,
      amount: WELCOME_FREE_TOKENS,
    });
  } catch (err) {
    if (getDbErrorCode(err) === 'PGRST202') {
      return {
        error:
          'Email verification is temporarily unavailable while the latest database migration is pending.',
        status: 503,
      };
    }
    throw err;
  }

  await deleteAuthChallengesForRef(input.userId, 'email_verify').catch(() => {});

  const refreshed = (await getUserById(input.userId)) || stored;
  const emailDomain = refreshed.profile.email.split('@')[1] || '';
  if (emailDomain && refreshed.profile.accessTier === 'individual') {
    const directories = await listInstitutionDirectories();
    const matchedDirectory = directories.find(
      (d) => d.domain.toLowerCase() === emailDomain.toLowerCase()
    );
    if (matchedDirectory) {
      refreshed.profile.accessTier = 'institutional';
      if (
        !refreshed.profile.organisation ||
        refreshed.profile.organisation === 'Independent Research'
      ) {
        refreshed.profile.organisation = matchedDirectory.name;
      }
      if (!refreshed.profile.country) {
        refreshed.profile.country = matchedDirectory.country;
      }
      await updateUserRecord(refreshed);
    }
  }

  const finalUser = (await getUserById(input.userId))?.profile || refreshed.profile;
  return {
    user: finalUser,
    granted: claimed.granted,
    alreadyGranted: claimed.reason === 'ALREADY_GRANTED',
    tokenBalance: finalUser.tokenBalance,
  };
}

export async function loginWithCredentials(input: {
  email: string;
  password: string;
  accessTier: AuthAccessTier;
  organisationDomain?: string;
}): Promise<
  | { token: string; user: UserProfile; mfaRequired?: false }
  | { mfaRequired: true; challengeId: string; email: string }
  | { error: string; status: number }
> {
  const email = input.email.trim().toLowerCase();
  if (!email || !input.password || input.password.length > MAX_PASSWORD_LENGTH) {
    return { error: 'Email and password are required.', status: 400 };
  }

  const policy = await getAdminPolicy();

  const stored = await getUserByEmail(email);
  if (
    !stored ||
    !verifyPassword(input.password, stored.passwordSalt, stored.passwordHash)
  ) {
    return { error: 'Invalid email or password.', status: 401 };
  }

  if (
    input.accessTier === 'administrator' &&
    stored.profile.accessTier !== 'administrator'
  ) {
    return {
      error: 'This account does not hold administrator privileges.',
      status: 403,
    };
  }

  const directories = await listInstitutionDirectories();
  const emailDomain = email.split('@')[1] || '';
  const matchedDirectory = directories.find(
    (d) => d.domain.toLowerCase() === emailDomain
  );

  if (
    matchedDirectory &&
    stored.profile.accessTier === 'individual' &&
    stored.profile.welcomeBonusGranted
  ) {
    stored.profile.accessTier = 'institutional';
    if (
      !stored.profile.organisation ||
      stored.profile.organisation === 'Independent Research'
    ) {
      stored.profile.organisation = matchedDirectory.name;
    }
  }

  if (
    input.accessTier === 'institutional' &&
    stored.profile.accessTier === 'individual'
  ) {
    return {
      error:
        'Institutional access requires an accredited organisational email or an Institutional account.',
      status: 403,
    };
  }

  stored.profile.lastLoginAt = new Date().toISOString();
  await updateUserRecord(stored);

  const requiresMfa =
    stored.profile.accessTier === 'administrator' ||
    stored.profile.mfaEnabled ||
    (stored.profile.accessTier === 'institutional' &&
      policy.requireInstitutionalMfa);

  if (requiresMfa) {
    if (!isEmailConfigured()) {
      return {
        error:
          'Multi-factor verification requires email delivery to be configured by an administrator.',
        status: 503,
      };
    }
    if (!isDeliverableEmail(stored.profile.email)) {
      return {
        error:
          'Your account does not have a deliverable email address for multi-factor verification.',
        status: 400,
      };
    }
    const challengeId = `mfa_${crypto.randomBytes(16).toString('hex')}`;
    const code = String(crypto.randomInt(100000, 1000000));
    await saveAuthChallenge({
      id: challengeId,
      kind: 'mfa',
      userIdOrEmail: stored.profile.id,
      secretCode: sha256Hex(code),
      expiresAt: Date.now() + 1000 * 60 * 5,
      attempts: 0,
    });
    const sent = await sendMfaCodeEmail({
      to: stored.profile.email,
      fullName: stored.profile.fullName,
      code,
    });
    if (!sent.ok) {
      await deleteAuthChallenge(challengeId);
      return { error: sent.error, status: 502 };
    }
    return {
      mfaRequired: true,
      challengeId,
      email: stored.profile.email,
    };
  }

  return {
    ...issueSessionForUser(stored.profile, stored.tokenVersion),
    mfaRequired: false,
  };
}

export async function verifyMfaChallenge(input: {
  challengeId: string;
  code: string;
}): Promise<
  { token: string; user: UserProfile } | { error: string; status: number }
> {
  const challengeId = input.challengeId.trim();
  const code = input.code.trim();
  if (!challengeId || !/^\d{6}$/.test(code)) {
    return { error: 'Enter a valid 6-digit verification code.', status: 400 };
  }
  const challenge = await getAuthChallenge(challengeId, 'mfa');
  if (!challenge || Date.now() > challenge.expiresAt) {
    if (challenge) await deleteAuthChallenge(challenge.id);
    return {
      error: 'Verification challenge expired. Please sign in again.',
      status: 401,
    };
  }
  if ((challenge.attempts ?? 0) >= MAX_MFA_ATTEMPTS) {
    await deleteAuthChallenge(challenge.id);
    return {
      error: 'Too many failed verification attempts. Please sign in again.',
      status: 401,
    };
  }
  if (!timingSafeStringEqual(sha256Hex(code), challenge.secretCode)) {
    const attempts = await incrementAuthChallengeAttempts(challenge.id);
    if (attempts >= MAX_MFA_ATTEMPTS) {
      await deleteAuthChallenge(challenge.id);
      return {
        error: 'Too many failed verification attempts. Please sign in again.',
        status: 401,
      };
    }
    return { error: 'Invalid 6-digit verification code.', status: 401 };
  }
  await deleteAuthChallenge(challenge.id);
  const stored = await getUserById(challenge.userIdOrEmail);
  if (!stored) {
    return { error: 'Account not found.', status: 404 };
  }
  return issueSessionForUser(stored.profile, stored.tokenVersion);
}

// Called strictly after server-side ORCID OAuth 2.0 code exchange succeeds.
export async function completeVerifiedOrcidLogin(input: {
  orcidId: string;
  verifiedName: string;
}): Promise<
  { token: string; user: UserProfile } | { error: string; status: number }
> {
  const cleanedOrcid = input.orcidId.trim().toUpperCase();
  if (!ORCID_REGEX.test(cleanedOrcid)) {
    return { error: 'Invalid ORCID identifier.', status: 400 };
  }
  const syntheticEmail = `${cleanedOrcid.toLowerCase()}@orcid.silacia.co.za.local`;
  const legacyEmail = `${cleanedOrcid.toLowerCase()}@orcid.research-os.local`;

  const findExistingOrcid = async () => {
    const [byOrcid, byNewEmail, byLegacyEmail] = await Promise.all([
      getUserByOrcidId(cleanedOrcid),
      getUserByEmail(syntheticEmail),
      getUserByEmail(legacyEmail),
    ]);
    return (
      byOrcid ||
      (byNewEmail?.profile.ssoProvider === 'orcid' ? byNewEmail : null) ||
      (byLegacyEmail?.profile.ssoProvider === 'orcid' ? byLegacyEmail : null)
    );
  };

  const existing = await findExistingOrcid();
  const now = new Date().toISOString();

  if (existing) {
    if (existing.profile.accessTier === 'administrator') {
      return {
        error: 'Administrator accounts must sign in through the Administrator tab.',
        status: 403,
      };
    }
    existing.profile.lastLoginAt = now;
    existing.profile.orcidId = cleanedOrcid;
    if (input.verifiedName.trim()) {
      existing.profile.orcidVerifiedName = input.verifiedName.trim();
    }
    await updateUserRecord(existing);
    return issueSessionForUser(existing.profile, existing.tokenVersion);
  }

  const policy = await getAdminPolicy();
  if (!policy.allowSelfRegistration) {
    return {
      error:
        'New ORCID self-registration is currently restricted by your administrator.',
      status: 403,
    };
  }

  const targetProfile: UserProfile = {
    id: `usr_${crypto.randomBytes(8).toString('hex')}`,
    fullName: input.verifiedName.trim() || cleanedOrcid,
    email: syntheticEmail,
    country: 'South Africa',
    organisation: 'ORCID Scholarly Network',
    role: 'Academic researcher',
    accessTier: 'individual',
    interests: [],
    orcidId: cleanedOrcid,
    orcidVerifiedName: input.verifiedName.trim() || cleanedOrcid,
    mfaEnabled: false,
    onboardingCompleted: false,
    ssoProvider: 'orcid',
    tokenBalance: WELCOME_FREE_TOKENS,
    welcomeBonusGranted: true,
    createdAt: now,
    lastLoginAt: now,
  };

  try {
    await insertUser({
      profile: targetProfile,
      passwordSalt: '',
      passwordHash: '',
      tokenVersion: 1,
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const raced = await findExistingOrcid();
      if (raced) {
        if (raced.profile.accessTier === 'administrator') {
          return {
            error: 'Administrator accounts must sign in through the Administrator tab.',
            status: 403,
          };
        }
        raced.profile.lastLoginAt = now;
        await updateUserRecord(raced);
        return issueSessionForUser(raced.profile, raced.tokenVersion);
      }
      return {
        error: 'An account linked to this ORCID already exists.',
        status: 409,
      };
    }
    throw err;
  }

  try {
    await insertTokenTransactionRow({
      id: `tok_welcome_${targetProfile.id}`,
      userId: targetProfile.id,
      kind: 'welcome_grant',
      tokensDelta: WELCOME_FREE_TOKENS,
      balanceAfter: WELCOME_FREE_TOKENS,
      amountUsdCents: null,
      referenceId: 'WELCOME-100K',
      description: 'First-time sign-up welcome grant (100,000 free tokens)',
      createdAt: now,
    });
  } catch (err) {
    await deleteUserById(targetProfile.id).catch(() => {});
    throw err;
  }

  return issueSessionForUser(targetProfile, 1);
}

// Called strictly after server-side ORCID OAuth 2.0 code exchange succeeds in link mode.
export async function linkVerifiedOrcidToUser(input: {
  userId: string;
  orcidId: string;
  verifiedName: string;
}): Promise<{ user: UserProfile } | { error: string; status: number }> {
  const cleanedOrcid = input.orcidId.trim().toUpperCase();
  if (!ORCID_REGEX.test(cleanedOrcid)) {
    return { error: 'Invalid ORCID identifier.', status: 400 };
  }
  const stored = await getUserById(input.userId);
  if (!stored) {
    return { error: 'Account not found.', status: 404 };
  }
  const existingOwner = await getUserByOrcidId(cleanedOrcid);
  if (existingOwner && existingOwner.profile.id !== stored.profile.id) {
    return {
      error: 'This ORCID iD is already linked to another SILACIA account.',
      status: 409,
    };
  }
  stored.profile.orcidId = cleanedOrcid;
  stored.profile.orcidVerifiedName = input.verifiedName.trim() || cleanedOrcid;
  try {
    await updateUserRecord(stored);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return {
        error: 'This ORCID iD is already linked to another SILACIA account.',
        status: 409,
      };
    }
    throw err;
  }
  return { user: stored.profile };
}

export async function unlinkOrcidFromUser(
  userId: string
): Promise<{ user: UserProfile } | { error: string; status: number }> {
  const stored = await getUserById(userId);
  if (!stored) {
    return { error: 'Account not found.', status: 404 };
  }
  if (!stored.profile.orcidId) {
    return { user: stored.profile };
  }
  const isOrcidOnlyLogin =
    stored.profile.ssoProvider === 'orcid' &&
    (!stored.passwordHash || !isDeliverableEmail(stored.profile.email));
  if (isOrcidOnlyLogin) {
    return {
      error:
        'You cannot unlink the ORCID iD used as the sole sign-in method for this account.',
      status: 400,
    };
  }
  stored.profile.orcidId = undefined;
  stored.profile.orcidVerifiedName = undefined;
  await updateUserRecord(stored);
  return { user: stored.profile };
}

// Called strictly after server-side Ory OAuth 2.0 / OIDC code exchange & userinfo fetch succeed.
export async function completeVerifiedOryLogin(input: {
  oryIdentityId: string;
  email?: string;
  emailVerified: boolean;
  fullName: string;
}): Promise<
  { token: string; user: UserProfile } | { error: string; status: number }
> {
  const sub = input.oryIdentityId.trim();
  if (!sub || sub.length > 256) {
    return { error: 'Invalid institutional SSO identifier.', status: 400 };
  }

  const normalizedEmail = input.email ? input.email.trim().toLowerCase() : '';
  const hasVerifiedEmail = Boolean(
    normalizedEmail &&
      normalizedEmail.length <= 254 &&
      EMAIL_REGEX.test(normalizedEmail) &&
      input.emailVerified === true
  );

  const directories = hasVerifiedEmail ? await listInstitutionDirectories() : [];
  const emailDomain = hasVerifiedEmail ? normalizedEmail.split('@')[1] || '' : '';
  const matchedDirectory = hasVerifiedEmail
    ? directories.find((d) => d.domain.toLowerCase() === emailDomain)
    : undefined;

  const now = new Date().toISOString();

  const applyVerifiedDirectoryUpgrade = (profile: UserProfile) => {
    if (matchedDirectory && profile.accessTier === 'individual') {
      profile.accessTier = 'institutional';
      if (
        !profile.organisation ||
        profile.organisation === 'Independent Research' ||
        profile.organisation === 'Ory Federated Identity'
      ) {
        profile.organisation = matchedDirectory.name;
      }
      if (!profile.country || profile.country === 'South Africa') {
        profile.country = matchedDirectory.country;
      }
    }
  };

  const existingByOry = await getUserByOryIdentityId(sub);
  if (existingByOry) {
    if (existingByOry.profile.accessTier === 'administrator') {
      return {
        error:
          'Administrator accounts must sign in through the Administrator tab.',
        status: 403,
      };
    }
    existingByOry.profile.lastLoginAt = now;
    applyVerifiedDirectoryUpgrade(existingByOry.profile);
    await updateUserRecord(existingByOry);
    return issueSessionForUser(existingByOry.profile, existingByOry.tokenVersion);
  }

  // Only link to an existing email account when Ory explicitly asserts email_verified === true.
  if (hasVerifiedEmail) {
    const existingByEmail = await getUserByEmail(normalizedEmail);
    if (existingByEmail) {
      if (existingByEmail.profile.accessTier === 'administrator') {
        return {
          error:
            'Administrator accounts must sign in through the Administrator tab.',
          status: 403,
        };
      }
      if (
        existingByEmail.oryIdentityId &&
        existingByEmail.oryIdentityId !== sub
      ) {
        return {
          error: 'This email is already linked to a different SSO identity.',
          status: 409,
        };
      }
      existingByEmail.oryIdentityId = sub;
      existingByEmail.profile.lastLoginAt = now;
      applyVerifiedDirectoryUpgrade(existingByEmail.profile);
      await updateUserRecord(existingByEmail);
      return issueSessionForUser(
        existingByEmail.profile,
        existingByEmail.tokenVersion
      );
    }
  }

  const policy = await getAdminPolicy();
  if (!policy.allowSelfRegistration) {
    return {
      error:
        'New institutional SSO registration is currently restricted by your administrator.',
      status: 403,
    };
  }

  const targetEmail = hasVerifiedEmail
    ? normalizedEmail
    : `ory_${sha256Hex(sub).slice(0, 24)}@ory.silacia.co.za.local`;

  const displayName =
    input.fullName.trim().slice(0, 120) ||
    (hasVerifiedEmail ? normalizedEmail.split('@')[0] : 'Institutional Researcher');

  const targetProfile: UserProfile = {
    id: `usr_${crypto.randomBytes(8).toString('hex')}`,
    fullName: displayName,
    email: targetEmail,
    country: matchedDirectory?.country || 'South Africa',
    organisation: matchedDirectory?.name || 'Ory Federated Identity',
    role: 'Academic researcher',
    accessTier: matchedDirectory ? 'institutional' : 'individual',
    interests: [],
    mfaEnabled: false,
    onboardingCompleted: false,
    ssoProvider: matchedDirectory ? 'institutional_sso' : 'ory',
    tokenBalance: hasVerifiedEmail ? WELCOME_FREE_TOKENS : 0,
    welcomeBonusGranted: hasVerifiedEmail,
    createdAt: now,
    lastLoginAt: now,
  };

  try {
    await insertUser({
      profile: targetProfile,
      passwordSalt: '',
      passwordHash: '',
      oryIdentityId: sub,
      tokenVersion: 1,
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const raced = await getUserByOryIdentityId(sub);
      if (raced) {
        if (raced.profile.accessTier === 'administrator') {
          return {
            error:
              'Administrator accounts must sign in through the Administrator tab.',
            status: 403,
          };
        }
        raced.profile.lastLoginAt = now;
        await updateUserRecord(raced);
        return issueSessionForUser(raced.profile, raced.tokenVersion);
      }
      return {
        error: 'An account linked to this institutional identity already exists.',
        status: 409,
      };
    }
    throw err;
  }

  if (hasVerifiedEmail) {
    try {
      await insertTokenTransactionRow({
        id: `tok_welcome_${targetProfile.id}`,
        userId: targetProfile.id,
        kind: 'welcome_grant',
        tokensDelta: WELCOME_FREE_TOKENS,
        balanceAfter: WELCOME_FREE_TOKENS,
        amountUsdCents: null,
        referenceId: 'WELCOME-100K',
        description: 'SSO-verified welcome grant (100,000 free tokens)',
        createdAt: now,
      });
    } catch (err) {
      await deleteUserById(targetProfile.id).catch(() => {});
      throw err;
    }
  }

  return issueSessionForUser(targetProfile, 1);
}

export async function requestPasswordReset(
  emailRaw: string,
  appOrigin: string
): Promise<{ message: string } | { error: string; status: number }> {
  if (!isEmailConfigured()) {
    return {
      error:
        'Password reset email delivery is not configured yet. Please contact support@silacia.co.za.',
      status: 503,
    };
  }
  const email = emailRaw.trim().toLowerCase();
  const genericResponse = {
    message:
      'If an account matches that address, a password reset email has been sent.',
  };
  if (!EMAIL_REGEX.test(email) || !isDeliverableEmail(email)) {
    return genericResponse;
  }
  const stored = await getUserByEmail(email);
  if (!stored) {
    return genericResponse;
  }
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(rawToken);
  await saveAuthChallenge({
    id: tokenHash,
    kind: 'reset',
    userIdOrEmail: email,
    secretCode: tokenHash,
    expiresAt: Date.now() + 1000 * 60 * 15,
    attempts: 0,
  });
  const sent = await sendPasswordResetEmail({
    to: email,
    fullName: stored.profile.fullName,
    resetToken: rawToken,
    appOrigin,
  });
  if (!sent.ok) {
    await deleteAuthChallenge(tokenHash);
    return { error: sent.error, status: 502 };
  }
  return genericResponse;
}

export async function completePasswordReset(input: {
  token: string;
  newPassword: string;
}): Promise<{ ok: true } | { error: string; status: number }> {
  const rawToken = input.token.trim();
  if (rawToken.length < 16 || rawToken.length > 256) {
    return { error: 'Reset token is invalid or expired.', status: 400 };
  }
  if (
    input.newPassword.length < 8 ||
    input.newPassword.length > MAX_PASSWORD_LENGTH
  ) {
    return {
      error: 'New password must be between 8 and 256 characters.',
      status: 400,
    };
  }
  const tokenHash = sha256Hex(rawToken);
  const challenge = await getAuthChallenge(tokenHash, 'reset');
  if (
    !challenge ||
    Date.now() > challenge.expiresAt ||
    !timingSafeStringEqual(challenge.secretCode, tokenHash)
  ) {
    if (challenge) await deleteAuthChallenge(challenge.id);
    return { error: 'Reset token is invalid or expired.', status: 400 };
  }
  const stored = await getUserByEmail(challenge.userIdOrEmail);
  if (!stored) {
    await deleteAuthChallenge(challenge.id);
    return { error: 'Account not found.', status: 404 };
  }
  const { salt, hash } = hashPassword(input.newPassword);
  stored.passwordSalt = salt;
  stored.passwordHash = hash;
  stored.tokenVersion = (stored.tokenVersion || 1) + 1;
  await updateUserRecord(stored);
  await deleteAuthChallenge(challenge.id);
  return { ok: true };
}

export async function updateUserProfile(
  userId: string,
  updates: {
    role?: ResearchRoleOption;
    interests?: ResearchInterestOption[];
    mfaEnabled?: boolean;
    onboardingCompleted?: boolean;
    organisation?: string;
    country?: string;
  }
): Promise<UserProfile | { error: string; status: number } | null> {
  const stored = await getUserById(userId);
  if (!stored) return null;

  if (updates.role && VALID_ROLES.includes(updates.role)) {
    if (
      updates.role === 'Institutional administrator' &&
      stored.profile.accessTier !== 'administrator'
    ) {
      stored.profile.role = 'Research professional';
    } else {
      stored.profile.role = updates.role;
    }
  }
  if (Array.isArray(updates.interests)) {
    stored.profile.interests = updates.interests.filter((i) =>
      VALID_INTERESTS.includes(i)
    );
  }
  if (typeof updates.mfaEnabled === 'boolean') {
    const policy = await getAdminPolicy();
    if (stored.profile.accessTier === 'administrator' && !updates.mfaEnabled) {
      return {
        error: 'Multi-factor verification is mandatory for administrator accounts.',
        status: 400,
      };
    }
    if (
      stored.profile.accessTier === 'institutional' &&
      policy.requireInstitutionalMfa &&
      !updates.mfaEnabled
    ) {
      stored.profile.mfaEnabled = true;
    } else {
      if (updates.mfaEnabled) {
        if (!isEmailConfigured()) {
          return {
            error:
              'Multi-factor verification requires email delivery to be configured first.',
            status: 400,
          };
        }
        if (!isDeliverableEmail(stored.profile.email)) {
          return {
            error:
              'Multi-factor verification requires a deliverable email address on your account.',
            status: 400,
          };
        }
      }
      stored.profile.mfaEnabled = updates.mfaEnabled;
    }
  }
  if (typeof updates.onboardingCompleted === 'boolean') {
    stored.profile.onboardingCompleted = updates.onboardingCompleted;
  }
  if (
    typeof updates.organisation === 'string' &&
    updates.organisation.trim() &&
    stored.profile.accessTier !== 'institutional'
  ) {
    stored.profile.organisation = updates.organisation.trim();
  }
  if (typeof updates.country === 'string' && updates.country.trim()) {
    stored.profile.country = updates.country.trim();
  }

  await updateUserRecord(stored);
  return stored.profile;
}

export async function revokeToken(jti?: string): Promise<void> {
  if (jti) await revokeTokenInDb(jti);
}

export async function deleteOwnAccount(input: {
  userId: string;
  password?: string;
}): Promise<{ ok: true } | { error: string; status: number }> {
  const stored = await getUserById(input.userId);
  if (!stored) {
    return { error: 'Account not found.', status: 404 };
  }
  if (stored.profile.accessTier === 'administrator') {
    return {
      error:
        'Administrator governance accounts cannot be self-deleted. Reassign administrator access first.',
      status: 403,
    };
  }
  if (
    stored.profile.ssoProvider === 'credentials' &&
    stored.passwordSalt &&
    stored.passwordHash
  ) {
    const provided = typeof input.password === 'string' ? input.password : '';
    if (
      !provided ||
      provided.length > MAX_PASSWORD_LENGTH ||
      !verifyPassword(provided, stored.passwordSalt, stored.passwordHash)
    ) {
      return { error: 'Current password is incorrect.', status: 401 };
    }
  }
  const deleted = await deleteUserById(stored.profile.id);
  if (!deleted) {
    return { error: 'Account not found.', status: 404 };
  }
  return { ok: true };
}

export async function getAdminOverview() {
  const [users, policy, institutionDirectories] = await Promise.all([
    listAllUserProfiles(),
    getAdminPolicy(),
    listInstitutionDirectories(),
  ]);
  return {
    users,
    policy: {
      requireInstitutionalMfa: policy.requireInstitutionalMfa,
      allowSelfRegistration: policy.allowSelfRegistration,
      enforceOrcidForPublish: policy.enforceOrcidForPublish,
      defaultDataResidency: DEFAULT_DATA_RESIDENCY,
    },
    institutionDirectories,
    stats: {
      totalUsers: users.length,
      institutionalUsers: users.filter(
        (u) => u.accessTier === 'institutional'
      ).length,
      administrators: users.filter((u) => u.accessTier === 'administrator')
        .length,
      mfaEnforcedUsers: users.filter(
        (u) => u.mfaEnabled || u.accessTier === 'administrator'
      ).length,
      orcidLinkedUsers: users.filter((u) => Boolean(u.orcidId)).length,
    },
  };
}

export async function adminUpdateUserAccess(
  targetUserId: string,
  updates: {
    accessTier?: AuthAccessTier;
    role?: ResearchRoleOption;
    mfaEnabled?: boolean;
  }
): Promise<UserProfile | null> {
  const stored = await getUserById(targetUserId);
  if (!stored) return null;
  if (
    updates.accessTier &&
    ['individual', 'institutional', 'administrator'].includes(updates.accessTier)
  ) {
    stored.profile.accessTier = updates.accessTier;
  }
  if (updates.role && VALID_ROLES.includes(updates.role)) {
    stored.profile.role = updates.role;
  }
  if (typeof updates.mfaEnabled === 'boolean') {
    stored.profile.mfaEnabled = updates.mfaEnabled;
  }
  if (stored.profile.accessTier === 'administrator') {
    stored.profile.mfaEnabled = true;
  }
  await updateUserRecord(stored);
  return stored.profile;
}

export async function adminUpdatePolicy(updates: {
  requireInstitutionalMfa?: unknown;
  allowSelfRegistration?: unknown;
  enforceOrcidForPublish?: unknown;
}) {
  const sanitized: Partial<AdminPolicySettings> = {};
  if (typeof updates.requireInstitutionalMfa === 'boolean') {
    sanitized.requireInstitutionalMfa = updates.requireInstitutionalMfa;
  }
  if (typeof updates.allowSelfRegistration === 'boolean') {
    sanitized.allowSelfRegistration = updates.allowSelfRegistration;
  }
  if (typeof updates.enforceOrcidForPublish === 'boolean') {
    sanitized.enforceOrcidForPublish = updates.enforceOrcidForPublish;
  }
  sanitized.defaultDataResidency = DEFAULT_DATA_RESIDENCY;
  const saved = await saveAdminPolicy(sanitized);
  return {
    requireInstitutionalMfa: saved.requireInstitutionalMfa,
    allowSelfRegistration: saved.allowSelfRegistration,
    enforceOrcidForPublish: saved.enforceOrcidForPublish,
    defaultDataResidency: DEFAULT_DATA_RESIDENCY,
  };
}

export async function adminAddDirectory(input: {
  domain?: string;
  name?: string;
  country?: string;
  protocol?: string;
}): Promise<
  | { institutionDirectories: InstitutionSsoDirectory[] }
  | { error: string; status: number }
> {
  const domain = (input.domain || '').trim().toLowerCase().replace(/^@/, '');
  const name = (input.name || '').trim();
  const country = (input.country || '').trim();
  const protocol = input.protocol === 'OIDC' ? 'OIDC' : 'SAML 2.0';

  if (!domain || !domain.includes('.') || /\s/.test(domain)) {
    return { error: 'Enter a valid institutional domain (e.g., mak.ac.ug).', status: 400 };
  }
  if (name.length < 2) {
    return { error: 'Institution name is required.', status: 400 };
  }
  if (country.length < 2) {
    return { error: 'Country is required.', status: 400 };
  }

  const institutionDirectories = await upsertInstitutionDirectory({
    domain,
    name,
    country,
    protocol,
  });
  return { institutionDirectories };
}

export async function adminRemoveDirectory(domainRaw: string): Promise<
  | { institutionDirectories: InstitutionSsoDirectory[] }
  | { error: string; status: number }
> {
  const domain = (domainRaw || '').trim().toLowerCase();
  if (!domain) {
    return { error: 'Directory domain is required.', status: 400 };
  }
  const result = await deleteInstitutionDirectory(domain);
  if (!result.deleted) {
    return { error: 'Institution directory not found.', status: 404 };
  }
  return { institutionDirectories: result.directories };
}
