import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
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

export type DatabaseMode = 'supabase_postgres' | 'local_sqlite';

export interface StoredUserRecord {
  profile: UserProfile;
  passwordSalt: string;
  passwordHash: string;
  oryIdentityId?: string | null;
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

class DatabaseError extends Error {
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'DatabaseError';
    this.code = code;
  }
}

function toDbError(err: { message?: string; code?: string }): DatabaseError {
  return new DatabaseError(err.message || 'Database query failed.', err.code);
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: unknown; errcode?: unknown; message?: unknown };
  if (record.code === '23505') return true;
  if (record.errcode === 2067 || record.errcode === 1555) return true;
  const msg = typeof record.message === 'string' ? record.message : '';
  return (
    msg.includes('UNIQUE constraint failed') ||
    msg.includes('PRIMARY KEY constraint failed') ||
    msg.includes('duplicate key value violates unique constraint')
  );
}

function toValidIsoTimestamp(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && raw.trim()) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString();
    }
  }
  return fallback;
}

function parseJsonColumn<T>(raw: unknown): T | null {
  if (raw && typeof raw === 'object') {
    return raw as T;
  }
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
  return null;
}

// --- Supabase Configuration (Server-Side Service Role Only) ---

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

function readSupabaseConfig(): { url: string; serviceRoleKey: string } | null {
  const rawUrl = stripMatchingQuotes(process.env.SUPABASE_URL || '');
  const serviceRoleKey = stripMatchingQuotes(
    process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  );
  if (!rawUrl || !serviceRoleKey) return null;
  if (serviceRoleKey.length < 20 || /^MY_/i.test(serviceRoleKey)) return null;
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol !== 'https:' ||
      !parsed.hostname ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
    return { url: parsed.origin, serviceRoleKey };
  } catch {
    return null;
  }
}

export function isSupabaseConfigured(): boolean {
  return readSupabaseConfig() !== null;
}

export function isSupabaseAnonConfigured(): boolean {
  const anonKey = (process.env.SUPABASE_ANON_KEY || '').trim();
  return isSupabaseConfigured() && anonKey.length >= 20 && !/^MY_/i.test(anonKey);
}

export function getDatabaseMode(): DatabaseMode {
  return isSupabaseConfigured() ? 'supabase_postgres' : 'local_sqlite';
}

let cachedSupabase: { cacheKey: string; client: SupabaseClient } | null = null;

function getSupabaseClient(): SupabaseClient | null {
  const cfg = readSupabaseConfig();
  if (!cfg) return null;
  const cacheKey = `${cfg.url}\0${cfg.serviceRoleKey}`;
  if (cachedSupabase && cachedSupabase.cacheKey === cacheKey) {
    return cachedSupabase.client;
  }
  const client = createClient(cfg.url, cfg.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  cachedSupabase = { cacheKey, client };
  return client;
}

// --- Lazy Local SQLite Fallback (Used Only When Supabase Env Vars Are Unset) ---

const DEFAULT_POLICY: AdminPolicySettings = {
  requireInstitutionalMfa: true,
  allowSelfRegistration: true,
  enforceOrcidForPublish: false,
  defaultDataResidency: 'Africa & EU Sovereign Isolation',
  adminClaimed: false,
  claimedAdminEmail: null,
};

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

let sqliteInstance: DatabaseSync | null = null;

function getSqliteDb(): DatabaseSync {
  if (sqliteInstance) return sqliteInstance;

  const dataDir = path.resolve(process.cwd(), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'research_os.db');
  const db = new DatabaseSync(dbPath);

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
      ory_identity_id TEXT,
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
  ).run(DEFAULT_POLICY.defaultDataResidency);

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
  if (!userColNames.has('ory_identity_id')) {
    db.exec('ALTER TABLE users ADD COLUMN ory_identity_id TEXT');
  }
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_ory_identity_id ON users(ory_identity_id) WHERE ory_identity_id IS NOT NULL'
  );

  const challengeCols = db
    .prepare('PRAGMA table_info(auth_challenges)')
    .all() as Array<{ name: string }>;
  const challengeColNames = new Set(challengeCols.map((c) => c.name));
  if (!challengeColNames.has('attempts')) {
    db.exec(
      'ALTER TABLE auth_challenges ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0'
    );
  }

  const ungrantedNonAdmins = db
    .prepare(
      `SELECT id, token_balance FROM users WHERE access_tier != 'administrator' AND welcome_bonus_granted = 0`
    )
    .all() as Array<{ id: string; token_balance: number }>;

  if (ungrantedNonAdmins.length > 0) {
    const grantTs = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      const updateStmt = db.prepare(
        `UPDATE users SET token_balance = token_balance + 100000, welcome_bonus_granted = 1 WHERE id = ?`
      );
      const txStmt = db.prepare(
        `INSERT OR IGNORE INTO token_transactions (id, user_id, kind, tokens_delta, balance_after, amount_usd_cents, reference_id, description, created_at)
         VALUES (?, ?, 'welcome_grant', 100000, ?, NULL, ?, ?, ?)`
      );
      for (const u of ungrantedNonAdmins) {
        const nextBalance = Number(u.token_balance ?? 0) + 100000;
        updateStmt.run(u.id);
        txStmt.run(
          `tok_welcome_${u.id}`,
          u.id,
          nextBalance,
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

  sqliteInstance = db;
  return db;
}

// --- Row Mappers ---

interface SqliteUserRow {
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
  ory_identity_id?: string | null;
  token_balance: number;
  welcome_bonus_granted: number;
  password_salt: string;
  password_hash: string;
  created_at: string;
  last_login_at: string;
}

interface SupabaseUserRow {
  id: string;
  email: string;
  full_name: string;
  country: string;
  organisation: string;
  role: string;
  access_tier: string;
  interests: unknown;
  orcid_id: string | null;
  orcid_verified_name: string | null;
  mfa_enabled: boolean;
  onboarding_completed: boolean;
  sso_provider: string | null;
  ory_identity_id?: string | null;
  token_balance: number | string;
  welcome_bonus_granted: boolean;
  password_salt: string | null;
  password_hash: string | null;
  created_at: string;
  last_login_at: string;
}

function mapSqliteUserRow(row: SqliteUserRow): StoredUserRecord {
  let interests: ResearchInterestOption[] = [];
  try {
    const parsed = JSON.parse(row.interests_json);
    interests = Array.isArray(parsed) ? (parsed as ResearchInterestOption[]) : [];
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
    passwordSalt: row.password_salt || '',
    passwordHash: row.password_hash || '',
    oryIdentityId: row.ory_identity_id || null,
  };
}

function mapSupabaseUserRow(row: SupabaseUserRow): StoredUserRecord {
  const interests = Array.isArray(row.interests)
    ? (row.interests as ResearchInterestOption[])
    : [];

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
    passwordSalt: row.password_salt || '',
    passwordHash: row.password_hash || '',
    oryIdentityId: row.ory_identity_id || null,
  };
}

interface TokenTxRow {
  id: string;
  user_id: string;
  kind: TokenTransaction['kind'];
  tokens_delta: number | string;
  balance_after: number | string;
  amount_usd_cents: number | string | null;
  reference_id: string | null;
  description: string;
  created_at: string;
}

function mapTokenTxRow(r: TokenTxRow): TokenTransaction {
  return {
    id: r.id,
    userId: r.user_id,
    kind: r.kind,
    tokensDelta: Number(r.tokens_delta),
    balanceAfter: Number(r.balance_after),
    amountUsdCents:
      r.amount_usd_cents !== null && r.amount_usd_cents !== undefined
        ? Number(r.amount_usd_cents)
        : null,
    referenceId: r.reference_id ?? null,
    description: r.description,
    createdAt: r.created_at,
  };
}

interface StripeOrderRow {
  stripe_session_id: string;
  user_id: string;
  millions: number | string;
  tokens_amount: number | string;
  amount_usd_cents: number | string;
  currency: string;
  status: StripeCheckoutOrderStatus;
  payment_intent_id: string | null;
  created_at: string;
  fulfilled_at: string | null;
}

function mapStripeOrderRow(r: StripeOrderRow): StripeCheckoutOrderRecord {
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

// --- Users ---

export async function getUserById(id: string): Promise<StoredUserRecord | null> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('users')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw toDbError(error);
    return data ? mapSupabaseUserRow(data as SupabaseUserRow) : null;
  }

  const row = getSqliteDb()
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(id) as SqliteUserRow | undefined;
  return row ? mapSqliteUserRow(row) : null;
}

