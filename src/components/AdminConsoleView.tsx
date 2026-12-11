import React, { useEffect, useState } from 'react';
import {
  Building2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type {
  AuthAccessTier,
  InstitutionSsoDirectory,
  ResearchRoleOption,
  UserProfile,
} from '../types/research';

interface AdminConsoleViewProps {
  sessionToken: string;
  currentUser: UserProfile;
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
  sessionToken,
  currentUser,
}) => {
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const loadOverview = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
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
  }, [sessionToken]);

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
      const res = await fetch(`/api/admin/users/${targetId}/access`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify(updates),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Role update failed.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Role update failed.');
    } finally {
      setSavingId(null);
    }
  };

  const handleTogglePolicy = async (
    key:
      | 'requireInstitutionalMfa'
      | 'allowSelfRegistration'
      | 'enforceOrcidForPublish',
    val: boolean
  ) => {
    setError(null);
    try {
      const res = await fetch('/api/admin/policy', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ [key]: val }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Policy update failed.');
      setData((prev) => (prev ? { ...prev, policy: json.policy } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Policy update failed.');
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
            <section className="xl:col-span-8 space-y-4">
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
                        <td className="py-3 text-right">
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
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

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
                        Enforce 6-digit verification challenge for institutional access
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={data.policy.requireInstitutionalMfa}
                      onChange={(e) =>
                        handleTogglePolicy(
                          'requireInstitutionalMfa',
                          e.target.checked
                        )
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
                        handleTogglePolicy(
                          'allowSelfRegistration',
                          e.target.checked
                        )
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
                        handleTogglePolicy(
                          'enforceOrcidForPublish',
                          e.target.checked
                        )
                      }
                      className="mt-1"
                    />
                  </label>

                  <div className="pt-2 text-slate-500">
                    Data Residency:{' '}
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {data.policy.defaultDataResidency}
                    </span>
                  </div>
                </div>
              </section>

              <section className="space-y-3">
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
                      <div>
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {dir.name}
                        </div>
                        <div className="font-mono-tabular text-[11px] text-slate-400">
                          {dir.domain} · {dir.country}
                        </div>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-blue-700 dark:text-blue-400">
                        {dir.protocol}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </aside>
          </div>
        </>
      )}
    </div>
  );
};
