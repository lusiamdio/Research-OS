import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type {
  AuthAccessTier,
  InstitutionSsoDirectory,
  ResearchInterestOption,
  ResearchRoleOption,
  UserProfile,
} from '../src/types/research.ts';

interface StoredUser {
  profile: UserProfile;
  passwordSalt: string;
  passwordHash: string;
}

interface MfaChallenge {
  challengeId: string;
  userId: string;
  code: string;
  expiresAt: number;
}

interface ResetChallenge {
  token: string;
  email: string;
  expiresAt: number;
}

interface AdminPolicySettings {
  requireInstitutionalMfa: boolean;
  allowSelfRegistration: boolean;
  enforceOrcidForPublish: boolean;
  defaultDataResidency: string;
}

const SESSION_SIGNING_KEY =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const usersById = new Map<string, StoredUser>();
const usersByEmail = new Map<string, string>();
const revokedTokenIds = new Set<string>();
const mfaChallenges = new Map<string, MfaChallenge>();
const resetChallenges = new Map<string, ResetChallenge>();

let adminClaimed = false;
let claimedAdminEmail: string | null = null;

const adminPolicy: AdminPolicySettings = {
  requireInstitutionalMfa: true,
  allowSelfRegistration: true,
  enforceOrcidForPublish: false,
  defaultDataResidency: 'Africa & EU Sovereign Isolation',
};

export const INSTITUTION_SSO_DIRECTORY: InstitutionSsoDirectory[] = [
  {
    domain: 'uct.ac.za',
    name: 'University of Cape Town',
    country: 'South Africa',
    protocol: 'SAML 2.0',
  },
  {
    domain: 'uonbi.ac.ke',
    name: 'University of Nairobi',
    country: 'Kenya',
    protocol: 'OIDC',
  },
  {
    domain: 'ug.edu.gh',
    name: 'University of Ghana',
    country: 'Ghana',
    protocol: 'SAML 2.0',
  },
  {
    domain: 'cu.edu.eg',
    name: 'Cairo University',
    country: 'Egypt',
    protocol: 'OIDC',
  },
  {
    domain: 'uneca.org',
    name: 'UN Economic Commission for Africa',
    country: 'Ethiopia',
    protocol: 'SAML 2.0',
  },
  {
    domain: 'aau.org',
    name: 'Association of African Universities',
    country: 'Ghana',
    protocol: 'OIDC',
  },
];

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

