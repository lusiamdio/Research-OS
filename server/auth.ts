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
  db,
  deleteAuthChallenge,
  deleteInstitutionDirectory,
  getAdminPolicy,
  getAuthChallenge,
  getUserByEmail,
  getUserById,
  getUserByVerifiedOrcid,
  incrementAuthChallengeAttempts,
  insertTokenTransactionRow,
  insertUser,
  isTokenRevokedInDb,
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
  sendMfaCodeEmail,
  sendPasswordResetEmail,
} from './email.ts';
import { isOrcidOauthConfigured } from './oauth.ts';
import { WELCOME_FREE_TOKENS } from './tokens.ts';

const CONFIGURED_SESSION_SECRET = (process.env.SESSION_SECRET || '').trim();
const SESSION_SIGNING_KEY =
  CONFIGURED_SESSION_SECRET.length >= 16
    ? CONFIGURED_SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

export function isSessionSecretConfigured(): boolean {
  return CONFIGURED_SESSION_SECRET.length >= 16;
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
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return req.secure || forwardedProto === 'https';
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

export function hasTrustedCsrfOrigin(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'SILACIA-App') {
    return true;
  }
  const host = (
    (req.headers['x-forwarded-host'] as string | undefined) ||
    req.headers.host ||
    ''
  )
    .split(',')[0]
    .trim()
    .toLowerCase();
  const originHeader = req.headers.origin || req.headers.referer;
  if (!originHeader || !host) return false;
  try {
    const parsed = new URL(originHeader);
    return parsed.host.toLowerCase() === host;
  } catch {
    return false;
  }
}

export function resolveSessionFromCookieOrHeader(req: Request): {
  token: string;
  user: UserProfile;
  jti: string;
} | null {
  const authHeader = req.headers.authorization || '';
  let token = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  if (!token) {
    const cookies = parseCookies(req.headers.cookie);
    token = cookies[SESSION_COOKIE_NAME] || '';
  }
  if (!token) return null;
  const payload = verifySessionToken(token);
  if (!payload) return null;
  const stored = getUserById(payload.sub);
  if (!stored) return null;
  return { token, user: stored.profile, jti: payload.jti };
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
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function signToken(payload: {
  sub: string;
  tier: AuthAccessTier;
  jti: string;
  exp: number;
}): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): {
  sub: string;
  tier: AuthAccessTier;
  jti: string;
  exp: number;
} | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as {
      sub: string;
      tier: AuthAccessTier;
      jti: string;
      exp: number;
    };
    if (!parsed.sub || !parsed.jti || !parsed.exp) return null;
    if (Date.now() > parsed.exp) return null;
    if (isTokenRevokedInDb(parsed.jti)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function issueSessionForUser(profile: UserProfile): {
  token: string;
  user: UserProfile;
} {
  const jti = crypto.randomBytes(16).toString('hex');
  const token = signToken({
    sub: profile.id,
    tier: profile.accessTier,
    jti,
    exp: Date.now() + TOKEN_TTL_MS,
  });
  return { token, user: profile };
}

export interface AuthenticatedRequest extends Request {
  authUser?: UserProfile;
  authTokenJti?: string;
}

export function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session token.' });
    return;
  }
  const stored = getUserById(payload.sub);
  if (!stored) {
    res.status(401).json({ error: 'Account session no longer exists.' });
    return;
  }
  req.authUser = stored.profile;
  req.authTokenJti = payload.jti;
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

export function isEnvAdminConfigured(): boolean {
  const code = (process.env.ADMIN_PASSCODE || '').trim();
  return code.length >= 6;
}

export function getPublicPolicySummary() {
  const policy = getAdminPolicy();
  return {
    requireInstitutionalMfa: policy.requireInstitutionalMfa,
    allowSelfRegistration: policy.allowSelfRegistration,
    enforceOrcidForPublish: policy.enforceOrcidForPublish,
    defaultDataResidency: policy.defaultDataResidency,
  };
}

export function getAuthGatewayStatus() {
  const policy = getAdminPolicy();
  return {
    adminConfigured: isEnvAdminConfigured(),
    adminClaimed: policy.adminClaimed,
    allowSelfRegistration: policy.allowSelfRegistration,
    requireInstitutionalMfa: policy.requireInstitutionalMfa,
    enforceOrcidForPublish: policy.enforceOrcidForPublish,
    emailConfigured: isEmailConfigured(),
    orcidOauthConfigured: isOrcidOauthConfigured(),
    institutionalSsoConfigured: false,
    institutionDirectories: listInstitutionDirectories(),
  };
}

