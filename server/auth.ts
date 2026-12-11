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
  deleteAuthChallenge,
  deleteInstitutionDirectory,
  getAdminPolicy,
  getAuthChallenge,
  getUserByEmail,
  getUserById,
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
import { WELCOME_FREE_TOKENS } from './tokens.ts';

const SESSION_SIGNING_KEY =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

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
  rememberMe = true
): void {
  const https = isHttpsRequest(req);
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    path: '/',
    sameSite: https ? 'none' : 'lax',
    secure: https,
    ...(https ? { partitioned: true } : {}),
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
    ...(https ? { partitioned: true } : {}),
  });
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
  const policy = getAdminPolicy();
  if (isEnvAdminConfigured() || policy.adminClaimed) {
    return {
      error: 'Administrator access has already been configured.',
      status: 409,
    };
  }
  const email = input.email.trim().toLowerCase();
  if (!email.includes('@') || input.fullName.trim().length < 2) {
    return { error: 'Valid full name and work email are required.', status: 400 };
  }
  if (input.password.length < 8) {
    return {
      error: 'Administrator password must be at least 8 characters.',
      status: 400,
    };
  }
  if (getUserByEmail(email)) {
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

  return issueSessionForUser(profile);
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
  if (!email.includes('@') || !email.includes('.')) {
    return { error: 'Enter a valid work or academic email address.', status: 400 };
  }
  if (input.fullName.trim().length < 2) {
    return { error: 'Full name is required.', status: 400 };
  }
  if (input.password.length < 8) {
    return {
      error: 'Password must be at least 8 characters long.',
      status: 400,
    };
  }
  if (getUserByEmail(email)) {
    return {
      error: 'An account with this email already exists. Please sign in.',
      status: 409,
    };
  }

  const safeRole: ResearchRoleOption = VALID_ROLES.includes(input.role)
    ? input.role === 'Institutional administrator'
      ? 'Research professional'
      : input.role
    : 'Academic researcher';

  const domain = email.split('@')[1] || '';
  const directories = listInstitutionDirectories();
  const isInstitutionalDomain =
    directories.some((d) => d.domain.toLowerCase() === domain) ||
    input.accessTier === 'institutional';

  const safeTier: AuthAccessTier = isInstitutionalDomain
    ? 'institutional'
    : 'individual';

  const { salt, hash } = hashPassword(input.password);
  const now = new Date().toISOString();

  const profile: UserProfile = {
    id: `usr_${crypto.randomBytes(8).toString('hex')}`,
    fullName: input.fullName.trim(),
    email,
    country: input.country.trim() || 'Kenya',
    organisation: input.organisation.trim() || 'Independent Research',
    role: safeRole,
    accessTier: safeTier,
    interests: [],
    orcidId: input.orcidId?.trim() || undefined,
    orcidVerifiedName: input.orcidVerifiedName?.trim() || undefined,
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

  return issueSessionForUser(profile);
}

export function loginWithCredentials(input: {
  email: string;
  password: string;
  accessTier: AuthAccessTier;
  organisationDomain?: string;
}):
  | { token: string; user: UserProfile; mfaRequired?: false }
  | { mfaRequired: true; challengeId: string; previewCode: string; email: string }
  | { error: string; status: number } {
  const email = input.email.trim().toLowerCase();
  if (!email || !input.password) {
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
    if (
      input.organisationDomain &&
      email.endsWith(`@${input.organisationDomain.toLowerCase()}`)
    ) {
      const selectedDir = directories.find(
        (d) => d.domain.toLowerCase() === input.organisationDomain!.toLowerCase()
      );
      stored.profile.accessTier = 'institutional';
      if (selectedDir && stored.profile.organisation === 'Independent Research') {
        stored.profile.organisation = selectedDir.name;
      }
    } else {
      return {
        error:
          'Institutional access requires an accredited organisational email or an Institutional account.',
        status: 403,
      };
    }
  }

  stored.profile.lastLoginAt = new Date().toISOString();
  updateUserRecord(stored);

  const requiresMfa =
    stored.profile.mfaEnabled ||
    (stored.profile.accessTier === 'institutional' &&
      policy.requireInstitutionalMfa);

  if (requiresMfa) {
    const challengeId = `mfa_${crypto.randomBytes(12).toString('hex')}`;
    const code = String(crypto.randomInt(100000, 999999));
    saveAuthChallenge({
      id: challengeId,
      kind: 'mfa',
      userIdOrEmail: stored.profile.id,
      secretCode: code,
      expiresAt: Date.now() + 1000 * 60 * 5,
    });
    return {
      mfaRequired: true,
      challengeId,
      previewCode: code,
      email: stored.profile.email,
    };
  }

  return { ...issueSessionForUser(stored.profile), mfaRequired: false };
}

export function verifyMfaChallenge(input: {
  challengeId: string;
  code: string;
}): { token: string; user: UserProfile } | { error: string; status: number } {
  const challenge = getAuthChallenge(input.challengeId, 'mfa');
  if (!challenge || Date.now() > challenge.expiresAt) {
    return {
      error: 'Verification challenge expired. Please sign in again.',
      status: 401,
    };
  }
  const providedBuf = Buffer.from(input.code.trim());
  const expectedBuf = Buffer.from(challenge.secretCode);
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { error: 'Invalid 6-digit verification code.', status: 401 };
  }
  deleteAuthChallenge(challenge.id);
  const stored = getUserById(challenge.userIdOrEmail);
  if (!stored) {
    return { error: 'Account not found.', status: 404 };
  }
  return issueSessionForUser(stored.profile);
}