function hashPassword(password: string, existingSalt?: string): {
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
    if (revokedTokenIds.has(parsed.jti)) return null;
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
  const stored = usersById.get(payload.sub);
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

export function getAuthGatewayStatus() {
  return {
    adminConfigured: isEnvAdminConfigured(),
    adminClaimed,
    allowSelfRegistration: adminPolicy.allowSelfRegistration,
    institutionDirectories: INSTITUTION_SSO_DIRECTORY,
  };
}

export function claimInitialAdminAccount(input: {
  fullName: string;
  email: string;
  password: string;
  organisation: string;
  country?: string;
}): { token: string; user: UserProfile } | { error: string; status: number } {
  if (isEnvAdminConfigured() || adminClaimed) {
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
  if (usersByEmail.has(email)) {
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
    createdAt: now,
    lastLoginAt: now,
  };

  usersById.set(profile.id, {
    profile,
    passwordSalt: salt,
    passwordHash: hash,
  });
  usersByEmail.set(email, profile.id);
  adminClaimed = true;
  claimedAdminEmail = email;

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
  if (!adminPolicy.allowSelfRegistration) {
    return {
      error: 'Self-registration is currently restricted by your institutional administrator.',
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
  if (usersByEmail.has(email)) {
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
  const isInstitutionalDomain =
    INSTITUTION_SSO_DIRECTORY.some((d) => d.domain === domain) ||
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
    createdAt: now,
    lastLoginAt: now,
  };

  usersById.set(profile.id, {
    profile,
    passwordSalt: salt,
    passwordHash: hash,
  });
  usersByEmail.set(email, profile.id);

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

  // Handle env-configured ADMIN_PASSCODE login when requested in Administrator mode
  if (input.accessTier === 'administrator' && isEnvAdminConfigured()) {
    const expectedPasscode = (process.env.ADMIN_PASSCODE || '').trim();
    const providedBuf = Buffer.from(input.password);
    const expectedBuf = Buffer.from(expectedPasscode);
    if (
      providedBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      const existingId = usersByEmail.get(email);
      let profile: UserProfile;
      if (existingId && usersById.has(existingId)) {
        const stored = usersById.get(existingId)!;
        stored.profile.accessTier = 'administrator';
        stored.profile.role = 'Institutional administrator';
        stored.profile.lastLoginAt = new Date().toISOString();
        profile = stored.profile;
      } else {
        const { salt, hash } = hashPassword(input.password);
        const now = new Date().toISOString();
        profile = {
          id: `usr_${crypto.randomBytes(8).toString('hex')}`,
          fullName: 'Institutional Administrator',
          email,
          country: 'Global',
          organisation: 'Research OS Governance',
          role: 'Institutional administrator',
          accessTier: 'administrator',
          interests: ['Artificial Intelligence', 'Public Policy', 'Governance'],
          mfaEnabled: false,
          onboardingCompleted: true,
          ssoProvider: 'credentials',
          createdAt: now,
          lastLoginAt: now,
        };
        usersById.set(profile.id, {
          profile,
          passwordSalt: salt,
          passwordHash: hash,
        });
        usersByEmail.set(email, profile.id);
      }
      return { ...issueSessionForUser(profile), mfaRequired: false };
    }
  }

  const userId = usersByEmail.get(email);
  if (!userId) {
    return { error: 'Invalid email or password.', status: 401 };
  }
  const stored = usersById.get(userId);
  if (!stored || !verifyPassword(input.password, stored.passwordSalt, stored.passwordHash)) {
    return { error: 'Invalid email or password.', status: 401 };
  }

  if (
    input.accessTier === 'administrator' &&
    stored.profile.accessTier !== 'administrator' &&
    claimedAdminEmail !== email
  ) {
    return {
      error: 'This account does not hold administrator privileges.',
      status: 403,
    };
  }

  if (
    input.accessTier === 'institutional' &&
    input.organisationDomain &&
    email.endsWith(`@${input.organisationDomain.toLowerCase()}`) &&
    stored.profile.accessTier === 'individual'
  ) {
    stored.profile.accessTier = 'institutional';
  }

  stored.profile.lastLoginAt = new Date().toISOString();

  if (stored.profile.mfaEnabled) {
    const challengeId = `mfa_${crypto.randomBytes(12).toString('hex')}`;
    const code = String(crypto.randomInt(100000, 999999));
    mfaChallenges.set(challengeId, {
      challengeId,
      userId: stored.profile.id,
      code,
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
  const challenge = mfaChallenges.get(input.challengeId);
  if (!challenge || Date.now() > challenge.expiresAt) {
    return { error: 'Verification challenge expired. Please sign in again.', status: 401 };
  }
  const providedBuf = Buffer.from(input.code.trim());
  const expectedBuf = Buffer.from(challenge.code);
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { error: 'Invalid 6-digit verification code.', status: 401 };
  }
  mfaChallenges.delete(input.challengeId);
  const stored = usersById.get(challenge.userId);
  if (!stored) {
    return { error: 'Account not found.', status: 404 };
  }
  return issueSessionForUser(stored.profile);
}

export function loginWithFederatedIdentity(input: {
  provider: 'google' | 'microsoft' | 'institutional_sso' | 'orcid';
  email?: string;
  fullName?: string;
  organisation?: string;
  country?: string;
  orcidId?: string;
  orcidVerifiedName?: string;
  domain?: string;
}): { token: string; user: UserProfile } | { error: string; status: number } {
  const domainMatch = input.domain
    ? INSTITUTION_SSO_DIRECTORY.find(
        (d) => d.domain.toLowerCase() === input.domain!.toLowerCase()
      )
    : undefined;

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

  const existingId = usersByEmail.get(resolvedEmail);
  if (existingId && usersById.has(existingId)) {
    const stored = usersById.get(existingId)!;
    stored.profile.lastLoginAt = new Date().toISOString();
    if (input.orcidId) stored.profile.orcidId = input.orcidId;
    if (input.orcidVerifiedName) {
      stored.profile.orcidVerifiedName = input.orcidVerifiedName;
    }
    return issueSessionForUser(stored.profile);
  }

  const randomSecret = crypto.randomBytes(24).toString('hex');
  const { salt, hash } = hashPassword(randomSecret);
  const now = new Date().toISOString();
  const isInst = input.provider === 'institutional_sso' || Boolean(domainMatch);

  const profile: UserProfile = {
    id: `usr_${crypto.randomBytes(8).toString('hex')}`,
    fullName:
      input.fullName?.trim() ||
      input.orcidVerifiedName?.trim() ||
      resolvedEmail.split('@')[0].replace(/[._]/g, ' '),
    email: resolvedEmail,
    country: input.country?.trim() || domainMatch?.country || 'Kenya',
    organisation:
      input.organisation?.trim() ||
      domainMatch?.name ||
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
    createdAt: now,
    lastLoginAt: now,
  };

  usersById.set(profile.id, {
    profile,
    passwordSalt: salt,
    passwordHash: hash,
  });
  usersByEmail.set(resolvedEmail, profile.id);

  return issueSessionForUser(profile);
}

export function requestPasswordReset(emailRaw: string): {
  message: string;
  previewResetToken?: string;
} {
  const email = emailRaw.trim().toLowerCase();
  const token = crypto.randomBytes(12).toString('hex');
  if (usersByEmail.has(email)) {
    resetChallenges.set(token, {
      token,
      email,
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
  const challenge = resetChallenges.get(input.token.trim());
  if (!challenge || Date.now() > challenge.expiresAt) {
    return { error: 'Reset token is invalid or expired.', status: 400 };
  }
  if (input.newPassword.length < 8) {
    return { error: 'New password must be at least 8 characters.', status: 400 };
  }
  const userId = usersByEmail.get(challenge.email);
  if (!userId || !usersById.has(userId)) {
    return { error: 'Account not found.', status: 404 };
  }
  const stored = usersById.get(userId)!;
  const { salt, hash } = hashPassword(input.newPassword);
  stored.passwordSalt = salt;
  stored.passwordHash = hash;
  resetChallenges.delete(challenge.token);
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
  const stored = usersById.get(userId);
  if (!stored) return null;

  if (updates.role && VALID_ROLES.includes(updates.role)) {
    // Only existing administrators may keep administrator tier; non-admins cannot self-escalate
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
    stored.profile.orcidId = updates.orcidId.trim() || undefined;
  }
  if (typeof updates.orcidVerifiedName === 'string') {
    stored.profile.orcidVerifiedName =
      updates.orcidVerifiedName.trim() || undefined;
  }
  if (typeof updates.mfaEnabled === 'boolean') {
    stored.profile.mfaEnabled = updates.mfaEnabled;
  }
  if (typeof updates.onboardingCompleted === 'boolean') {
    stored.profile.onboardingCompleted = updates.onboardingCompleted;
  }
  if (typeof updates.organisation === 'string' && updates.organisation.trim()) {
    stored.profile.organisation = updates.organisation.trim();
  }
  if (typeof updates.country === 'string' && updates.country.trim()) {
    stored.profile.country = updates.country.trim();
  }

  return stored.profile;
}

export function revokeToken(jti?: string): void {
  if (jti) revokedTokenIds.add(jti);
}

export function getAdminOverview() {
  const users = Array.from(usersById.values()).map((u) => u.profile);
  return {
    users,
    policy: adminPolicy,
    institutionDirectories: INSTITUTION_SSO_DIRECTORY,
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
  const stored = usersById.get(targetUserId);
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
  return stored.profile;
}

export function adminUpdatePolicy(
  updates: Partial<AdminPolicySettings>
): AdminPolicySettings {
  if (typeof updates.requireInstitutionalMfa === 'boolean') {
    adminPolicy.requireInstitutionalMfa = updates.requireInstitutionalMfa;
  }
  if (typeof updates.allowSelfRegistration === 'boolean') {
    adminPolicy.allowSelfRegistration = updates.allowSelfRegistration;
  }
  if (typeof updates.enforceOrcidForPublish === 'boolean') {
    adminPolicy.enforceOrcidForPublish = updates.enforceOrcidForPublish;
  }
  if (
    typeof updates.defaultDataResidency === 'string' &&
    updates.defaultDataResidency.trim()
  ) {
    adminPolicy.defaultDataResidency = updates.defaultDataResidency.trim();
  }
  return { ...adminPolicy };
}
