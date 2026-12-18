import React, { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  Loader2,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AuthAccessTier,
  InstitutionSsoDirectory,
  PlatformPolicyState,
  ResearchRoleOption,
  UserProfile,
} from '../types/research';
import { apiFetch } from '../utils/api';

interface AdminConsoleViewProps {
  currentUser: UserProfile;
  onPolicyUpdated?: (policy: PlatformPolicyState) => void;
  onCurrentUserUpdated?: (user: UserProfile) => void;
}

interface AdminOverviewData {
  users: UserProfile[];
  policy: {
    requireInstitutionalMfa: boolean;
    allowSelfRegistration: boolean;
    enforceOrcidForPublish: boolean;
    defaultDataResidency: string;
  };
  institutionDirectories: InstitutionSsoDirectory[];
  stats: {
    totalUsers: number;
    institutionalUsers: number;
    administrators: number;
    mfaEnforcedUsers: number;
    orcidLinkedUsers: number;
  };
  configuration?: {
    publicOrigin: string;
    stripeWebhookUrl: string;
    stripeConfigured: boolean;
    stripeWebhookConfigured: boolean;
    stripeMode: 'live' | 'test' | null;
    sessionSecretConfigured: boolean;
    emailConfigured: boolean;
    emailFrom?: string;
    orcidOauthConfigured: boolean;
    orcidAuthorizeUrl?: string;
    orcidTokenUrl?: string;
    orcidCallbackUrl?: string;
    institutionalSsoConfigured: boolean;
    oryAuthorizeUrl?: string;
    oryTokenUrl?: string;
    oryCallbackUrl?: string;
    supabaseConfigured?: boolean;
    databaseMode: string;
    schemaReady?: boolean;
    geminiConfigured?: boolean;
    aiPrimaryProvider?: 'deepseek' | 'gemini' | 'none';
    deepseekConfigured?: boolean;
    deepseekKeyCount?: number;
    deepseekStatus?: 'unconfigured' | 'active' | 'no_balance' | 'invalid' | 'unreachable';
    deepseekModel?: string;
  };
}

const ROLES: ResearchRoleOption[] = [
  'Academic researcher',
  'University student',
  'Research professional',
  'Policy analyst',
  'Government official',
  'Corporate R&D professional',
  'Institutional administrator',
];