export async function getUserByEmail(
  email: string
): Promise<StoredUserRecord | null> {
  const normalized = email.trim().toLowerCase();
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('users')
      .select('*')
      .eq('email', normalized)
      .maybeSingle();
    if (error) throw toDbError(error);
    return data ? mapSupabaseUserRow(data as SupabaseUserRow) : null;
  }

  const row = getSqliteDb()
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(normalized) as SqliteUserRow | undefined;
  return row ? mapSqliteUserRow(row) : null;
}

export async function getUserByVerifiedOrcid(
  orcidId: string
): Promise<StoredUserRecord | null> {
  const cleaned = orcidId.trim().toUpperCase();
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('users')
      .select('*')
      .eq('orcid_id', cleaned)
      .eq('sso_provider', 'orcid')
      .limit(1)
      .maybeSingle();
    if (error) throw toDbError(error);
    return data ? mapSupabaseUserRow(data as SupabaseUserRow) : null;
  }

  const row = getSqliteDb()
    .prepare(
      `SELECT * FROM users WHERE UPPER(orcid_id) = ? AND sso_provider = 'orcid' LIMIT 1`
    )
    .get(cleaned) as SqliteUserRow | undefined;
  return row ? mapSqliteUserRow(row) : null;
}

export async function getUserByOryIdentityId(
  oryIdentityId: string
): Promise<StoredUserRecord | null> {
  const cleaned = oryIdentityId.trim();
  if (!cleaned) return null;
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('users')
      .select('*')
      .eq('ory_identity_id', cleaned)
      .maybeSingle();
    if (error) throw toDbError(error);
    return data ? mapSupabaseUserRow(data as SupabaseUserRow) : null;
  }

  const row = getSqliteDb()
    .prepare('SELECT * FROM users WHERE ory_identity_id = ? LIMIT 1')
    .get(cleaned) as SqliteUserRow | undefined;
  return row ? mapSqliteUserRow(row) : null;
}

export async function listAllUserProfiles(): Promise<UserProfile[]> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('users')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw toDbError(error);
    return ((data || []) as SupabaseUserRow[]).map(
      (r) => mapSupabaseUserRow(r).profile
    );
  }

  const rows = getSqliteDb()
    .prepare('SELECT * FROM users ORDER BY created_at DESC')
    .all() as unknown as SqliteUserRow[];
  return rows.map((r) => mapSqliteUserRow(r).profile);
}