export function claimInitialAdminAccount(input: {
  fullName: string;
  email: string;
  password: string;
  organisation: string;
  country?: string;
}): { token: string; user: UserProfile } | { error: string; status: number } {
  const email = input.email.trim().toLowerCase();
  if (!EMAIL_REGEX.test(email) || input.fullName.trim().length < 2) {
    return { error: 'Valid full name and work email are required.', status: 400 };
  }
  if (input.password.length < 8 || input.password.length > MAX_PASSWORD_LENGTH) {
    return {
      error: 'Administrator password must be between 8 and 256 characters.',
      status: 400,
    };
  }

  db.exec('BEGIN IMMEDIATE');
  let committed = false;
  try {
    const policy = getAdminPolicy();
    if (isEnvAdminConfigured() || policy.adminClaimed) {
      db.exec('ROLLBACK');
      return {
        error: 'Administrator access has already been configured.',
        status: 409,
      };
    }
    if (getUserByEmail(email)) {
      db.exec('ROLLBACK');
      return { error: 'An account with this email already exists.', status: 409 };
    }

    const { salt, hash } = hashPassword(input.password);
    const now = new Date().toISOString();
    const profile: UserProfile = {
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      fullName: input.fullName.trim(),
      email,
      country: (input.country || 'South Africa').trim(),
      organisation: input.organisation.trim() || 'Institutional Governance',
      role: 'Institutional administrator',
      accessTier: 'administrator',
      interests: ['Artificial Intelligence', 'Public Policy', 'Governance'],
      mfaEnabled: false,
      onboardingCompleted: true,
      ssoProvider: 'credentials',
      tokenBalance: 0,
      welcomeBonusGranted: false,
      createdAt: now,
      lastLoginAt: now,
    };

    insertUser({
      profile,
      passwordSalt: salt,
      passwordHash: hash,
    });
    saveAdminPolicy({
      adminClaimed: true,
      claimedAdminEmail: email,
    });

    db.exec('COMMIT');
    committed = true;
    return issueSessionForUser(profile);
  } catch (err) {
    if (!committed) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
    }
    throw err;
  }
}