export const AdminConsoleView: React.FC<AdminConsoleViewProps> = ({
  currentUser,
  onPolicyUpdated,
  onCurrentUserUpdated,
}) => {
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const [newDirDomain, setNewDirDomain] = useState('');
  const [newDirName, setNewDirName] = useState('');
  const [newDirCountry, setNewDirCountry] = useState('');
  const [newDirProtocol, setNewDirProtocol] = useState<'SAML 2.0' | 'OIDC'>('SAML 2.0');
  const [dirBusy, setDirBusy] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [testEmailStatus, setTestEmailStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const handleCopyUrl = async (url: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setCopiedUrl(url);
        window.setTimeout(() => {
          setCopiedUrl((prev) => (prev === url ? null : prev));
        }, 2000);
      }
    } catch {
      // ignore clipboard restrictions inside iframe
    }
  };

  const loadOverview = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/admin/overview');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load admin overview.');
      setData(json);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load governance overview.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  const handleSendTestEmail = async () => {
    if (sendingTestEmail) return;
    setSendingTestEmail(true);
    setTestEmailStatus(null);
    try {
      const res = await apiFetch('/api/admin/email/test', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Test email delivery failed.');
      }
      setTestEmailStatus({
        ok: true,
        message: json.message || `Test email sent to ${currentUser.email}.`,
      });
    } catch (err) {
      setTestEmailStatus({
        ok: false,
        message:
          err instanceof Error ? err.message : 'Test email delivery failed.',
      });
    } finally {
      setSendingTestEmail(false);
    }
  };

  const handleUpdateUser = async (
    targetId: string,
    updates: {
      accessTier?: AuthAccessTier;
      role?: ResearchRoleOption;
      mfaEnabled?: boolean;
    }
  ) => {
    setSavingId(targetId);
    setError(null);
    try {
      const res = await apiFetch(
        `/api/admin/users/${encodeURIComponent(targetId)}/access`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updates),
        }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Role update failed.');
      if (json.user && json.user.id === currentUser.id) {
        onCurrentUserUpdated?.(json.user);
      }
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Role update failed.');
    } finally {
      setSavingId(null);
    }
  };

  const handleUpdatePolicy = async (
    updates: Partial<AdminOverviewData['policy']>
  ) => {
    setError(null);
    try {
      const res = await apiFetch('/api/admin/policy', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Policy update failed.');
      setData((prev) => (prev ? { ...prev, policy: json.policy } : prev));
      if (json.policy) onPolicyUpdated?.(json.policy);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Policy update failed.');
    }
  };

  const handleAddDirectory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDirDomain.trim() || !newDirName.trim() || !newDirCountry.trim()) return;
    setDirBusy(true);
    setError(null);
    try {
      const res = await apiFetch('/api/admin/directories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domain: newDirDomain.trim(),
          name: newDirName.trim(),
          country: newDirCountry.trim(),
          protocol: newDirProtocol,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to add directory.');
      setData((prev) =>
        prev
          ? { ...prev, institutionDirectories: json.institutionDirectories }
          : prev
      );
      setNewDirDomain('');
      setNewDirName('');
      setNewDirCountry('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add directory.');
    } finally {
      setDirBusy(false);
    }
  };

  const handleDeleteDirectory = async (domain: string) => {
    setDirBusy(true);
    setError(null);
    try {
      const res = await apiFetch(
        `/api/admin/directories/${encodeURIComponent(domain)}`,
        { method: 'DELETE' }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to remove directory.');
      setData((prev) =>
        prev
          ? { ...prev, institutionDirectories: json.institutionDirectories }
          : prev
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to remove directory.'
      );
    } finally {
      setDirBusy(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="py-16 text-center space-y-3">
        <Loader2 className="w-6 h-6 animate-spin text-blue-700 dark:text-blue-400 mx-auto" />
        <p className="text-xs text-slate-500">
          Loading institutional governance & access directory...
        </p>
      </div>
    );
  }

  return (
    <div className="w-full space-y-12">
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Institutional Administration & Governance
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Signed in as {currentUser.fullName} · {currentUser.organisation} · Role-based access, SSO federation, and infrastructure controls.
          </p>
        </div>

        <button
          type="button"
          onClick={loadOverview}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Directory
        </button>
      </section>

      {error && (
        <div role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      {data && (
        <>
          <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-8">
            <div>
              <div className="text-xs text-slate-400">Registered Researchers</div>
              <div className="text-2xl font-semibold font-mono-tabular">
                {data.stats.totalUsers}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Institutional Accounts</div>
              <div className="text-2xl font-semibold font-mono-tabular">
                {data.stats.institutionalUsers}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Administrators</div>
              <div className="text-2xl font-semibold font-mono-tabular">
                {data.stats.administrators}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">MFA Protected</div>
              <div className="text-2xl font-semibold font-mono-tabular text-emerald-700 dark:text-emerald-400">
                {data.stats.mfaEnforcedUsers}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">ORCID Linked</div>
              <div className="text-2xl font-semibold font-mono-tabular">
                {data.stats.orcidLinkedUsers}
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-12 items-start">
            <div className="xl:col-span-8 space-y-12">
              <section className="space-y-4">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Identity & Role-Based Access Directory
                </h2>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="text-left py-2.5 pr-4 font-semibold">
                        Researcher
                      </th>
                      <th className="text-left py-2.5 pr-4 font-semibold">
                        Organisation
                      </th>
                      <th className="text-left py-2.5 pr-4 font-semibold">
                        Access Tier
                      </th>
                      <th className="text-left py-2.5 pr-4 font-semibold">
                        Role
                      </th>
                      <th className="text-right py-2.5 pr-4 font-semibold">
                        Tokens
                      </th>
                      <th className="text-right py-2.5 font-semibold">MFA</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.users.map((u) => (
                      <tr
                        key={u.id}
                        className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40"
                      >
                        <td className="py-3 pr-4">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {u.fullName}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-slate-400">
                            {u.email}
                            {u.orcidId ? ` · ORCID ${u.orcidId}` : ''}
                          </div>
                        </td>
                        <td className="py-3 pr-4 text-slate-600 dark:text-slate-300">
                          <div>{u.organisation}</div>
                          <div className="text-[11px] text-slate-400">
                            {u.country}
                          </div>
                        </td>
                        <td className="py-3 pr-4">
                          <select
                            disabled={savingId === u.id}
                            value={u.accessTier}
                            onChange={(e) =>
                              handleUpdateUser(u.id, {
                                accessTier: e.target.value as AuthAccessTier,
                              })
                            }
                            className="rounded-md bg-slate-100/70 dark:bg-slate-900/60 px-2.5 py-1 text-xs text-slate-800 dark:text-slate-200 focus:outline-none"
                          >
                            <option value="individual">Individual</option>
                            <option value="institutional">Institutional</option>
                            <option value="administrator">Administrator</option>
                          </select>
                        </td>
                        <td className="py-3 pr-4">
                          <select
                            disabled={savingId === u.id}
                            value={u.role}
                            onChange={(e) =>
                              handleUpdateUser(u.id, {
                                role: e.target.value as ResearchRoleOption,
                              })
                            }
                            className="rounded-md bg-slate-100/70 dark:bg-slate-900/60 px-2.5 py-1 text-xs text-slate-800 dark:text-slate-200 focus:outline-none"
                          >
                            {ROLES.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3 pr-4 text-right font-mono-tabular text-slate-600 dark:text-slate-300">
                          {u.accessTier === 'administrator'
                            ? 'Exempt'
                            : (u.tokenBalance ?? 0).toLocaleString()}
                        </td>
                        <td className="py-3 text-right">
                          {u.accessTier === 'administrator' ? (
                            <span className="font-mono-tabular text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              Required
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={savingId === u.id}
                              onClick={() =>
                                handleUpdateUser(u.id, {
                                  mfaEnabled: !u.mfaEnabled,
                                })
                              }
                              className={`font-mono-tabular text-xs font-medium ${
                                u.mfaEnabled
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                              }`}
                            >
                              {u.mfaEnabled ? 'Enabled' : 'Off'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </section>

              {data.configuration && (
                <section className="pt-8 border-t border-slate-200/70 dark:border-slate-800/80 space-y-4">
                  <div className="flex items-center gap-2">
                    <Settings2 className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Platform &amp; Billing Configuration
                    </h2>
                  </div>

                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 text-xs">
                    <div>
                      <dt className="text-slate-400">Production Domain</dt>
                      <dd className="mt-0.5 font-mono-tabular text-slate-900 dark:text-slate-100 break-all">
                        {data.configuration.publicOrigin}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-slate-400">Stripe Webhook Endpoint</dt>
                      <dd className="mt-0.5 flex items-center gap-2 min-w-0">
                        <span className="font-mono-tabular text-slate-900 dark:text-slate-100 break-all">
                          {data.configuration.stripeWebhookUrl}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopyUrl(data.configuration!.stripeWebhookUrl)
                          }
                          aria-label="Copy Stripe webhook endpoint URL"
                          className="inline-flex items-center gap-1 shrink-0 text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:underline"
                        >
                          {copiedUrl === data.configuration.stripeWebhookUrl ? (
                            <>
                              <Check className="w-3 h-3" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              Copy
                            </>
                          )}
                        </button>
                      </dd>
                    </div>

                    <div>
                      <dt className="text-slate-400">Stripe Checkout</dt>
                      <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                        {data.configuration.stripeConfigured
                          ? data.configuration.stripeMode === 'live'
                            ? 'Live mode'
                            : 'Test mode'
                          : 'Not configured'}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-slate-400">Webhook Signing Secret</dt>
                      <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                        {data.configuration.stripeWebhookConfigured
                          ? 'Configured'
                          : 'Not set'}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-slate-400">Transactional Email</dt>
                      <dd className="mt-0.5 text-slate-700 dark:text-slate-300 space-y-1.5">
                        <div>
                          {data.configuration.emailConfigured
                            ? 'Configured'
                            : 'Not set — required for MFA and password reset'}
                        </div>
                        {data.configuration.emailFrom && (
                          <div className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400 break-all">
                            From: {data.configuration.emailFrom}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            disabled={
                              sendingTestEmail ||
                              !data.configuration.emailConfigured
                            }
                            onClick={handleSendTestEmail}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors"
                          >
                            {sendingTestEmail ? (
                              <>
                                <Loader2 className="w-3 h-3 animate-spin" />
                                Sending...
                              </>
                            ) : (
                              'Send Test Email'
                            )}
                          </button>
                        </div>
                        {testEmailStatus && (
                          <div
                            role={testEmailStatus.ok ? 'status' : 'alert'}
                            className={`text-[11px] leading-snug ${
                              testEmailStatus.ok
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {testEmailStatus.message}
                          </div>
                        )}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-slate-400">Session Signing Secret</dt>
                      <dd className="mt-0.5 text-slate-700 dark:text-slate-300">
                        {data.configuration.sessionSecretConfigured
                          ? 'Persistent'
                          : 'Ephemeral — resets on server restart'}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-slate-400">ORCID OAuth Sign-In</dt>
                      <dd className="mt-0.5 text-slate-700 dark:text-slate-300 space-y-1">
                        <div>
                          {data.configuration.orcidOauthConfigured
                            ? 'Configured'
                            : 'Optional — not set'}
                        </div>
                        {data.configuration.orcidAuthorizeUrl && (
                          <div className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400 break-all">
                            Authorize: {data.configuration.orcidAuthorizeUrl}
                          </div>
                        )}
                        {data.configuration.orcidTokenUrl && (
                          <div className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400 break-all">
                            Token: {data.configuration.orcidTokenUrl}
                          </div>
                        )}
                        {data.configuration.orcidCallbackUrl && (
                          <div className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400 break-all">
                            Callback: {data.configuration.orcidCallbackUrl}
                          </div>
                        )}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-slate-400">Institutional SSO (SAML / OIDC)</dt>
                      <dd className="mt-0.5 text-slate-700 dark:text-slate-300 space-y-1">
                        <div>
                          {data.configuration.institutionalSsoConfigured
                            ? 'Configured (Ory OIDC / SAML 2.0)'
                            : 'Not set — email and password active'}
                        </div>
                        {data.configuration.oryAuthorizeUrl && (
                          <div className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400 break-all">
                            Authorize: {data.configuration.oryAuthorizeUrl}
                          </div>
                        )}
                        {data.configuration.oryTokenUrl && (
                          <div className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400 break-all">
                            Token: {data.configuration.oryTokenUrl}
                          </div>
                        )}
                        {data.configuration.oryCallbackUrl && (
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400 break-all">
                              Callback: {data.configuration.oryCallbackUrl}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyUrl(data.configuration!.oryCallbackUrl!)
                              }
                              aria-label="Copy Institutional SSO callback URL"
                              className="inline-flex items-center gap-1 shrink-0 text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:underline"
                            >
                              {copiedUrl === data.configuration.oryCallbackUrl ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  Copy
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </dd>
                    </div>

                    <div className="sm:col-span-2">
                      <dt className="text-slate-400">AI Research Engine</dt>
                      <dd className="mt-0.5 text-slate-700 dark:text-slate-300">
                        {data.configuration.deepseekConfigured
                          ? `DeepSeek (${data.configuration.deepseekModel || 'deepseek-chat'}, ${data.configuration.deepseekKeyCount ?? 1} key${(data.configuration.deepseekKeyCount ?? 1) === 1 ? '' : 's'}, ${
                              data.configuration.deepseekStatus === 'active'
                                ? 'verified'
                                : data.configuration.deepseekStatus === 'no_balance'
                                  ? 'no balance — using Gemini fallback'
                                  : data.configuration.deepseekStatus === 'invalid'
                                    ? 'key rejected — using Gemini fallback'
                                    : 'unreachable — using Gemini fallback'
                            }) · Gemini for web search, PDFs & fallback`
                          : data.configuration.aiPrimaryProvider === 'gemini'
                            ? 'Gemini (default)'
                            : 'Not configured'}
                      </dd>
                    </div>

                    <div className="sm:col-span-2">
                      <dt className="text-slate-400">Data Storage</dt>
                      <dd className="mt-0.5 text-slate-700 dark:text-slate-300 space-y-1">
                        <div>
                          {data.configuration.databaseMode === 'supabase_postgres'
                            ? 'Supabase PostgreSQL (hosted)'
                            : data.configuration.databaseMode === 'local_sqlite'
                              ? 'Local SQLite — migrate to a hosted database before public launch'
                              : data.configuration.databaseMode}
                        </div>
                        {data.configuration.schemaReady === false && (
                          <div
                            role="alert"
                            className="text-[11px] text-amber-700 dark:text-amber-400"
                          >
                            Database migration pending: apply the SQL migrations in{' '}
                            <span className="font-mono-tabular">
                              supabase/migrations/
                            </span>{' '}
                            in Supabase SQL Editor to enable metering and paywall functions.
                          </div>
                        )}
                      </dd>
                    </div>
                  </dl>
                </section>
              )}
            </div>

            <aside className="xl:col-span-4 space-y-8">
              <section className="space-y-4">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Security & Compliance Controls
                  </h2>
                </div>

                <div className="space-y-3 text-xs">
                  <label className="flex items-start justify-between gap-4 cursor-pointer">
                    <span>
                      <span className="font-medium text-slate-900 dark:text-slate-100 block">
                        Require Institutional MFA
                      </span>
                      <span className="text-slate-500">
                        Enforce 6-digit verification challenge for institutional access. Send a test email first to confirm delivery before enforcing.
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={data.policy.requireInstitutionalMfa}
                      onChange={(e) =>
                        handleUpdatePolicy({
                          requireInstitutionalMfa: e.target.checked,
                        })
                      }
                      className="mt-1"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-4 cursor-pointer">
                    <span>
                      <span className="font-medium text-slate-900 dark:text-slate-100 block">
                        Allow Self-Registration
                      </span>
                      <span className="text-slate-500">
                        Permit new researcher workspace sign-up from gateway
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={data.policy.allowSelfRegistration}
                      onChange={(e) =>
                        handleUpdatePolicy({
                          allowSelfRegistration: e.target.checked,
                        })
                      }
                      className="mt-1"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-4 cursor-pointer">
                    <span>
                      <span className="font-medium text-slate-900 dark:text-slate-100 block">
                        Require ORCID for Publication Export
                      </span>
                      <span className="text-slate-500">
                        Attach verified ORCID scholar metadata on exports
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={data.policy.enforceOrcidForPublish}
                      onChange={(e) =>
                        handleUpdatePolicy({
                          enforceOrcidForPublish: e.target.checked,
                        })
                      }
                      className="mt-1"
                    />
                  </label>

                  <div className="pt-2 space-y-1">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      Data Residency
                    </div>
                    <div className="text-xs text-slate-700 dark:text-slate-300">
                      {data.policy.defaultDataResidency}
                    </div>
                    <p className="text-[11px] text-slate-500 leading-snug">
                      Managed by your Supabase and Cloud Run deployment region.
                    </p>
                  </div>
                </div>
              </section>

              <section className="space-y-4">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Authorised SSO Federation Directories
                  </h2>
                </div>
                <div className="space-y-2.5 text-xs">
                  {data.institutionDirectories.map((dir) => (
                    <div
                      key={dir.domain}
                      className="flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {dir.name}
                        </div>
                        <div className="font-mono-tabular text-[11px] text-slate-400">
                          {dir.domain} · {dir.country}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono-tabular text-[11px] text-blue-700 dark:text-blue-400">
                          {dir.protocol}
                        </span>
                        <button
                          type="button"
                          disabled={dirBusy}
                          onClick={() => handleDeleteDirectory(dir.domain)}
                          aria-label={`Remove ${dir.domain}`}
                          className="p-1 text-slate-400 hover:text-red-600 disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <form onSubmit={handleAddDirectory} className="space-y-2 pt-2 text-xs">
                  <div className="font-medium text-slate-600 dark:text-slate-300">
                    Register Federated Institution
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={newDirDomain}
                      onChange={(e) => setNewDirDomain(e.target.value)}
                      placeholder="Domain (e.g., mak.ac.ug)"
                      className="rounded-md bg-slate-100/70 dark:bg-slate-900/60 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                    />
                    <select
                      value={newDirProtocol}
                      onChange={(e) =>
                        setNewDirProtocol(
                          e.target.value === 'OIDC' ? 'OIDC' : 'SAML 2.0'
                        )
                      }
                      className="rounded-md bg-slate-100/70 dark:bg-slate-900/60 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                    >
                      <option value="SAML 2.0">SAML 2.0</option>
                      <option value="OIDC">OIDC</option>
                    </select>
                    <input
                      type="text"
                      required
                      value={newDirName}
                      onChange={(e) => setNewDirName(e.target.value)}
                      placeholder="Institution name"
                      className="rounded-md bg-slate-100/70 dark:bg-slate-900/60 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                    />
                    <input
                      type="text"
                      required
                      value={newDirCountry}
                      onChange={(e) => setNewDirCountry(e.target.value)}
                      placeholder="Country"
                      className="rounded-md bg-slate-100/70 dark:bg-slate-900/60 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={dirBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Federation Directory
                  </button>
                </form>
              </section>
            </aside>
          </div>
        </>
      )}
    </div>
  );
};