export async function insertUser(record: StoredUserRecord): Promise<void> {
  const p = record.profile;
  const normalizedOrcid = p.orcidId ? p.orcidId.trim().toUpperCase() : null;
  const normalizedOryId = record.oryIdentityId?.trim() || null;
  const sb = getSupabaseClient();
  if (sb) {
    const { error } = await sb.from('users').insert({
      id: p.id,
      email: p.email.trim().toLowerCase(),
      full_name: p.fullName,
      country: p.country,
      organisation: p.organisation,
      role: p.role,
      access_tier: p.accessTier,
      interests: p.interests || [],
      orcid_id: normalizedOrcid,
      orcid_verified_name: p.orcidVerifiedName || null,
      mfa_enabled: Boolean(p.mfaEnabled),
      onboarding_completed: Boolean(p.onboardingCompleted),
      sso_provider: p.ssoProvider || 'credentials',
      ory_identity_id: normalizedOryId,
      token_balance: Number(p.tokenBalance ?? 0),
      welcome_bonus_granted: Boolean(p.welcomeBonusGranted),
      password_salt: record.passwordSalt || null,
      password_hash: record.passwordHash || null,
      created_at: p.createdAt,
      last_login_at: p.lastLoginAt,
    });
    if (error) throw toDbError(error);
    return;
  }

  getSqliteDb()
    .prepare(
      `INSERT INTO users (
        id, email, full_name, country, organisation, role, access_tier,
        interests_json, orcid_id, orcid_verified_name, mfa_enabled,
        onboarding_completed, sso_provider, ory_identity_id, token_balance,
        welcome_bonus_granted, password_salt, password_hash, created_at,
        last_login_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      p.id,
      p.email.trim().toLowerCase(),
      p.fullName,
      p.country,
      p.organisation,
      p.role,
      p.accessTier,
      JSON.stringify(p.interests || []),
      normalizedOrcid,
      p.orcidVerifiedName || null,
      p.mfaEnabled ? 1 : 0,
      p.onboardingCompleted ? 1 : 0,
      p.ssoProvider || 'credentials',
      normalizedOryId,
      Number(p.tokenBalance ?? 0),
      p.welcomeBonusGranted ? 1 : 0,
      record.passwordSalt,
      record.passwordHash,
      p.createdAt,
      p.lastLoginAt
    );
}

export async function updateUserRecord(record: StoredUserRecord): Promise<void> {
  const p = record.profile;
  const normalizedOrcid = p.orcidId ? p.orcidId.trim().toUpperCase() : null;
  const normalizedOryId = record.oryIdentityId?.trim() || null;
  const sb = getSupabaseClient();
  if (sb) {
    // Intentionally excludes token_balance and welcome_bonus_granted so
    // profile updates can never overwrite atomic wallet changes.
    const { error } = await sb
      .from('users')
      .update({
        full_name: p.fullName,
        country: p.country,
        organisation: p.organisation,
        role: p.role,
        access_tier: p.accessTier,
        interests: p.interests || [],
        orcid_id: normalizedOrcid,
        orcid_verified_name: p.orcidVerifiedName || null,
        mfa_enabled: Boolean(p.mfaEnabled),
        onboarding_completed: Boolean(p.onboardingCompleted),
        sso_provider: p.ssoProvider || 'credentials',
        ory_identity_id: normalizedOryId,
        password_salt: record.passwordSalt || null,
        password_hash: record.passwordHash || null,
        last_login_at: p.lastLoginAt,
      })
      .eq('id', p.id);
    if (error) throw toDbError(error);
    return;
  }

  getSqliteDb()
    .prepare(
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
        ory_identity_id = ?,
        password_salt = ?,
        password_hash = ?,
        last_login_at = ?
      WHERE id = ?`
    )
    .run(
      p.fullName,
      p.country,
      p.organisation,
      p.role,
      p.accessTier,
      JSON.stringify(p.interests || []),
      normalizedOrcid,
      p.orcidVerifiedName || null,
      p.mfaEnabled ? 1 : 0,
      p.onboardingCompleted ? 1 : 0,
      p.ssoProvider || 'credentials',
      normalizedOryId,
      record.passwordSalt,
      record.passwordHash,
      p.lastLoginAt,
      p.id
    );
}

export async function deleteUserById(userId: string): Promise<boolean> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('users')
      .delete()
      .eq('id', userId)
      .select('id');
    if (error) throw toDbError(error);
    return Array.isArray(data) && data.length > 0;
  }

  const res = getSqliteDb()
    .prepare('DELETE FROM users WHERE id = ?')
    .run(userId);
  return Number(res.changes) > 0;
}

// --- Revoked Session Tokens & Auth Challenges ---

export async function revokeTokenInDb(jti: string): Promise<void> {
  const sb = getSupabaseClient();
  if (sb) {
    const { error } = await sb
      .from('revoked_tokens')
      .upsert({ jti, revoked_at: new Date().toISOString() }, { onConflict: 'jti' });
    if (error) throw toDbError(error);
    return;
  }

  getSqliteDb()
    .prepare('INSERT OR REPLACE INTO revoked_tokens (jti, revoked_at) VALUES (?, ?)')
    .run(jti, Date.now());
}

export async function isTokenRevokedInDb(jti: string): Promise<boolean> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('revoked_tokens')
      .select('jti')
      .eq('jti', jti)
      .maybeSingle();
    if (error) throw toDbError(error);
    return Boolean(data);
  }

  const row = getSqliteDb()
    .prepare('SELECT jti FROM revoked_tokens WHERE jti = ?')
    .get(jti);
  return Boolean(row);
}

export async function saveAuthChallenge(
  challenge: AuthChallengeRecord
): Promise<void> {
  const sb = getSupabaseClient();
  if (sb) {
    const nowIso = new Date().toISOString();
    const { error: cleanupErr } = await sb
      .from('auth_challenges')
      .delete()
      .lt('expires_at', nowIso);
    if (cleanupErr) throw toDbError(cleanupErr);

    const { error } = await sb.from('auth_challenges').upsert(
      {
        id: challenge.id,
        kind: challenge.kind,
        user_ref: challenge.userIdOrEmail,
        secret_code: challenge.secretCode,
        expires_at: new Date(challenge.expiresAt).toISOString(),
        attempts: Number(challenge.attempts ?? 0),
      },
      { onConflict: 'id' }
    );
    if (error) throw toDbError(error);
    return;
  }

  const db = getSqliteDb();
  db.prepare('DELETE FROM auth_challenges WHERE expires_at < ?').run(Date.now());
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

export async function getAuthChallenge(
  id: string,
  kind: 'mfa' | 'reset'
): Promise<AuthChallengeRecord | null> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('auth_challenges')
      .select('id, kind, user_ref, secret_code, expires_at, attempts')
      .eq('id', id)
      .eq('kind', kind)
      .maybeSingle();
    if (error) throw toDbError(error);
    if (!data) return null;
    const row = data as {
      id: string;
      kind: string;
      user_ref: string;
      secret_code: string;
      expires_at: string;
      attempts: number | string;
    };
    const parsedMs = Date.parse(row.expires_at);
    return {
      id: row.id,
      kind: row.kind as 'mfa' | 'reset',
      userIdOrEmail: row.user_ref,
      secretCode: row.secret_code,
      expiresAt: Number.isFinite(parsedMs) ? parsedMs : 0,
      attempts: Number(row.attempts ?? 0),
    };
  }

  const row = getSqliteDb()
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

export async function incrementAuthChallengeAttempts(id: string): Promise<number> {
  const sb = getSupabaseClient();
  if (sb) {
    for (let retry = 0; retry < 8; retry++) {
      const { data: current, error: readErr } = await sb
        .from('auth_challenges')
        .select('attempts')
        .eq('id', id)
        .maybeSingle();
      if (readErr) throw toDbError(readErr);
      if (!current) return Number.MAX_SAFE_INTEGER;
      const prev = Number((current as { attempts?: number | string }).attempts ?? 0);
      const next = prev + 1;
      const { data: updated, error: updErr } = await sb
        .from('auth_challenges')
        .update({ attempts: next })
        .eq('id', id)
        .eq('attempts', prev)
        .select('attempts');
      if (updErr) throw toDbError(updErr);
      if (Array.isArray(updated) && updated.length === 1) {
        return Number(
          (updated[0] as { attempts?: number | string }).attempts ?? next
        );
      }
    }
    return Number.MAX_SAFE_INTEGER;
  }

  const db = getSqliteDb();
  db.prepare('UPDATE auth_challenges SET attempts = attempts + 1 WHERE id = ?').run(
    id
  );
  const row = db
    .prepare('SELECT attempts FROM auth_challenges WHERE id = ?')
    .get(id) as { attempts: number } | undefined;
  return row ? Number(row.attempts ?? 0) : Number.MAX_SAFE_INTEGER;
}