export function registerResearcherAccount(input: {
  fullName: string;
  email: string;
  password: string;
  country: string;
  organisation: string;
  role: ResearchRoleOption;
  orcidId?: string;
  orcidVerifiedName?: string;
  accessTier?: AuthAccessTier;
}): { token: string; user: UserProfile } | { error: string; status: number } {
  const policy = getAdminPolicy();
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

  const cleanedOrcid = input.orcidId?.trim().toUpperCase() || '';
  if (cleanedOrcid && !ORCID_REGEX.test(cleanedOrcid)) {
    return {
      error: 'ORCID iD must match the 16-digit format (e.g., 0000-0002-1825-0097).',
      status: 400,
    };
  }

  const safeRole: ResearchRoleOption = VALID_ROLES.includes(input.role)
    ? input.role === 'Institutional administrator'
      ? 'Research professional'
      : input.role
    : 'Academic researcher';

  // Institutional tier is granted strictly from accredited directory domains or by an administrator.
  const domain = email.split('@')[1] || '';
  const directories = listInstitutionDirectories();
  const matchedDirectory = directories.find(
    (d) => d.domain.toLowerCase() === domain
  );
  const safeTier: AuthAccessTier = matchedDirectory
    ? 'institutional'
    : 'individual';

  const { salt, hash } = hashPassword(input.password);
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  let committed = false;
  try {
    if (getUserByEmail(email)) {
      db.exec('ROLLBACK');
      return {
        error: 'An account with this email already exists. Please sign in.',
        status: 409,
      };
    }

    const profile: UserProfile = {
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      fullName: input.fullName.trim(),
      email,
      country: input.country.trim() || matchedDirectory?.country || 'South Africa',
      organisation:
        input.organisation.trim() ||
        matchedDirectory?.name ||
        'Independent Research',
      role: safeRole,
      accessTier: safeTier,
      interests: [],
      orcidId: cleanedOrcid || undefined,
      orcidVerifiedName: cleanedOrcid
        ? input.orcidVerifiedName?.trim() || undefined
        : undefined,
      mfaEnabled: false,
      onboardingCompleted: false,
      ssoProvider: 'credentials',
      tokenBalance: WELCOME_FREE_TOKENS,
      welcomeBonusGranted: true,
      createdAt: now,
      lastLoginAt: now,
    };

    insertUser({
      profile,
      passwordSalt: salt,
      passwordHash: hash,
    });
    insertTokenTransactionRow({
      id: `tok_welcome_${profile.id}`,
      userId: profile.id,
      kind: 'welcome_grant',
      tokensDelta: WELCOME_FREE_TOKENS,
      balanceAfter: WELCOME_FREE_TOKENS,
      amountUsdCents: null,
      referenceId: 'WELCOME-100K',
      description: 'First-time sign-up welcome grant (100,000 free tokens)',
      createdAt: now,
    });

    db.exec('COMMIT');
    committed = true;
    return issueSessionForUser(profile);
  } catch (err) {
    if (!committed) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
    }
    throw err;
  }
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

  const policy = getAdminPolicy();

  // Handle env-configured ADMIN_PASSCODE login when requested in Administrator mode
  if (input.accessTier === 'administrator' && isEnvAdminConfigured()) {
    const expectedPasscode = (process.env.ADMIN_PASSCODE || '').trim();
    const providedBuf = Buffer.from(input.password);
    const expectedBuf = Buffer.from(expectedPasscode);
    if (
      providedBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      const existing = getUserByEmail(email);
      if (
        policy.claimedAdminEmail &&
        policy.claimedAdminEmail !== email &&
        existing?.profile.accessTier !== 'administrator'
      ) {
        return {
          error: 'This account does not hold administrator privileges.',
          status: 403,
        };
      }
      let profile: UserProfile;
      if (existing) {
        existing.profile.accessTier = 'administrator';
        existing.profile.role = 'Institutional administrator';
        existing.profile.lastLoginAt = new Date().toISOString();
        updateUserRecord(existing);
        profile = existing.profile;
      } else {
        const { salt, hash } = hashPassword(input.password);
        const now = new Date().toISOString();
        profile = {
          id: `usr_${crypto.randomBytes(8).toString('hex')}`,
          fullName: 'Institutional Administrator',
          email,
          country: 'Global',
          organisation: 'SILACIA Governance',
          role: 'Institutional administrator',
          accessTier: 'administrator',
          interests: ['Artificial Intelligence', 'Public Policy', 'Governance'],
          mfaEnabled: false,
          onboardingCompleted: true,
          ssoProvider: 'credentials',
          tokenBalance: 0,
          welcomeBonusGranted: false,
          createdAt: now,
          lastLoginAt: now,
        };
        insertUser({
          profile,
          passwordSalt: salt,
          passwordHash: hash,
        });
      }
      if (!policy.claimedAdminEmail) {
        saveAdminPolicy({
          adminClaimed: true,
          claimedAdminEmail: email,
        });
      }
      return { ...issueSessionForUser(profile), mfaRequired: false };
    }
  }

  const stored = getUserByEmail(email);
  if (
    !stored ||
    !verifyPassword(input.password, stored.passwordSalt, stored.passwordHash)
  ) {
    return { error: 'Invalid email or password.', status: 401 };
  }

  if (
    input.accessTier === 'administrator' &&
    stored.profile.accessTier !== 'administrator' &&
    policy.claimedAdminEmail !== email
  ) {
    return {
      error: 'This account does not hold administrator privileges.',
      status: 403,
    };
  }

  const directories = listInstitutionDirectories();
  const emailDomain = email.split('@')[1] || '';
  const matchedDirectory = directories.find(
    (d) => d.domain.toLowerCase() === emailDomain
  );

  if (matchedDirectory && stored.profile.accessTier === 'individual') {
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
  updateUserRecord(stored);

  const requiresMfa =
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
    saveAuthChallenge({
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
      deleteAuthChallenge(challengeId);
      return { error: sent.error, status: 502 };
    }
    return {
      mfaRequired: true,
      challengeId,
      email: stored.profile.email,
    };
  }

  return { ...issueSessionForUser(stored.profile), mfaRequired: false };
}

