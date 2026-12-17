import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AuthAccessTier,
  DatasetRecord,
  InstitutionSsoDirectory,
  LibraryDocument,
  ResearchDossier,
  ResearchInterestOption,
  ResearchRoleOption,
  TokenTransaction,
  UserProfile,
} from '../src/types/research.ts';

export interface StoredUserRecord {
  profile: UserProfile;
  passwordSalt: string;
  passwordHash: string;
}

export interface AdminPolicySettings {
  requireInstitutionalMfa: boolean;
  allowSelfRegistration: boolean;
  enforceOrcidForPublish: boolean;
  defaultDataResidency: string;
  adminClaimed: boolean;
  claimedAdminEmail: string | null;
}

export interface AuthChallengeRecord {
  id: string;
  kind: 'mfa' | 'reset';
  userIdOrEmail: string;
  secretCode: string;
  expiresAt: number;
  attempts?: number;
}

export type StripeCheckoutOrderStatus =
  | 'pending'
  | 'fulfilled'
  | 'expired'
  | 'failed';

export interface StripeCheckoutOrderRecord {
  stripeSessionId: string;
  userId: string;
  millions: number;
  tokensAmount: number;
  amountUsdCents: number;
  currency: string;
  status: StripeCheckoutOrderStatus;
  paymentIntentId: string | null;
  createdAt: string;
  fulfilledAt: string | null;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'research_os.db');

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    country TEXT NOT NULL,
    organisation TEXT NOT NULL,
    role TEXT NOT NULL,
    access_tier TEXT NOT NULL,
    interests_json TEXT NOT NULL,
    orcid_id TEXT,
    orcid_verified_name TEXT,
    mfa_enabled INTEGER NOT NULL DEFAULT 0,
    onboarding_completed INTEGER NOT NULL DEFAULT 0,
    sso_provider TEXT,
    token_balance INTEGER NOT NULL DEFAULT 0,
    welcome_bonus_granted INTEGER NOT NULL DEFAULT 0,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_login_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS token_transactions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    tokens_delta INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    amount_usd_cents INTEGER,
    reference_id TEXT,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_token_tx_user ON token_transactions(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS stripe_checkout_orders (
    stripe_session_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    millions INTEGER NOT NULL,
    tokens_amount INTEGER NOT NULL,
    amount_usd_cents INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'usd',
    status TEXT NOT NULL DEFAULT 'pending',
    payment_intent_id TEXT,
    created_at TEXT NOT NULL,
    fulfilled_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_stripe_orders_user ON stripe_checkout_orders(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS revoked_tokens (
    jti TEXT PRIMARY KEY,
    revoked_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS auth_challenges (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    user_ref TEXT NOT NULL,
    secret_code TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS admin_policy (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    require_institutional_mfa INTEGER NOT NULL DEFAULT 1,
    allow_self_registration INTEGER NOT NULL DEFAULT 1,
    enforce_orcid_for_publish INTEGER NOT NULL DEFAULT 0,
    default_data_residency TEXT NOT NULL,
    admin_claimed INTEGER NOT NULL DEFAULT 0,
    claimed_admin_email TEXT
  );

  CREATE TABLE IF NOT EXISTS dossiers (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    question TEXT NOT NULL,
    methodology TEXT NOT NULL,
    status TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS library_documents (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    collection TEXT NOT NULL,
    data_json TEXT NOT NULL,
    uploaded_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS datasets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS institution_directories (
    domain TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    country TEXT NOT NULL,
    protocol TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_dossiers_user ON dossiers(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_docs_user ON library_documents(user_id, uploaded_at DESC);
  CREATE INDEX IF NOT EXISTS idx_datasets_user ON datasets(user_id, created_at DESC);
`);

db.prepare(
  `INSERT OR IGNORE INTO admin_policy (
    id,
    require_institutional_mfa,
    allow_self_registration,
    enforce_orcid_for_publish,
    default_data_residency,
    admin_claimed,
    claimed_admin_email
  ) VALUES (1, 1, 1, 0, ?, 0, NULL)`
).run('Africa & EU Sovereign Isolation');

const DEFAULT_INSTITUTIONS: InstitutionSsoDirectory[] = [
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

const seedInstitutionStmt = db.prepare(
  `INSERT OR IGNORE INTO institution_directories (domain, name, country, protocol, created_at)
   VALUES (?, ?, ?, ?, ?)`
);
const seedTs = new Date().toISOString();
for (const inst of DEFAULT_INSTITUTIONS) {
  seedInstitutionStmt.run(
    inst.domain,
    inst.name,
    inst.country,
    inst.protocol,
    seedTs
  );
}

// Idempotent migration for existing databases adding token wallet columns
const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{
  name: string;
}>;
const userColNames = new Set(userCols.map((c) => c.name));
if (!userColNames.has('token_balance')) {
  db.exec('ALTER TABLE users ADD COLUMN token_balance INTEGER NOT NULL DEFAULT 0');
}
if (!userColNames.has('welcome_bonus_granted')) {
  db.exec(
    'ALTER TABLE users ADD COLUMN welcome_bonus_granted INTEGER NOT NULL DEFAULT 0'
  );
}

const challengeCols = db
  .prepare('PRAGMA table_info(auth_challenges)')
  .all() as Array<{ name: string }>;
const challengeColNames = new Set(challengeCols.map((c) => c.name));
if (!challengeColNames.has('attempts')) {
  db.exec(
    'ALTER TABLE auth_challenges ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0'
  );
}

// Grant first-time 100k welcome tokens once to existing non-admin users who haven't received it yet
const ungrantedNonAdmins = db
  .prepare(
    `SELECT id FROM users WHERE access_tier != 'administrator' AND welcome_bonus_granted = 0`
  )
  .all() as Array<{ id: string }>;

if (ungrantedNonAdmins.length > 0) {
  const grantTs = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const updateStmt = db.prepare(
      `UPDATE users SET token_balance = token_balance + 100000, welcome_bonus_granted = 1 WHERE id = ?`
    );
    const txStmt = db.prepare(
      `INSERT INTO token_transactions (id, user_id, kind, tokens_delta, balance_after, amount_usd_cents, reference_id, description, created_at)
       VALUES (?, ?, 'welcome_grant', 100000, 100000, NULL, ?, ?, ?)`
    );
    for (const u of ungrantedNonAdmins) {
      updateStmt.run(u.id);
      txStmt.run(
        `tok_welcome_${u.id}`,
        u.id,
        'WELCOME-100K',
        'First-time sign-up welcome grant (100,000 free tokens)',
        grantTs
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

interface UserRow {
  id: string;
  email: string;
  full_name: string;
  country: string;
  organisation: string;
  role: string;
  access_tier: string;
  interests_json: string;
  orcid_id: string | null;
  orcid_verified_name: string | null;
  mfa_enabled: number;
  onboarding_completed: number;
  sso_provider: string | null;
  token_balance: number;
  welcome_bonus_granted: number;
  password_salt: string;
  password_hash: string;
  created_at: string;
  last_login_at: string;
}

function mapRowToStoredUser(row: UserRow): StoredUserRecord {
  let interests: ResearchInterestOption[] = [];
  try {
    interests = JSON.parse(row.interests_json) as ResearchInterestOption[];
  } catch {
    interests = [];
  }

  return {
    profile: {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      country: row.country,
      organisation: row.organisation,
      role: row.role as ResearchRoleOption,
      accessTier: row.access_tier as AuthAccessTier,
      interests,
      orcidId: row.orcid_id || undefined,
      orcidVerifiedName: row.orcid_verified_name || undefined,
      mfaEnabled: Boolean(row.mfa_enabled),
      onboardingCompleted: Boolean(row.onboarding_completed),
      ssoProvider:
        (row.sso_provider as UserProfile['ssoProvider']) || 'credentials',
      tokenBalance: Number(row.token_balance ?? 0),
      welcomeBonusGranted: Boolean(row.welcome_bonus_granted),
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at,
    },
    passwordSalt: row.password_salt,
    passwordHash: row.password_hash,
  };
}

export function getUserById(id: string): StoredUserRecord | null {
  const row = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(id) as UserRow | undefined;
  return row ? mapRowToStoredUser(row) : null;
}

export function getUserByEmail(email: string): StoredUserRecord | null {
  const row = db
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(email.trim().toLowerCase()) as UserRow | undefined;
  return row ? mapRowToStoredUser(row) : null;
}

export function getUserByVerifiedOrcid(orcidId: string): StoredUserRecord | null {
  const cleaned = orcidId.trim().toUpperCase();
  const row = db
    .prepare(
      `SELECT * FROM users WHERE UPPER(orcid_id) = ? AND sso_provider = 'orcid' LIMIT 1`
    )
    .get(cleaned) as UserRow | undefined;
  return row ? mapRowToStoredUser(row) : null;
}

export function listAllUserProfiles(): UserProfile[] {
  const rows = db
    .prepare('SELECT * FROM users ORDER BY created_at DESC')
    .all() as unknown as UserRow[];
  return rows.map((r) => mapRowToStoredUser(r).profile);
}

export function insertUser(record: StoredUserRecord): void {
  const p = record.profile;
  db.prepare(
    `INSERT INTO users (
      id, email, full_name, country, organisation, role, access_tier,
      interests_json, orcid_id, orcid_verified_name, mfa_enabled,
      onboarding_completed, sso_provider, token_balance, welcome_bonus_granted,
      password_salt, password_hash, created_at, last_login_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    p.id,
    p.email.trim().toLowerCase(),
    p.fullName,
    p.country,
    p.organisation,
    p.role,
    p.accessTier,
    JSON.stringify(p.interests || []),
    p.orcidId || null,
    p.orcidVerifiedName || null,
    p.mfaEnabled ? 1 : 0,
    p.onboardingCompleted ? 1 : 0,
    p.ssoProvider || 'credentials',
    Number(p.tokenBalance ?? 0),
    p.welcomeBonusGranted ? 1 : 0,
    record.passwordSalt,
    record.passwordHash,
    p.createdAt,
    p.lastLoginAt
  );
}

export function updateUserRecord(record: StoredUserRecord): void {
  const p = record.profile;
  db.prepare(
    `UPDATE users SET
      full_name = ?,
      country = ?,
      organisation = ?,
      role = ?,
      access_tier = ?,
      interests_json = ?,
      orcid_id = ?,
      orcid_verified_name = ?,
      mfa_enabled = ?,
      onboarding_completed = ?,
      sso_provider = ?,
      password_salt = ?,
      password_hash = ?,
      last_login_at = ?
    WHERE id = ?`
  ).run(
    p.fullName,
    p.country,
    p.organisation,
    p.role,
    p.accessTier,
    JSON.stringify(p.interests || []),
    p.orcidId || null,
    p.orcidVerifiedName || null,
    p.mfaEnabled ? 1 : 0,
    p.onboardingCompleted ? 1 : 0,
    p.ssoProvider || 'credentials',
    record.passwordSalt,
    record.passwordHash,
    p.lastLoginAt,
    p.id
  );
}

export function revokeTokenInDb(jti: string): void {
  db.prepare(
    'INSERT OR REPLACE INTO revoked_tokens (jti, revoked_at) VALUES (?, ?)'
  ).run(jti, Date.now());
}

export function isTokenRevokedInDb(jti: string): boolean {
  const row = db
    .prepare('SELECT jti FROM revoked_tokens WHERE jti = ?')
    .get(jti);
  return Boolean(row);
}

export function saveAuthChallenge(challenge: AuthChallengeRecord): void {
  db.prepare(
    'DELETE FROM auth_challenges WHERE expires_at < ?'
  ).run(Date.now());
  db.prepare(
    `INSERT OR REPLACE INTO auth_challenges (id, kind, user_ref, secret_code, expires_at, attempts)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    challenge.id,
    challenge.kind,
    challenge.userIdOrEmail,
    challenge.secretCode,
    challenge.expiresAt,
    Number(challenge.attempts ?? 0)
  );
}

export function getAuthChallenge(
  id: string,
  kind: 'mfa' | 'reset'
): AuthChallengeRecord | null {
  const row = db
    .prepare(
      'SELECT id, kind, user_ref, secret_code, expires_at, attempts FROM auth_challenges WHERE id = ? AND kind = ?'
    )
    .get(id, kind) as
    | {
        id: string;
        kind: string;
        user_ref: string;
        secret_code: string;
        expires_at: number;
        attempts: number;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind as 'mfa' | 'reset',
    userIdOrEmail: row.user_ref,
    secretCode: row.secret_code,
    expiresAt: row.expires_at,
    attempts: Number(row.attempts ?? 0),
  };
}

export function incrementAuthChallengeAttempts(id: string): number {
  db.prepare(
    'UPDATE auth_challenges SET attempts = attempts + 1 WHERE id = ?'
  ).run(id);
  const row = db
    .prepare('SELECT attempts FROM auth_challenges WHERE id = ?')
    .get(id) as { attempts: number } | undefined;
  return Number(row?.attempts ?? 0);
}

export function deleteAuthChallenge(id: string): void {
  db.prepare('DELETE FROM auth_challenges WHERE id = ?').run(id);
}

export function getAdminPolicy(): AdminPolicySettings {
  const row = db
    .prepare('SELECT * FROM admin_policy WHERE id = 1')
    .get() as {
    require_institutional_mfa: number;
    allow_self_registration: number;
    enforce_orcid_for_publish: number;
    default_data_residency: string;
    admin_claimed: number;
    claimed_admin_email: string | null;
  };
  return {
    requireInstitutionalMfa: Boolean(row.require_institutional_mfa),
    allowSelfRegistration: Boolean(row.allow_self_registration),
    enforceOrcidForPublish: Boolean(row.enforce_orcid_for_publish),
    defaultDataResidency: row.default_data_residency,
    adminClaimed: Boolean(row.admin_claimed),
    claimedAdminEmail: row.claimed_admin_email,
  };
}

export function saveAdminPolicy(
  updates: Partial<AdminPolicySettings>
): AdminPolicySettings {
  const current = getAdminPolicy();
  const next: AdminPolicySettings = {
    requireInstitutionalMfa:
      typeof updates.requireInstitutionalMfa === 'boolean'
        ? updates.requireInstitutionalMfa
        : current.requireInstitutionalMfa,
    allowSelfRegistration:
      typeof updates.allowSelfRegistration === 'boolean'
        ? updates.allowSelfRegistration
        : current.allowSelfRegistration,
    enforceOrcidForPublish:
      typeof updates.enforceOrcidForPublish === 'boolean'
        ? updates.enforceOrcidForPublish
        : current.enforceOrcidForPublish,
    defaultDataResidency:
      typeof updates.defaultDataResidency === 'string' &&
      updates.defaultDataResidency.trim()
        ? updates.defaultDataResidency.trim()
        : current.defaultDataResidency,
    adminClaimed:
      typeof updates.adminClaimed === 'boolean'
        ? updates.adminClaimed
        : current.adminClaimed,
    claimedAdminEmail:
      updates.claimedAdminEmail !== undefined
        ? updates.claimedAdminEmail
        : current.claimedAdminEmail,
  };

  db.prepare(
    `UPDATE admin_policy SET
      require_institutional_mfa = ?,
      allow_self_registration = ?,
      enforce_orcid_for_publish = ?,
      default_data_residency = ?,
      admin_claimed = ?,
      claimed_admin_email = ?
    WHERE id = 1`
  ).run(
    next.requireInstitutionalMfa ? 1 : 0,
    next.allowSelfRegistration ? 1 : 0,
    next.enforceOrcidForPublish ? 1 : 0,
    next.defaultDataResidency,
    next.adminClaimed ? 1 : 0,
    next.claimedAdminEmail
  );

  return next;
}

// --- Workspace Persistence (Strictly Scoped by User Ownership) ---

export function listUserDossiers(userId: string): ResearchDossier[] {
  const rows = db
    .prepare(
      'SELECT data_json FROM dossiers WHERE user_id = ? ORDER BY updated_at DESC LIMIT 30'
    )
    .all(userId) as Array<{ data_json: string }>;
  return rows
    .map((r) => {
      try {
        return JSON.parse(r.data_json) as ResearchDossier;
      } catch {
        return null;
      }
    })
    .filter((d): d is ResearchDossier => Boolean(d));
}

export function upsertUserDossier(
  userId: string,
  dossier: ResearchDossier
): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO dossiers (id, user_id, question, methodology, status, data_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       question = excluded.question,
       methodology = excluded.methodology,
       status = excluded.status,
       data_json = excluded.data_json,
       updated_at = excluded.updated_at
     WHERE dossiers.user_id = excluded.user_id`
  ).run(
    dossier.id,
    userId,
    dossier.question,
    dossier.methodology,
    dossier.status,
    JSON.stringify(dossier),
    dossier.createdAt || now,
    now
  );
}

export function deleteUserDossier(userId: string, dossierId: string): boolean {
  const res = db
    .prepare('DELETE FROM dossiers WHERE id = ? AND user_id = ?')
    .run(dossierId, userId);
  return Number(res.changes) > 0;
}

export function listUserDocuments(userId: string): LibraryDocument[] {
  const rows = db
    .prepare(
      'SELECT data_json FROM library_documents WHERE user_id = ? ORDER BY uploaded_at DESC LIMIT 50'
    )
    .all(userId) as Array<{ data_json: string }>;
  return rows
    .map((r) => {
      try {
        return JSON.parse(r.data_json) as LibraryDocument;
      } catch {
        return null;
      }
    })
    .filter((d): d is LibraryDocument => Boolean(d));
}

export function upsertUserDocument(
  userId: string,
  doc: LibraryDocument
): void {
  db.prepare(
    `INSERT INTO library_documents (id, user_id, title, collection, data_json, uploaded_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       collection = excluded.collection,
       data_json = excluded.data_json
     WHERE library_documents.user_id = excluded.user_id`
  ).run(
    doc.id,
    userId,
    doc.title,
    doc.collection,
    JSON.stringify(doc),
    doc.uploadedAt || new Date().toISOString()
  );
}

export function deleteUserDocument(userId: string, docId: string): boolean {
  const res = db
    .prepare('DELETE FROM library_documents WHERE id = ? AND user_id = ?')
    .run(docId, userId);
  return Number(res.changes) > 0;
}

export function listUserDatasets(userId: string): DatasetRecord[] {
  const rows = db
    .prepare(
      'SELECT data_json FROM datasets WHERE user_id = ? ORDER BY created_at DESC LIMIT 20'
    )
    .all(userId) as Array<{ data_json: string }>;
  return rows
    .map((r) => {
      try {
        return JSON.parse(r.data_json) as DatasetRecord;
      } catch {
        return null;
      }
    })
    .filter((d): d is DatasetRecord => Boolean(d));
}

export function upsertUserDataset(userId: string, ds: DatasetRecord): void {
  db.prepare(
    `INSERT INTO datasets (id, user_id, name, data_json, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       data_json = excluded.data_json
     WHERE datasets.user_id = excluded.user_id`
  ).run(
    ds.id,
    userId,
    ds.name,
    JSON.stringify(ds),
    ds.createdAt || new Date().toISOString()
  );
}

export function deleteUserDataset(userId: string, dsId: string): boolean {
  const res = db
    .prepare('DELETE FROM datasets WHERE id = ? AND user_id = ?')
    .run(dsId, userId);
  return Number(res.changes) > 0;
}

export function listInstitutionDirectories(): InstitutionSsoDirectory[] {
  const rows = db
    .prepare(
      'SELECT domain, name, country, protocol FROM institution_directories ORDER BY name ASC'
    )
    .all() as Array<{
    domain: string;
    name: string;
    country: string;
    protocol: string;
  }>;
  return rows.map((r) => ({
    domain: r.domain,
    name: r.name,
    country: r.country,
    protocol: r.protocol === 'OIDC' ? 'OIDC' : 'SAML 2.0',
  }));
}

export function upsertInstitutionDirectory(
  entry: InstitutionSsoDirectory
): InstitutionSsoDirectory[] {
  db.prepare(
    `INSERT INTO institution_directories (domain, name, country, protocol, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(domain) DO UPDATE SET
       name = excluded.name,
       country = excluded.country,
       protocol = excluded.protocol`
  ).run(
    entry.domain.trim().toLowerCase(),
    entry.name.trim(),
    entry.country.trim(),
    entry.protocol === 'OIDC' ? 'OIDC' : 'SAML 2.0',
    new Date().toISOString()
  );
  return listInstitutionDirectories();
}

export function deleteInstitutionDirectory(domain: string): {
  deleted: boolean;
  directories: InstitutionSsoDirectory[];
} {
  const res = db
    .prepare('DELETE FROM institution_directories WHERE domain = ?')
    .run(domain.trim().toLowerCase());
  return {
    deleted: Number(res.changes) > 0,
    directories: listInstitutionDirectories(),
  };
}

export function insertTokenTransactionRow(tx: TokenTransaction): void {
  db.prepare(
    `INSERT INTO token_transactions (
      id, user_id, kind, tokens_delta, balance_after,
      amount_usd_cents, reference_id, description, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    tx.id,
    tx.userId,
    tx.kind,
    tx.tokensDelta,
    tx.balanceAfter,
    tx.amountUsdCents ?? null,
    tx.referenceId ?? null,
    tx.description,
    tx.createdAt
  );
}

export function listTokenTransactionsForUser(
  userId: string,
  limit = 50
): TokenTransaction[] {
  const rows = db
    .prepare(
      `SELECT id, user_id, kind, tokens_delta, balance_after,
              amount_usd_cents, reference_id, description, created_at
       FROM token_transactions
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(userId, limit) as Array<{
    id: string;
    user_id: string;
    kind: TokenTransaction['kind'];
    tokens_delta: number;
    balance_after: number;
    amount_usd_cents: number | null;
    reference_id: string | null;
    description: string;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    kind: r.kind,
    tokensDelta: Number(r.tokens_delta),
    balanceAfter: Number(r.balance_after),
    amountUsdCents: r.amount_usd_cents ?? null,
    referenceId: r.reference_id ?? null,
    description: r.description,
    createdAt: r.created_at,
  }));
}

export function getTokenTransactionById(id: string): TokenTransaction | null {
  const r = db
    .prepare(
      `SELECT id, user_id, kind, tokens_delta, balance_after,
              amount_usd_cents, reference_id, description, created_at
       FROM token_transactions
       WHERE id = ?`
    )
    .get(id) as
    | {
        id: string;
        user_id: string;
        kind: TokenTransaction['kind'];
        tokens_delta: number;
        balance_after: number;
        amount_usd_cents: number | null;
        reference_id: string | null;
        description: string;
        created_at: string;
      }
    | undefined;
  if (!r) return null;
  return {
    id: r.id,
    userId: r.user_id,
    kind: r.kind,
    tokensDelta: Number(r.tokens_delta),
    balanceAfter: Number(r.balance_after),
    amountUsdCents: r.amount_usd_cents ?? null,
    referenceId: r.reference_id ?? null,
    description: r.description,
    createdAt: r.created_at,
  };
}

export function insertStripeCheckoutOrder(
  order: StripeCheckoutOrderRecord
): void {
  db.prepare(
    `INSERT INTO stripe_checkout_orders (
      stripe_session_id, user_id, millions, tokens_amount, amount_usd_cents,
      currency, status, payment_intent_id, created_at, fulfilled_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    order.stripeSessionId,
    order.userId,
    order.millions,
    order.tokensAmount,
    order.amountUsdCents,
    order.currency,
    order.status,
    order.paymentIntentId ?? null,
    order.createdAt,
    order.fulfilledAt ?? null
  );
}

export function getStripeCheckoutOrder(
  stripeSessionId: string
): StripeCheckoutOrderRecord | null {
  const r = db
    .prepare(
      `SELECT stripe_session_id, user_id, millions, tokens_amount, amount_usd_cents,
              currency, status, payment_intent_id, created_at, fulfilled_at
       FROM stripe_checkout_orders
       WHERE stripe_session_id = ?`
    )
    .get(stripeSessionId) as
    | {
        stripe_session_id: string;
        user_id: string;
        millions: number;
        tokens_amount: number;
        amount_usd_cents: number;
        currency: string;
        status: StripeCheckoutOrderStatus;
        payment_intent_id: string | null;
        created_at: string;
        fulfilled_at: string | null;
      }
    | undefined;
  if (!r) return null;
  return {
    stripeSessionId: r.stripe_session_id,
    userId: r.user_id,
    millions: Number(r.millions),
    tokensAmount: Number(r.tokens_amount),
    amountUsdCents: Number(r.amount_usd_cents),
    currency: r.currency,
    status: r.status,
    paymentIntentId: r.payment_intent_id ?? null,
    createdAt: r.created_at,
    fulfilledAt: r.fulfilled_at ?? null,
  };
}

export function markStripeCheckoutOrderFulfilled(params: {
  stripeSessionId: string;
  paymentIntentId: string | null;
  fulfilledAt: string;
}): boolean {
  const res = db
    .prepare(
      `UPDATE stripe_checkout_orders
       SET status = 'fulfilled', payment_intent_id = ?, fulfilled_at = ?
       WHERE stripe_session_id = ? AND status = 'pending'`
    )
    .run(params.paymentIntentId ?? null, params.fulfilledAt, params.stripeSessionId);
  return Number(res.changes) === 1;
}

export function markStripeCheckoutOrderStatusIfPending(
  stripeSessionId: string,
  status: 'expired' | 'failed'
): void {
  db.prepare(
    `UPDATE stripe_checkout_orders
     SET status = ?
     WHERE stripe_session_id = ? AND status = 'pending'`
  ).run(status, stripeSessionId);
}