export async function deleteAuthChallenge(id: string): Promise<void> {
  const sb = getSupabaseClient();
  if (sb) {
    const { error } = await sb.from('auth_challenges').delete().eq('id', id);
    if (error) throw toDbError(error);
    return;
  }

  getSqliteDb().prepare('DELETE FROM auth_challenges WHERE id = ?').run(id);
}

// --- Governance Policy ---

export async function getAdminPolicy(): Promise<AdminPolicySettings> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('admin_policy')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw toDbError(error);
    if (!data) {
      const { error: seedErr } = await sb.from('admin_policy').upsert(
        {
          id: 1,
          require_institutional_mfa: DEFAULT_POLICY.requireInstitutionalMfa,
          allow_self_registration: DEFAULT_POLICY.allowSelfRegistration,
          enforce_orcid_for_publish: DEFAULT_POLICY.enforceOrcidForPublish,
          default_data_residency: DEFAULT_POLICY.defaultDataResidency,
          admin_claimed: DEFAULT_POLICY.adminClaimed,
          claimed_admin_email: DEFAULT_POLICY.claimedAdminEmail,
        },
        { onConflict: 'id', ignoreDuplicates: true }
      );
      if (seedErr) throw toDbError(seedErr);
      return { ...DEFAULT_POLICY };
    }
    const row = data as {
      require_institutional_mfa: boolean;
      allow_self_registration: boolean;
      enforce_orcid_for_publish: boolean;
      default_data_residency: string;
      admin_claimed: boolean;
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

  const row = getSqliteDb()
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

export async function tryClaimInitialAdminPolicy(email: string): Promise<boolean> {
  const normalized = email.trim().toLowerCase();
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('admin_policy')
      .update({ admin_claimed: true, claimed_admin_email: normalized })
      .eq('id', 1)
      .eq('admin_claimed', false)
      .select('id');
    if (error) throw toDbError(error);
    return Array.isArray(data) && data.length === 1;
  }

  const res = getSqliteDb()
    .prepare(
      `UPDATE admin_policy
       SET admin_claimed = 1, claimed_admin_email = ?
       WHERE id = 1 AND admin_claimed = 0`
    )
    .run(normalized);
  return Number(res.changes) === 1;
}

export async function releaseInitialAdminPolicyClaim(
  email: string
): Promise<void> {
  const normalized = email.trim().toLowerCase();
  const sb = getSupabaseClient();
  if (sb) {
    const { error } = await sb
      .from('admin_policy')
      .update({ admin_claimed: false, claimed_admin_email: null })
      .eq('id', 1)
      .eq('claimed_admin_email', normalized);
    if (error) throw toDbError(error);
    return;
  }

  getSqliteDb()
    .prepare(
      `UPDATE admin_policy
       SET admin_claimed = 0, claimed_admin_email = NULL
       WHERE id = 1 AND claimed_admin_email = ?`
    )
    .run(normalized);
}

export async function saveAdminPolicy(
  updates: Partial<AdminPolicySettings>
): Promise<AdminPolicySettings> {
  const sb = getSupabaseClient();
  if (sb) {
    const patch: Record<string, unknown> = {};
    if (typeof updates.requireInstitutionalMfa === 'boolean') {
      patch.require_institutional_mfa = updates.requireInstitutionalMfa;
    }
    if (typeof updates.allowSelfRegistration === 'boolean') {
      patch.allow_self_registration = updates.allowSelfRegistration;
    }
    if (typeof updates.enforceOrcidForPublish === 'boolean') {
      patch.enforce_orcid_for_publish = updates.enforceOrcidForPublish;
    }
    if (
      typeof updates.defaultDataResidency === 'string' &&
      updates.defaultDataResidency.trim()
    ) {
      patch.default_data_residency = updates.defaultDataResidency.trim();
    }
    if (typeof updates.adminClaimed === 'boolean') {
      patch.admin_claimed = updates.adminClaimed;
    }
    if (updates.claimedAdminEmail !== undefined) {
      patch.claimed_admin_email = updates.claimedAdminEmail;
    }
    if (Object.keys(patch).length > 0) {
      const { error } = await sb.from('admin_policy').update(patch).eq('id', 1);
      if (error) throw toDbError(error);
    }
    return getAdminPolicy();
  }

  const current = await getAdminPolicy();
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

  getSqliteDb()
    .prepare(
      `UPDATE admin_policy SET
        require_institutional_mfa = ?,
        allow_self_registration = ?,
        enforce_orcid_for_publish = ?,
        default_data_residency = ?,
        admin_claimed = ?,
        claimed_admin_email = ?
      WHERE id = 1`
    )
    .run(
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

export async function listUserDossiers(
  userId: string
): Promise<ResearchDossier[]> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('dossiers')
      .select('data_json')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(30);
    if (error) throw toDbError(error);
    return ((data || []) as Array<{ data_json: unknown }>)
      .map((r) => parseJsonColumn<ResearchDossier>(r.data_json))
      .filter((d): d is ResearchDossier => Boolean(d));
  }

  const rows = getSqliteDb()
    .prepare(
      'SELECT data_json FROM dossiers WHERE user_id = ? ORDER BY updated_at DESC LIMIT 30'
    )
    .all(userId) as Array<{ data_json: string }>;
  return rows
    .map((r) => parseJsonColumn<ResearchDossier>(r.data_json))
    .filter((d): d is ResearchDossier => Boolean(d));
}