export function verifyMfaChallenge(input: {
  challengeId: string;
  code: string;
}): { token: string; user: UserProfile } | { error: string; status: number } {
  const challengeId = input.challengeId.trim();
  const code = input.code.trim();
  if (!challengeId || !/^\d{6}$/.test(code)) {
    return { error: 'Enter a valid 6-digit verification code.', status: 400 };
  }
  const challenge = getAuthChallenge(challengeId, 'mfa');
  if (!challenge || Date.now() > challenge.expiresAt) {
    if (challenge) deleteAuthChallenge(challenge.id);
    return {
      error: 'Verification challenge expired. Please sign in again.',
      status: 401,
    };
  }
  if ((challenge.attempts ?? 0) >= MAX_MFA_ATTEMPTS) {
    deleteAuthChallenge(challenge.id);
    return {
      error: 'Too many failed verification attempts. Please sign in again.',
      status: 401,
    };
  }
  if (!timingSafeStringEqual(sha256Hex(code), challenge.secretCode)) {
    const attempts = incrementAuthChallengeAttempts(challenge.id);
    if (attempts >= MAX_MFA_ATTEMPTS) {
      deleteAuthChallenge(challenge.id);
      return {
        error: 'Too many failed verification attempts. Please sign in again.',
        status: 401,
      };
    }
    return { error: 'Invalid 6-digit verification code.', status: 401 };
  }
  deleteAuthChallenge(challenge.id);
  const stored = getUserById(challenge.userIdOrEmail);
  if (!stored) {
    return { error: 'Account not found.', status: 404 };
  }
  return issueSessionForUser(stored.profile);
}