export function loginWithFederatedIdentity(input: {
  provider: 'institutional_sso' | 'orcid';
  email?: string;
  fullName?: string;
  organisation?: string;
  country?: string;
  orcidId?: string;
  orcidVerifiedName?: string;
  domain?: string;
}):
  | { token: string; user: UserProfile; mfaRequired?: false }
  | { mfaRequired: true; challengeId: string; previewCode: string; email: string }
  | { error: string; status: number } {
  const policy = getAdminPolicy();
  const directories = listInstitutionDirectories();
  const domainMatch = input.domain
    ? directories.find(
        (d) => d.domain.toLowerCase() === input.domain!.toLowerCase()
      )
    : undefined;

  if (input.provider === 'institutional_sso' && !domainMatch) {
    return {
      error: 'Selected institutional SSO directory is not authorised.',
      status: 403,
    };
  }

  const resolvedEmail = (
    input.email?.trim() ||
    (input.orcidId ? `${input.orcidId}@orcid.research-os.local` : '') ||
    (domainMatch ? `researcher@${domainMatch.domain}` : '')
  ).toLowerCase();

  if (!resolvedEmail || !resolvedEmail.includes('@')) {
    return {
      error: 'Provide an institutional email or verified ORCID iD to continue.',
      status: 400,
    };
  }

  const emailDomain = resolvedEmail.split('@')[1] || '';
  const emailDirMatch = directories.find(
    (d) => d.domain.toLowerCase() === emailDomain
  );

  if (
    input.provider === 'institutional_sso' &&
    input.email?.trim() &&
    emailDomain !== domainMatch!.domain.toLowerCase() &&
    !emailDirMatch
  ) {
    return {
      error: `Institutional email must belong to ${domainMatch!.domain} or an accredited directory domain.`,
      status: 400,
    };
  }

  const existing = getUserByEmail(resolvedEmail);
  let targetProfile: UserProfile;

  if (existing) {
    existing.profile.lastLoginAt = new Date().toISOString();
    if (input.orcidId) existing.profile.orcidId = input.orcidId;
    if (input.orcidVerifiedName) {
      existing.profile.orcidVerifiedName = input.orcidVerifiedName;
    }
    if (
      (input.provider === 'institutional_sso' || Boolean(emailDirMatch)) &&
      existing.profile.accessTier === 'individual'
    ) {
      existing.profile.accessTier = 'institutional';
      if (domainMatch || emailDirMatch) {
        existing.profile.organisation =
          (emailDirMatch || domainMatch)!.name;
      }
    }
    updateUserRecord(existing);
    targetProfile = existing.profile;
  } else {
    if (input.provider === 'orcid' && !policy.allowSelfRegistration) {
      return {
        error:
          'New ORCID self-registration is currently restricted by your administrator.',
        status: 403,
      };
    }

    const randomSecret = crypto.randomBytes(24).toString('hex');
    const { salt, hash } = hashPassword(randomSecret);
    const now = new Date().toISOString();
    const isInst =
      input.provider === 'institutional_sso' ||
      Boolean(domainMatch) ||
      Boolean(emailDirMatch);
    const orgDir = emailDirMatch || domainMatch;

    targetProfile = {
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      fullName:
        input.fullName?.trim() ||
        input.orcidVerifiedName?.trim() ||
        resolvedEmail.split('@')[0].replace(/[._]/g, ' '),
      email: resolvedEmail,
      country: input.country?.trim() || orgDir?.country || 'Kenya',
      organisation:
        input.organisation?.trim() ||
        orgDir?.name ||
        (input.provider === 'orcid'
          ? 'ORCID Scholarly Network'
          : 'Academic Partner Workspace'),
      role: 'Academic researcher',
      accessTier: isInst ? 'institutional' : 'individual',
      interests: [],
      orcidId: input.orcidId,
      orcidVerifiedName: input.orcidVerifiedName,
      mfaEnabled: false,
      onboardingCompleted: false,
      ssoProvider: input.provider,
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

  const requiresMfa =
    targetProfile.mfaEnabled ||
    (targetProfile.accessTier === 'institutional' &&
      policy.requireInstitutionalMfa);

  if (requiresMfa) {
    const challengeId = `mfa_${crypto.randomBytes(12).toString('hex')}`;
    const code = String(crypto.randomInt(100000, 999999));
    saveAuthChallenge({
      id: challengeId,
      kind: 'mfa',
      userIdOrEmail: targetProfile.id,
      secretCode: code,
      expiresAt: Date.now() + 1000 * 60 * 5,
    });
    return {
      mfaRequired: true,
      challengeId,
      previewCode: code,
      email: targetProfile.email,
    };
  }

  return { ...issueSessionForUser(targetProfile), mfaRequired: false };
}

export function requestPasswordReset(emailRaw: string): {
  message: string;
  previewResetToken?: string;
} {
  const email = emailRaw.trim().toLowerCase();
  const token = crypto.randomBytes(12).toString('hex');
  if (getUserByEmail(email)) {
    saveAuthChallenge({
      id: token,
      kind: 'reset',
      userIdOrEmail: email,
      secretCode: token,
      expiresAt: Date.now() + 1000 * 60 * 15,
    });
    return {
      message:
        'If an account matches that address, a recovery verification token has been issued.',
      previewResetToken: token,
    };
  }
  return {
    message:
      'If an account matches that address, a recovery verification token has been issued.',
  };
}

export function completePasswordReset(input: {
  token: string;
  newPassword: string;
}): { ok: true } | { error: string; status: number } {
  const challenge = getAuthChallenge(input.token.trim(), 'reset');
  if (!challenge || Date.now() > challenge.expiresAt) {
    return { error: 'Reset token is invalid or expired.', status: 400 };
  }
  if (input.newPassword.length < 8) {
    return { error: 'New password must be at least 8 characters.', status: 400 };
  }
  const stored = getUserByEmail(challenge.userIdOrEmail);
  if (!stored) {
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
): UserProfile | null {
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

export function adminUpdatePolicy(updates: Partial<AdminPolicySettings>) {
  const saved = saveAdminPolicy(updates);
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