export async function upsertUserDossier(
  userId: string,
  dossier: ResearchDossier
): Promise<boolean> {
  const now = new Date().toISOString();
  const createdAt = toValidIsoTimestamp(dossier.createdAt, now);
  const methodology = dossier.methodology || 'deep_research';
  const status = dossier.status || 'completed';
  const sb = getSupabaseClient();
  if (sb) {
    const updatePayload = {
      question: dossier.question,
      methodology,
      status,
      data_json: dossier,
      updated_at: now,
    };
    const { data: updated, error: updErr } = await sb
      .from('dossiers')
      .update(updatePayload)
      .eq('id', dossier.id)
      .eq('user_id', userId)
      .select('id');
    if (updErr) throw toDbError(updErr);
    if (Array.isArray(updated) && updated.length > 0) return true;

    const { error: insErr } = await sb.from('dossiers').insert({
      id: dossier.id,
      user_id: userId,
      question: dossier.question,
      methodology,
      status,
      data_json: dossier,
      created_at: createdAt,
      updated_at: now,
    });
    if (!insErr) return true;
    if (isUniqueConstraintError(insErr)) {
      const { data: retry, error: retryErr } = await sb
        .from('dossiers')
        .update(updatePayload)
        .eq('id', dossier.id)
        .eq('user_id', userId)
        .select('id');
      if (retryErr) throw toDbError(retryErr);
      return Array.isArray(retry) && retry.length > 0;
    }
    throw toDbError(insErr);
  }

  const db = getSqliteDb();
  const existing = db
    .prepare('SELECT user_id FROM dossiers WHERE id = ?')
    .get(dossier.id) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    return false;
  }
  if (existing) {
    db.prepare(
      `UPDATE dossiers
       SET question = ?, methodology = ?, status = ?, data_json = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      dossier.question,
      methodology,
      status,
      JSON.stringify(dossier),
      now,
      dossier.id,
      userId
    );
    return true;
  }
  db.prepare(
    `INSERT INTO dossiers (id, user_id, question, methodology, status, data_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    dossier.id,
    userId,
    dossier.question,
    methodology,
    status,
    JSON.stringify(dossier),
    createdAt,
    now
  );
  return true;
}

export async function deleteUserDossier(
  userId: string,
  dossierId: string
): Promise<boolean> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('dossiers')
      .delete()
      .eq('id', dossierId)
      .eq('user_id', userId)
      .select('id');
    if (error) throw toDbError(error);
    return Array.isArray(data) && data.length > 0;
  }

  const res = getSqliteDb()
    .prepare('DELETE FROM dossiers WHERE id = ? AND user_id = ?')
    .run(dossierId, userId);
  return Number(res.changes) > 0;
}

export async function listUserDocuments(
  userId: string
): Promise<LibraryDocument[]> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('library_documents')
      .select('data_json')
      .eq('user_id', userId)
      .order('uploaded_at', { ascending: false })
      .limit(50);
    if (error) throw toDbError(error);
    return ((data || []) as Array<{ data_json: unknown }>)
      .map((r) => parseJsonColumn<LibraryDocument>(r.data_json))
      .filter((d): d is LibraryDocument => Boolean(d));
  }

  const rows = getSqliteDb()
    .prepare(
      'SELECT data_json FROM library_documents WHERE user_id = ? ORDER BY uploaded_at DESC LIMIT 50'
    )
    .all(userId) as Array<{ data_json: string }>;
  return rows
    .map((r) => parseJsonColumn<LibraryDocument>(r.data_json))
    .filter((d): d is LibraryDocument => Boolean(d));
}

export async function upsertUserDocument(
  userId: string,
  doc: LibraryDocument
): Promise<boolean> {
  const now = new Date().toISOString();
  const uploadedAt = toValidIsoTimestamp(doc.uploadedAt, now);
  const collection = doc.collection || 'Institutional Repository';
  const sb = getSupabaseClient();
  if (sb) {
    const updatePayload = {
      title: doc.title,
      collection,
      data_json: doc,
    };
    const { data: updated, error: updErr } = await sb
      .from('library_documents')
      .update(updatePayload)
      .eq('id', doc.id)
      .eq('user_id', userId)
      .select('id');
    if (updErr) throw toDbError(updErr);
    if (Array.isArray(updated) && updated.length > 0) return true;

    const { error: insErr } = await sb.from('library_documents').insert({
      id: doc.id,
      user_id: userId,
      title: doc.title,
      collection,
      data_json: doc,
      uploaded_at: uploadedAt,
    });
    if (!insErr) return true;
    if (isUniqueConstraintError(insErr)) {
      const { data: retry, error: retryErr } = await sb
        .from('library_documents')
        .update(updatePayload)
        .eq('id', doc.id)
        .eq('user_id', userId)
        .select('id');
      if (retryErr) throw toDbError(retryErr);
      return Array.isArray(retry) && retry.length > 0;
    }
    throw toDbError(insErr);
  }

  const db = getSqliteDb();
  const existing = db
    .prepare('SELECT user_id FROM library_documents WHERE id = ?')
    .get(doc.id) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    return false;
  }
  if (existing) {
    db.prepare(
      `UPDATE library_documents
       SET title = ?, collection = ?, data_json = ?
       WHERE id = ? AND user_id = ?`
    ).run(doc.title, collection, JSON.stringify(doc), doc.id, userId);
    return true;
  }
  db.prepare(
    `INSERT INTO library_documents (id, user_id, title, collection, data_json, uploaded_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(doc.id, userId, doc.title, collection, JSON.stringify(doc), uploadedAt);
  return true;
}

export async function deleteUserDocument(
  userId: string,
  docId: string
): Promise<boolean> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('library_documents')
      .delete()
      .eq('id', docId)
      .eq('user_id', userId)
      .select('id');
    if (error) throw toDbError(error);
    return Array.isArray(data) && data.length > 0;
  }

  const res = getSqliteDb()
    .prepare('DELETE FROM library_documents WHERE id = ? AND user_id = ?')
    .run(docId, userId);
  return Number(res.changes) > 0;
}

export async function listUserDatasets(
  userId: string
): Promise<DatasetRecord[]> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('datasets')
      .select('data_json')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) throw toDbError(error);
    return ((data || []) as Array<{ data_json: unknown }>)
      .map((r) => parseJsonColumn<DatasetRecord>(r.data_json))
      .filter((d): d is DatasetRecord => Boolean(d));
  }

  const rows = getSqliteDb()
    .prepare(
      'SELECT data_json FROM datasets WHERE user_id = ? ORDER BY created_at DESC LIMIT 20'
    )
    .all(userId) as Array<{ data_json: string }>;
  return rows
    .map((r) => parseJsonColumn<DatasetRecord>(r.data_json))
    .filter((d): d is DatasetRecord => Boolean(d));
}

export async function upsertUserDataset(
  userId: string,
  ds: DatasetRecord
): Promise<boolean> {
  const now = new Date().toISOString();
  const createdAt = toValidIsoTimestamp(ds.createdAt, now);
  const sb = getSupabaseClient();
  if (sb) {
    const updatePayload = {
      name: ds.name,
      data_json: ds,
    };
    const { data: updated, error: updErr } = await sb
      .from('datasets')
      .update(updatePayload)
      .eq('id', ds.id)
      .eq('user_id', userId)
      .select('id');
    if (updErr) throw toDbError(updErr);
    if (Array.isArray(updated) && updated.length > 0) return true;

    const { error: insErr } = await sb.from('datasets').insert({
      id: ds.id,
      user_id: userId,
      name: ds.name,
      data_json: ds,
      created_at: createdAt,
    });
    if (!insErr) return true;
    if (isUniqueConstraintError(insErr)) {
      const { data: retry, error: retryErr } = await sb
        .from('datasets')
        .update(updatePayload)
        .eq('id', ds.id)
        .eq('user_id', userId)
        .select('id');
      if (retryErr) throw toDbError(retryErr);
      return Array.isArray(retry) && retry.length > 0;
    }
    throw toDbError(insErr);
  }

  const db = getSqliteDb();
  const existing = db
    .prepare('SELECT user_id FROM datasets WHERE id = ?')
    .get(ds.id) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    return false;
  }
  if (existing) {
    db.prepare(
      `UPDATE datasets
       SET name = ?, data_json = ?
       WHERE id = ? AND user_id = ?`
    ).run(ds.name, JSON.stringify(ds), ds.id, userId);
    return true;
  }
  db.prepare(
    `INSERT INTO datasets (id, user_id, name, data_json, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(ds.id, userId, ds.name, JSON.stringify(ds), createdAt);
  return true;
}

export async function deleteUserDataset(
  userId: string,
  dsId: string
): Promise<boolean> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('datasets')
      .delete()
      .eq('id', dsId)
      .eq('user_id', userId)
      .select('id');
    if (error) throw toDbError(error);
    return Array.isArray(data) && data.length > 0;
  }

  const res = getSqliteDb()
    .prepare('DELETE FROM datasets WHERE id = ? AND user_id = ?')
    .run(dsId, userId);
  return Number(res.changes) > 0;
}