// Called strictly after server-side ORCID OAuth 2.0 code exchange succeeds.
export function completeVerifiedOrcidLogin(input: {
  orcidId: string;
  verifiedName: string;
}): { token: string; user: UserProfile } | { error: string; status: number } {
  const cleanedOrcid = input.orcidId.trim().toUpperCase();
  if (!ORCID_REGEX.test(cleanedOrcid)) {
    return { error: 'Invalid ORCID identifier.', status: 400 };
  }
  const syntheticEmail = `${cleanedOrcid.toLowerCase()}@orcid.silacia.co.za.local`;
  const legacyEmail = `${cleanedOrcid.toLowerCase()}@orcid.research-os.local`;

  db.exec('BEGIN IMMEDIATE');
  let committed = false;
  try {
    const byOrcid = getUserByVerifiedOrcid(cleanedOrcid);
    const byNewEmail = getUserByEmail(syntheticEmail);
    const byLegacyEmail = getUserByEmail(legacyEmail);
    const existing =
      byOrcid ||
      (byNewEmail?.profile.ssoProvider === 'orcid' ? byNewEmail : null) ||
      (byLegacyEmail?.profile.ssoProvider === 'orcid' ? byLegacyEmail : null);

    let targetProfile: UserProfile;
    const now = new Date().toISOString();

    if (existing) {
      existing.profile.lastLoginAt = now;
      existing.profile.orcidId = cleanedOrcid;
      if (input.verifiedName.trim()) {
        existing.profile.orcidVerifiedName = input.verifiedName.trim();
      }
      updateUserRecord(existing);
      targetProfile = existing.profile;
    } else {
      const policy = getAdminPolicy();
      if (!policy.allowSelfRegistration) {
        db.exec('ROLLBACK');
        return {
          error:
            'New ORCID self-registration is currently restricted by your administrator.',
          status: 403,
        };
      }
      const { salt, hash } = hashPassword(crypto.randomBytes(32).toString('hex'));
      targetProfile = {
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
      insertUser({
        profile: targetProfile,
        passwordSalt: salt,
        passwordHash: hash,
      });
      insertTokenTransactionRow({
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
    }

    db.exec('COMMIT');
    committed = true;
    return issueSessionForUser(targetProfile);
  } catch (err) {
    if (!committed) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
    }
    throw err;
  }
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
  const stored = getUserByEmail(email);
  if (!stored) {
    return genericResponse;
  }
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(rawToken);
  saveAuthChallenge({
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
    deleteAuthChallenge(tokenHash);
    return { error: sent.error, status: 502 };
  }
  return genericResponse;
}

export function completePasswordReset(input: {
  token: string;
  newPassword: string;
}): { ok: true } | { error: string; status: number } {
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
  const challenge = getAuthChallenge(tokenHash, 'reset');
  if (
    !challenge ||
    Date.now() > challenge.expiresAt ||
    !timingSafeStringEqual(challenge.secretCode, tokenHash)
  ) {
    if (challenge) deleteAuthChallenge(challenge.id);
    return { error: 'Reset token is invalid or expired.', status: 400 };
  }
  const stored = getUserByEmail(challenge.userIdOrEmail);
  if (!stored) {
    deleteAuthChallenge(challenge.id);
    return { error: 'Account not found.', status: 404 };
  }
  const { salt, hash } = hashPassword(input.newPassword);
  stored.passwordSalt = salt;
  stored.passwordHash = hash;
  updateUserRecord(stored);
  deleteAuthChallenge(challenge.id);
  return { ok: true };
}

export function updateUserProfile(
  userId: string,
  updates: {
    role?: ResearchRoleOption;
    interests?: ResearchInterestOption[];
    orcidId?: string;
    orcidVerifiedName?: string;
    mfaEnabled?: boolean;
    onboardingCompleted?: boolean;
    organisation?: string;
    country?: string;
  }
): UserProfile | { error: string; status: number } | null {
  const stored = getUserById(userId);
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
  if (typeof updates.orcidId === 'string') {
    const cleanedOrcid = updates.orcidId.trim().toUpperCase();
    if (cleanedOrcid && !/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(cleanedOrcid)) {
      return stored.profile;
    }
    stored.profile.orcidId = cleanedOrcid || undefined;
    if (!cleanedOrcid) {
      stored.profile.orcidVerifiedName = undefined;
    }
  }
  if (typeof updates.orcidVerifiedName === 'string') {
    stored.profile.orcidVerifiedName =
      updates.orcidVerifiedName.trim() || undefined;
  }
  if (typeof updates.mfaEnabled === 'boolean') {
    const policy = getAdminPolicy();
    if (
      stored.profile.accessTier === 'institutional' &&
      policy.requireInstitutionalMfa &&
      !updates.mfaEnabled
    ) {
      // Institutional MFA cannot be disabled by the member while enforced
      stored.profile.mfaEnabled = true;
    } else if (stored.profile.accessTier !== 'institutional') {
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

  updateUserRecord(stored);
  return stored.profile;
}

export function revokeToken(jti?: string): void {
  if (jti) revokeTokenInDb(jti);
}

export function getAdminOverview() {
  const users = listAllUserProfiles();
  const policy = getAdminPolicy();
  return {
    users,
    policy: {
      requireInstitutionalMfa: policy.requireInstitutionalMfa,
      allowSelfRegistration: policy.allowSelfRegistration,
      enforceOrcidForPublish: policy.enforceOrcidForPublish,
      defaultDataResidency: policy.defaultDataResidency,
    },
    institutionDirectories: listInstitutionDirectories(),
    stats: {
      totalUsers: users.length,
      institutionalUsers: users.filter(
        (u) => u.accessTier === 'institutional'
      ).length,
      administrators: users.filter((u) => u.accessTier === 'administrator')
        .length,
      mfaEnforcedUsers: users.filter((u) => u.mfaEnabled).length,
      orcidLinkedUsers: users.filter((u) => Boolean(u.orcidId)).length,
    },
  };
}

export function adminUpdateUserAccess(
  targetUserId: string,
  updates: {
    accessTier?: AuthAccessTier;
    role?: ResearchRoleOption;
    mfaEnabled?: boolean;
  }
): UserProfile | null {
  const stored = getUserById(targetUserId);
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
  updateUserRecord(stored);
  return stored.profile;
}

export function adminUpdatePolicy(updates: {
  requireInstitutionalMfa?: unknown;
  allowSelfRegistration?: unknown;
  enforceOrcidForPublish?: unknown;
  defaultDataResidency?: unknown;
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
  if (typeof updates.defaultDataResidency === 'string') {
    sanitized.defaultDataResidency = updates.defaultDataResidency;
  }
  const saved = saveAdminPolicy(sanitized);
  return {
    requireInstitutionalMfa: saved.requireInstitutionalMfa,
    allowSelfRegistration: saved.allowSelfRegistration,
    enforceOrcidForPublish: saved.enforceOrcidForPublish,
    defaultDataResidency: saved.defaultDataResidency,
  };
}

export function adminAddDirectory(input: {
  domain?: string;
  name?: string;
  country?: string;
  protocol?: string;
}):
  | { institutionDirectories: InstitutionSsoDirectory[] }
  | { error: string; status: number } {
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

  const institutionDirectories = upsertInstitutionDirectory({
    domain,
    name,
    country,
    protocol,
  });
  return { institutionDirectories };
}

export function adminRemoveDirectory(domainRaw: string):
  | { institutionDirectories: InstitutionSsoDirectory[] }
  | { error: string; status: number } {
  const domain = (domainRaw || '').trim().toLowerCase();
  if (!domain) {
    return { error: 'Directory domain is required.', status: 400 };
  }
  const result = deleteInstitutionDirectory(domain);
  if (!result.deleted) {
    return { error: 'Institution directory not found.', status: 404 };
  }
  return { institutionDirectories: result.directories };
}