// --- Institution SSO Directories ---

export async function listInstitutionDirectories(): Promise<
  InstitutionSsoDirectory[]
> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('institution_directories')
      .select('domain, name, country, protocol')
      .order('name', { ascending: true });
    if (error) throw toDbError(error);
    return ((data || []) as Array<{
      domain: string;
      name: string;
      country: string;
      protocol: string;
    }>).map((r) => ({
      domain: r.domain,
      name: r.name,
      country: r.country,
      protocol: r.protocol === 'OIDC' ? 'OIDC' : 'SAML 2.0',
    }));
  }

  const rows = getSqliteDb()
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

export async function upsertInstitutionDirectory(
  entry: InstitutionSsoDirectory
): Promise<InstitutionSsoDirectory[]> {
  const domain = entry.domain.trim().toLowerCase();
  const name = entry.name.trim();
  const country = entry.country.trim();
  const protocol = entry.protocol === 'OIDC' ? 'OIDC' : 'SAML 2.0';
  const sb = getSupabaseClient();
  if (sb) {
    const { error } = await sb.from('institution_directories').upsert(
      {
        domain,
        name,
        country,
        protocol,
        created_at: new Date().toISOString(),
      },
      { onConflict: 'domain' }
    );
    if (error) throw toDbError(error);
    return listInstitutionDirectories();
  }

  getSqliteDb()
    .prepare(
      `INSERT INTO institution_directories (domain, name, country, protocol, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(domain) DO UPDATE SET
         name = excluded.name,
         country = excluded.country,
         protocol = excluded.protocol`
    )
    .run(domain, name, country, protocol, new Date().toISOString());
  return listInstitutionDirectories();
}

export async function deleteInstitutionDirectory(domain: string): Promise<{
  deleted: boolean;
  directories: InstitutionSsoDirectory[];
}> {
  const normalized = domain.trim().toLowerCase();
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('institution_directories')
      .delete()
      .eq('domain', normalized)
      .select('domain');
    if (error) throw toDbError(error);
    return {
      deleted: Array.isArray(data) && data.length > 0,
      directories: await listInstitutionDirectories(),
    };
  }

  const res = getSqliteDb()
    .prepare('DELETE FROM institution_directories WHERE domain = ?')
    .run(normalized);
  return {
    deleted: Number(res.changes) > 0,
    directories: await listInstitutionDirectories(),
  };
}

// --- Token Transactions & Atomic Wallet Operations ---

export async function insertTokenTransactionRow(
  tx: TokenTransaction
): Promise<void> {
  const sb = getSupabaseClient();
  if (sb) {
    const { error } = await sb.from('token_transactions').insert({
      id: tx.id,
      user_id: tx.userId,
      kind: tx.kind,
      tokens_delta: tx.tokensDelta,
      balance_after: tx.balanceAfter,
      amount_usd_cents: tx.amountUsdCents ?? null,
      reference_id: tx.referenceId ?? null,
      description: tx.description,
      created_at: tx.createdAt,
    });
    if (error) throw toDbError(error);
    return;
  }

  getSqliteDb()
    .prepare(
      `INSERT INTO token_transactions (
        id, user_id, kind, tokens_delta, balance_after,
        amount_usd_cents, reference_id, description, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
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

export async function listTokenTransactionsForUser(
  userId: string,
  limit = 50
): Promise<TokenTransaction[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('token_transactions')
      .select(
        'id, user_id, kind, tokens_delta, balance_after, amount_usd_cents, reference_id, description, created_at'
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(safeLimit);
    if (error) throw toDbError(error);
    return ((data || []) as TokenTxRow[]).map(mapTokenTxRow);
  }

  const rows = getSqliteDb()
    .prepare(
      `SELECT id, user_id, kind, tokens_delta, balance_after,
              amount_usd_cents, reference_id, description, created_at
       FROM token_transactions
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(userId, safeLimit) as unknown as TokenTxRow[];
  return rows.map(mapTokenTxRow);
}

export async function getTokenTransactionById(
  id: string
): Promise<TokenTransaction | null> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('token_transactions')
      .select(
        'id, user_id, kind, tokens_delta, balance_after, amount_usd_cents, reference_id, description, created_at'
      )
      .eq('id', id)
      .maybeSingle();
    if (error) throw toDbError(error);
    return data ? mapTokenTxRow(data as TokenTxRow) : null;
  }

  const r = getSqliteDb()
    .prepare(
      `SELECT id, user_id, kind, tokens_delta, balance_after,
              amount_usd_cents, reference_id, description, created_at
       FROM token_transactions
       WHERE id = ?`
    )
    .get(id) as TokenTxRow | undefined;
  return r ? mapTokenTxRow(r) : null;
}

export async function chargeResearchTokensInDb(params: {
  userId: string;
  cost: number;
  referenceId: string;
  description: string;
}): Promise<{
  exempt: boolean;
  tokenCost: number;
  tokenBalance: number;
  transactionId: string | null;
}> {
  const boundedCost = Math.max(10, Math.min(100, Math.round(params.cost)));
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb.rpc('charge_research_tokens', {
      p_user_id: params.userId,
      p_cost: boundedCost,
      p_reference_id: params.referenceId,
      p_description: params.description,
    });
    if (error) throw toDbError(error);
    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          exempt: boolean;
          token_cost: number | string;
          token_balance: number | string;
          transaction_id: string | null;
        }
      | undefined;
    if (!row) {
      throw new DatabaseError('Token charge function returned no result.');
    }
    return {
      exempt: Boolean(row.exempt),
      tokenCost: Number(row.token_cost ?? 0),
      tokenBalance: Number(row.token_balance ?? 0),
      transactionId: row.transaction_id ?? null,
    };
  }

  const db = getSqliteDb();
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare('SELECT access_tier, token_balance FROM users WHERE id = ?')
      .get(params.userId) as
      | { access_tier: string; token_balance: number }
      | undefined;
    if (!row) {
      db.exec('ROLLBACK');
      throw new DatabaseError('Account not found.');
    }
    if (row.access_tier === 'administrator') {
      db.exec('COMMIT');
      return {
        exempt: true,
        tokenCost: 0,
        tokenBalance: 0,
        transactionId: null,
      };
    }

    const currentBalance = Number(row.token_balance ?? 0);
    const actualCharge = Math.min(currentBalance, boundedCost);
    const nextBalance = Math.max(0, currentBalance - actualCharge);
    const txId = `tok_spend_${crypto.randomBytes(6).toString('hex')}`;

    db.prepare('UPDATE users SET token_balance = ? WHERE id = ?').run(
      nextBalance,
      params.userId
    );
    db.prepare(
      `INSERT INTO token_transactions (
        id, user_id, kind, tokens_delta, balance_after,
        amount_usd_cents, reference_id, description, created_at
      ) VALUES (?, ?, 'research_spend', ?, ?, NULL, ?, ?, ?)`
    ).run(
      txId,
      params.userId,
      -actualCharge,
      nextBalance,
      params.referenceId,
      params.description,
      now
    );

    db.exec('COMMIT');
    return {
      exempt: false,
      tokenCost: actualCharge,
      tokenBalance: nextBalance,
      transactionId: txId,
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

// --- Stripe Checkout Orders ---

export async function insertStripeCheckoutOrder(
  order: StripeCheckoutOrderRecord
): Promise<void> {
  const sb = getSupabaseClient();
  if (sb) {
    const { error } = await sb.from('stripe_checkout_orders').insert({
      stripe_session_id: order.stripeSessionId,
      user_id: order.userId,
      millions: order.millions,
      tokens_amount: order.tokensAmount,
      amount_usd_cents: order.amountUsdCents,
      currency: order.currency,
      status: order.status,
      payment_intent_id: order.paymentIntentId ?? null,
      created_at: order.createdAt,
      fulfilled_at: order.fulfilledAt ?? null,
    });
    if (error) throw toDbError(error);
    return;
  }

  getSqliteDb()
    .prepare(
      `INSERT INTO stripe_checkout_orders (
        stripe_session_id, user_id, millions, tokens_amount, amount_usd_cents,
        currency, status, payment_intent_id, created_at, fulfilled_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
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

export async function getStripeCheckoutOrder(
  stripeSessionId: string
): Promise<StripeCheckoutOrderRecord | null> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('stripe_checkout_orders')
      .select(
        'stripe_session_id, user_id, millions, tokens_amount, amount_usd_cents, currency, status, payment_intent_id, created_at, fulfilled_at'
      )
      .eq('stripe_session_id', stripeSessionId)
      .maybeSingle();
    if (error) throw toDbError(error);
    return data ? mapStripeOrderRow(data as StripeOrderRow) : null;
  }

  const r = getSqliteDb()
    .prepare(
      `SELECT stripe_session_id, user_id, millions, tokens_amount, amount_usd_cents,
              currency, status, payment_intent_id, created_at, fulfilled_at
       FROM stripe_checkout_orders
       WHERE stripe_session_id = ?`
    )
    .get(stripeSessionId) as StripeOrderRow | undefined;
  return r ? mapStripeOrderRow(r) : null;
}

export async function markStripeCheckoutOrderFulfilled(params: {
  stripeSessionId: string;
  paymentIntentId: string | null;
  fulfilledAt: string;
}): Promise<boolean> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb
      .from('stripe_checkout_orders')
      .update({
        status: 'fulfilled',
        payment_intent_id: params.paymentIntentId ?? null,
        fulfilled_at: params.fulfilledAt,
      })
      .eq('stripe_session_id', params.stripeSessionId)
      .eq('status', 'pending')
      .select('stripe_session_id');
    if (error) throw toDbError(error);
    return Array.isArray(data) && data.length === 1;
  }

  const res = getSqliteDb()
    .prepare(
      `UPDATE stripe_checkout_orders
       SET status = 'fulfilled', payment_intent_id = ?, fulfilled_at = ?
       WHERE stripe_session_id = ? AND status = 'pending'`
    )
    .run(params.paymentIntentId ?? null, params.fulfilledAt, params.stripeSessionId);
  return Number(res.changes) === 1;
}

export async function markStripeCheckoutOrderStatusIfPending(
  stripeSessionId: string,
  status: 'expired' | 'failed'
): Promise<void> {
  const sb = getSupabaseClient();
  if (sb) {
    const { error } = await sb
      .from('stripe_checkout_orders')
      .update({ status })
      .eq('stripe_session_id', stripeSessionId)
      .eq('status', 'pending');
    if (error) throw toDbError(error);
    return;
  }

  getSqliteDb()
    .prepare(
      `UPDATE stripe_checkout_orders
       SET status = ?
       WHERE stripe_session_id = ? AND status = 'pending'`
    )
    .run(status, stripeSessionId);
}

export async function fulfillStripeOrderInDb(params: {
  stripeSessionId: string;
  userId: string;
  paymentIntentId: string | null;
  amountTotalCents: number;
  currency: string;
  paymentStatus: string;
  transactionId: string;
}): Promise<
  | {
      alreadyFulfilled: boolean;
      tokenBalance: number;
      transaction: TokenTransaction | null;
    }
  | { error: string; status: number }
> {
  if (params.paymentStatus !== 'paid') {
    return { error: 'Payment has not completed yet.', status: 409 };
  }

  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb.rpc('fulfill_stripe_checkout_order', {
      p_stripe_session_id: params.stripeSessionId,
      p_user_id: params.userId,
      p_payment_intent_id: params.paymentIntentId ?? null,
      p_amount_total_cents: Math.trunc(params.amountTotalCents),
      p_currency: params.currency.toLowerCase(),
    });
    if (error) {
      const msg = error.message || '';
      if (msg.includes('Checkout session not found')) {
        return { error: 'Checkout session not found.', status: 404 };
      }
      if (msg.includes('does not match account')) {
        return { error: 'Checkout session does not match account.', status: 403 };
      }
      if (msg.includes('Account not found')) {
        return { error: 'Account not found.', status: 404 };
      }
      if (msg.includes('Checkout order is already')) {
        return { error: msg, status: 409 };
      }
      if (msg.includes('amount or currency did not match')) {
        return {
          error: 'Verified Stripe payment amount or currency did not match order.',
          status: 400,
        };
      }
      if (msg.includes('exceed wallet limit')) {
        return {
          error: 'Crediting tokens would exceed wallet limit.',
          status: 400,
        };
      }
      throw toDbError(error);
    }

    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          already_fulfilled: boolean;
          token_balance: number | string;
          transaction_id: string | null;
        }
      | undefined;
    if (!row) {
      throw new DatabaseError('Stripe fulfillment function returned no result.');
    }

    const transaction = row.transaction_id
      ? await getTokenTransactionById(row.transaction_id)
      : null;
    return {
      alreadyFulfilled: Boolean(row.already_fulfilled),
      tokenBalance: Number(row.token_balance ?? 0),
      transaction,
    };
  }

  const db = getSqliteDb();
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  let committed = false;
  try {
    const orderRow = db
      .prepare(
        `SELECT stripe_session_id, user_id, millions, tokens_amount, amount_usd_cents,
                currency, status, payment_intent_id, created_at, fulfilled_at
         FROM stripe_checkout_orders
         WHERE stripe_session_id = ?`
      )
      .get(params.stripeSessionId) as StripeOrderRow | undefined;
    if (!orderRow) {
      db.exec('ROLLBACK');
      return { error: 'Checkout session not found.', status: 404 };
    }
    const order = mapStripeOrderRow(orderRow);

    if (order.userId !== params.userId) {
      db.exec('ROLLBACK');
      return { error: 'Checkout session does not match account.', status: 403 };
    }

    const userRow = db
      .prepare('SELECT token_balance FROM users WHERE id = ?')
      .get(order.userId) as { token_balance: number } | undefined;
    if (!userRow) {
      db.exec('ROLLBACK');
      return { error: 'Account not found.', status: 404 };
    }
    const currentBalance = Number(userRow.token_balance ?? 0);

    if (order.status === 'fulfilled') {
      const existingTxRow = db
        .prepare(
          `SELECT id, user_id, kind, tokens_delta, balance_after,
                  amount_usd_cents, reference_id, description, created_at
           FROM token_transactions
           WHERE id = ?`
        )
        .get(params.transactionId) as TokenTxRow | undefined;
      db.exec('COMMIT');
      committed = true;
      return {
        alreadyFulfilled: true,
        tokenBalance: currentBalance,
        transaction: existingTxRow ? mapTokenTxRow(existingTxRow) : null,
      };
    }

    if (
      params.currency.toLowerCase() !== order.currency.toLowerCase() ||
      params.amountTotalCents !== order.amountUsdCents
    ) {
      db.exec('ROLLBACK');
      return {
        error: 'Verified Stripe payment amount or currency did not match order.',
        status: 400,
      };
    }

    if (order.status !== 'pending') {
      db.exec('ROLLBACK');
      return { error: `Checkout order is already ${order.status}.`, status: 409 };
    }

    const nextBalance = currentBalance + order.tokensAmount;
    if (!Number.isSafeInteger(nextBalance)) {
      db.exec('ROLLBACK');
      return {
        error: 'Crediting tokens would exceed wallet limit.',
        status: 400,
      };
    }

    db.prepare('UPDATE users SET token_balance = ? WHERE id = ?').run(
      nextBalance,
      order.userId
    );

    const tx: TokenTransaction = {
      id: params.transactionId,
      userId: order.userId,
      kind: 'purchase',
      tokensDelta: order.tokensAmount,
      balanceAfter: nextBalance,
      amountUsdCents: order.amountUsdCents,
      referenceId: params.paymentIntentId || order.stripeSessionId,
      description: `Purchased ${order.millions.toLocaleString()}M tokens via Stripe ($${(
        order.amountUsdCents / 100
      ).toFixed(2)} USD)`,
      createdAt: now,
    };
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

    const upd = db
      .prepare(
        `UPDATE stripe_checkout_orders
         SET status = 'fulfilled', payment_intent_id = ?, fulfilled_at = ?
         WHERE stripe_session_id = ? AND status = 'pending'`
      )
      .run(params.paymentIntentId ?? null, now, order.stripeSessionId);
    if (Number(upd.changes) !== 1) {
      db.exec('ROLLBACK');
      return { error: 'Checkout order could not be finalized.', status: 409 };
    }

    db.exec('COMMIT');
    committed = true;
    return {
      alreadyFulfilled: false,
      tokenBalance: nextBalance,
      transaction: tx,
    };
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
