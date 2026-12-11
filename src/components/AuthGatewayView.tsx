import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  KeyRound,
  Loader2,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { AFRICAN_COUNTRIES } from '../data/africanCountries';
import type {
  AuthAccessTier,
  InstitutionSsoDirectory,
  ResearchInterestOption,
  ResearchRoleOption,
  UserProfile,
} from '../types/research';
import { ResearchNetworkCanvas } from './ResearchNetworkCanvas';

interface AuthGatewayViewProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
  initialUserForOnboarding?: { token: string; user: UserProfile } | null;
}

const ROLE_OPTIONS: ResearchRoleOption[] = [
  'Academic researcher',
  'University student',
  'Research professional',
  'Policy analyst',
  'Government official',
  'Corporate R&D professional',
  'Institutional administrator',
];

const INTEREST_OPTIONS: ResearchInterestOption[] = [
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

const COUNTRY_CHOICES = [
  ...AFRICAN_COUNTRIES.map((c) => c.name),
  'United Kingdom',
  'United States',
  'Germany',
  'France',
  'Portugal',
  'Canada',
  'Brazil',
  'India',
  'Japan',
  'Singapore',
  'Other',
];

const REMEMBERED_EMAIL_KEY = 'research_os_remembered_email_v1';

export const AuthGatewayView: React.FC<AuthGatewayViewProps> = ({
  onAuthenticated,
  initialUserForOnboarding = null,
}) => {
  const [gatewayMode, setGatewayMode] = useState<
    'login' | 'signup' | 'forgot' | 'mfa' | 'sso_prompt' | 'onboarding'
  >(initialUserForOnboarding ? 'onboarding' : 'login');

  const [accessTier, setAccessTier] = useState<AuthAccessTier>('individual');
  const [adminConfigured, setAdminConfigured] = useState(false);
  const [adminClaimed, setAdminClaimed] = useState(false);
  const [directories, setDirectories] = useState<InstitutionSsoDirectory[]>([]);

  // Login form state
  const [email, setEmail] = useState(() => {
    try {
      return localStorage.getItem(REMEMBERED_EMAIL_KEY) || '';
    } catch {
      return '';
    }
  });
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(() => {
    try {
      return Boolean(localStorage.getItem(REMEMBERED_EMAIL_KEY));
    } catch {
      return false;
    }
  });
  const [instDomain, setInstDomain] = useState('uct.ac.za');

  // Admin first-run claim state
  const [claimName, setClaimName] = useState('');
  const [claimEmail, setClaimEmail] = useState('');
  const [claimOrg, setClaimOrg] = useState('');
  const [claimPassword, setClaimPassword] = useState('');

  // Sign-up form state
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regCountry, setRegCountry] = useState('Kenya');
  const [regOrganisation, setRegOrganisation] = useState('');
  const [regRole, setRegRole] = useState<ResearchRoleOption>('Academic researcher');
  const [regOrcid, setRegOrcid] = useState('');
  const [regOrcidName, setRegOrcidName] = useState('');
  const [orcidVerifying, setOrcidVerifying] = useState(false);

  // Federated identity modal/subpanel state
  const [ssoProvider, setSsoProvider] = useState<
    'google' | 'microsoft' | 'institutional_sso' | 'orcid'
  >('institutional_sso');
  const [ssoEmail, setSsoEmail] = useState('');
  const [ssoName, setSsoName] = useState('');
  const [ssoOrg, setSsoOrg] = useState('');
  const [ssoOrcid, setSsoOrcid] = useState('');
  const [ssoOrcidVerifiedName, setSsoOrcidVerifiedName] = useState('');

  // MFA challenge state
  const [mfaChallengeId, setMfaChallengeId] = useState('');
  const [mfaPreviewCode, setMfaPreviewCode] = useState('');
  const [mfaCodeInput, setMfaCodeInput] = useState('');

  // Forgot password state
  const [resetEmail, setResetEmail] = useState('');
  const [resetTokenInput, setResetTokenInput] = useState('');
  const [resetPreviewToken, setResetPreviewToken] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetNotice, setResetNotice] = useState('');

  // Onboarding state
  const [pendingToken, setPendingToken] = useState(
    initialUserForOnboarding?.token || ''
  );
  const [pendingUser, setPendingUser] = useState<UserProfile | null>(
    initialUserForOnboarding?.user || null
  );
  const [onboardRole, setOnboardRole] = useState<ResearchRoleOption>(
    initialUserForOnboarding?.user.role || 'Academic researcher'
  );
  const [onboardInterests, setOnboardInterests] = useState<
    ResearchInterestOption[]
  >(
    initialUserForOnboarding?.user.interests?.length
      ? initialUserForOnboarding.user.interests
      : ['Artificial Intelligence', 'Public Policy']
  );

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/auth/status')
      .then((r) => r.json())
      .then((data) => {
        setAdminConfigured(Boolean(data.adminConfigured));
        setAdminClaimed(Boolean(data.adminClaimed));
        if (Array.isArray(data.institutionDirectories)) {
          setDirectories(data.institutionDirectories);
          if (data.institutionDirectories[0]?.domain) {
            setInstDomain(data.institutionDirectories[0].domain);
          }
        }
      })
      .catch(() => {
        // fallback silently
      });
  }, []);

  const handleSessionEstablished = (token: string, user: UserProfile) => {
    if (!user.onboardingCompleted) {
      setPendingToken(token);
      setPendingUser(user);
      setOnboardRole(user.role);
      setOnboardInterests(
        user.interests.length > 0
          ? user.interests
          : ['Artificial Intelligence', 'Public Policy']
      );
      setGatewayMode('onboarding');
      return;
    }
    onAuthenticated(token, user);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (rememberMe && email.trim()) {
        localStorage.setItem(REMEMBERED_EMAIL_KEY, email.trim());
      } else {
        localStorage.removeItem(REMEMBERED_EMAIL_KEY);
      }
    } catch {
      // ignore storage failure
    }

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          password,
          accessTier,
          organisationDomain:
            accessTier === 'institutional' ? instDomain : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Authentication failed.');

      if (data.mfaRequired) {
        setMfaChallengeId(data.challengeId);
        setMfaPreviewCode(data.previewCode || '');
        setMfaCodeInput('');
        setGatewayMode('mfa');
        return;
      }

      handleSessionEstablished(data.token, data.user);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/admin/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: claimName.trim(),
          email: claimEmail.trim(),
          organisation: claimOrg.trim() || 'Institutional Governance',
          password: claimPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Administrator setup failed.');
      setAdminClaimed(true);
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOrcid = async (
    targetOrcid: string,
    onVerified: (cleaned: string, name: string) => void
  ) => {
    setOrcidVerifying(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/orcid/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orcidId: targetOrcid.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ORCID lookup failed.');
      onVerified(data.orcidId, data.verifiedName);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to verify ORCID iD.'
      );
    } finally {
      setOrcidVerifying(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: regName.trim(),
          email: regEmail.trim(),
          password: regPassword,
          country: regCountry,
          organisation: regOrganisation.trim(),
          role: regRole,
          orcidId: regOrcid.trim() || undefined,
          orcidVerifiedName: regOrcidName || undefined,
          accessTier: accessTier === 'institutional' ? 'institutional' : 'individual',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Registration failed.');
      handleSessionEstablished(data.token, data.user);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/mfa/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: mfaChallengeId,
          code: mfaCodeInput.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'MFA verification failed.');
      handleSessionEstablished(data.token, data.user);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'MFA verification failed.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSsoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/sso', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: ssoProvider,
          email: ssoEmail.trim() || undefined,
          fullName: ssoName.trim() || undefined,
          organisation: ssoOrg.trim() || undefined,
          domain: ssoProvider === 'institutional_sso' ? instDomain : undefined,
          orcidId: ssoProvider === 'orcid' ? ssoOrcid.trim() : undefined,
          orcidVerifiedName:
            ssoProvider === 'orcid' ? ssoOrcidVerifiedName : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Federated sign-in failed.');
      handleSessionEstablished(data.token, data.user);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Federated sign-in failed.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setResetNotice('');
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: resetEmail.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reset request failed.');
      setResetNotice(data.message);
      if (data.previewResetToken) {
        setResetPreviewToken(data.previewResetToken);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Reset request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: resetTokenInput.trim(),
          newPassword: resetNewPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Password reset failed.');
      setResetNotice('Password updated. You may now sign in.');
      setResetTokenInput('');
      setResetNewPassword('');
      setResetPreviewToken('');
      setGatewayMode('login');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleInterest = (interest: ResearchInterestOption) => {
    setOnboardInterests((prev) =>
      prev.includes(interest)
        ? prev.filter((item) => item !== interest)
        : [...prev, interest]
    );
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingToken || !pendingUser) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pendingToken}`,
        },
        body: JSON.stringify({
          role: onboardRole,
          interests: onboardInterests,
          onboardingCompleted: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save profile.');
      onAuthenticated(pendingToken, data.user);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not save profile.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const openSsoPrompt = (
    provider: 'google' | 'microsoft' | 'institutional_sso' | 'orcid'
  ) => {
    setErrorMsg(null);
    setSsoProvider(provider);
    setGatewayMode('sso_prompt');
  };

  return (
    <div className="min-h-screen w-full flex flex-col lg:flex-row bg-[#F5F6F8] text-[#101D32]">
      {/* Left Panel (~55%): Midnight Navy Brand & Research Network Identity */}
      <section className="relative lg:w-[55%] min-h-[380px] lg:min-h-screen bg-[#101D32] text-[#F5F6F8] flex flex-col justify-between p-8 sm:p-12 lg:p-16 overflow-hidden">
        <ResearchNetworkCanvas />

        <div className="relative z-10 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <span className="text-lg font-bold tracking-tight text-[#F5F6F8] whitespace-nowrap">
              Research OS
            </span>
            <span className="text-xs text-[#D5B46B] tracking-widest uppercase font-medium whitespace-nowrap">
              Research Intelligence
            </span>
          </div>
        </div>

        <div className="relative z-10 my-auto py-12 max-w-2xl space-y-6">
          <h1 className="font-serif-editorial text-3xl sm:text-4xl lg:text-[2.75rem] font-normal leading-[1.15] tracking-tight text-[#F5F6F8] text-balance">
            Research begins with a question. Discovery begins with intelligence.
          </h1>
          <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
            An integrated AI research environment designed to help researchers,
            universities and institutions discover knowledge, verify evidence
            and accelerate scientific progress.
          </p>
        </div>

        <div className="relative z-10 pt-4">
          <p className="text-[11px] tracking-[0.18em] uppercase text-[#D5B46B]/90 font-medium">
            GLOBAL RESEARCH INTELLIGENCE · EVIDENCE-DRIVEN AI · INSTITUTIONAL KNOWLEDGE
          </p>
        </div>
      </section>

      {/* Right Panel (~45%): Clean Academic White Authentication & Onboarding */}
      <section className="lg:w-[45%] min-h-screen bg-[#F5F6F8] text-[#101D32] flex flex-col justify-between px-6 py-10 sm:px-12 lg:px-16">
        <div className="flex items-center justify-between gap-4">
          <span className="text-xs font-semibold tracking-[0.14em] uppercase text-[#4776A8] whitespace-nowrap">
            Research Intelligence · Secure Access
          </span>

          {(gatewayMode === 'login' || gatewayMode === 'signup') && (
            <div className="flex items-center gap-4 text-xs">
              {(
                [
                  { id: 'individual', label: 'Individual' },
                  { id: 'institutional', label: 'Institutional' },
                  { id: 'administrator', label: 'Administrator' },
                ] as const
              ).map((tier) => (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => {
                    setAccessTier(tier.id);
                    setErrorMsg(null);
                  }}
                  className={`pb-1 transition-colors whitespace-nowrap shrink-0 ${
                    accessTier === tier.id
                      ? 'text-[#101D32] font-semibold border-b-2 border-[#D5B46B]'
                      : 'text-slate-500 hover:text-[#101D32]'
                  }`}
                >
                  {tier.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="w-full max-w-md mx-auto my-auto py-8 space-y-7">
          {errorMsg && (
            <div
              role="alert"
              className="text-xs font-medium text-red-700 bg-red-50/80 px-4 py-3 rounded-lg"
            >
              {errorMsg}
            </div>
          )}

          {resetNotice && (
            <div className="text-xs font-medium text-[#101D32] bg-white px-4 py-3 rounded-lg">
              {resetNotice}
            </div>
          )}

          {/* ONBOARDING VIEW */}
          {gatewayMode === 'onboarding' && pendingUser && (
            <form onSubmit={handleCompleteOnboarding} className="space-y-7">
              <div className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-[0.14em] text-[#4776A8]">
                  Onboarding
                </div>
                <h2 className="font-serif-editorial text-3xl font-semibold tracking-tight text-[#101D32]">
                  Set up your research profile
                </h2>
                <p className="text-sm text-slate-600">
                  Help us configure your research environment,{' '}
                  <span className="font-medium text-[#101D32]">
                    {pendingUser.fullName}
                  </span>
                  .
                </p>
              </div>

              <div className="space-y-3">
                <label className="block text-xs font-semibold text-[#101D32]">
                  What best describes your role?
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {ROLE_OPTIONS.map((roleOpt) => {
                    const selected = onboardRole === roleOpt;
                    return (
                      <button
                        key={roleOpt}
                        type="button"
                        onClick={() => setOnboardRole(roleOpt)}
                        className={`text-left px-3.5 py-2.5 rounded-lg text-xs font-medium transition-colors flex items-center justify-between gap-2 ${
                          selected
                            ? 'bg-[#101D32] text-[#F5F6F8]'
                            : 'bg-white text-[#101D32] hover:bg-slate-100'
                        }`}
                      >
                        <span>{roleOpt}</span>
                        {selected && (
                          <Check className="w-3.5 h-3.5 text-[#D5B46B] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3">
                <label className="block text-xs font-semibold text-[#101D32]">
                  What are your primary research interests?
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {INTEREST_OPTIONS.map((interest) => {
                    const checked = onboardInterests.includes(interest);
                    return (
                      <label
                        key={interest}
                        className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-white text-xs text-[#101D32] cursor-pointer hover:bg-slate-100/80 transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleInterest(interest)}
                          className="accent-[#101D32]"
                        />
                        <span>{interest}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#F5F6F8] bg-[#101D32] hover:bg-[#192b49] disabled:opacity-50 rounded-lg transition-colors"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    Continue
                    <ArrowRight className="w-4 h-4 text-[#D5B46B]" />
                  </>
                )}
              </button>
            </form>
          )}

          {/* MFA CHALLENGE VIEW */}
          {gatewayMode === 'mfa' && (
            <form onSubmit={handleMfaVerify} className="space-y-6">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-[#4776A8]">
                  <ShieldCheck className="w-4 h-4" />
                  Multi-Factor Verification
                </div>
                <h2 className="font-serif-editorial text-3xl font-semibold text-[#101D32]">
                  Verify your session.
                </h2>
                <p className="text-sm text-slate-600">
                  Enter the 6-digit verification code issued for{' '}
                  <span className="font-medium text-[#101D32]">{email}</span>.
                </p>
              </div>

              {mfaPreviewCode && (
                <div className="bg-white px-4 py-3 rounded-lg text-xs text-slate-600">
                  Verification code (preview challenge):{' '}
                  <span className="font-mono-tabular font-semibold text-[#101D32]">
                    {mfaPreviewCode}
                  </span>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  6-digit verification code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={mfaCodeInput}
                  onChange={(e) => setMfaCodeInput(e.target.value)}
                  placeholder="000000"
                  className="w-full bg-white px-4 py-3 rounded-lg text-sm font-mono-tabular tracking-[0.35em] text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                />
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="submit"
                  disabled={submitting || mfaCodeInput.trim().length < 6}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#F5F6F8] bg-[#101D32] hover:bg-[#192b49] disabled:opacity-50 rounded-lg transition-colors"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    'Verify & Enter Workspace'
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGatewayMode('login');
                    setErrorMsg(null);
                  }}
                  className="px-4 py-3 text-xs font-medium text-slate-600 hover:text-[#101D32]"
                >
                  Back
                </button>
              </div>
            </form>
          )}

          {/* FORGOT PASSWORD VIEW */}
          {gatewayMode === 'forgot' && (
            <div className="space-y-6">
              <div className="space-y-2">
                <h2 className="font-serif-editorial text-3xl font-semibold text-[#101D32]">
                  Recover access.
                </h2>
                <p className="text-sm text-slate-600">
                  Request a verification token for your institutional or researcher account.
                </p>
              </div>

              <form onSubmit={handleRequestReset} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">
                    Registered email address
                  </label>
                  <input
                    type="email"
                    required
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="researcher@institution.org"
                    className="w-full bg-white px-4 py-3 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full px-5 py-2.5 text-sm font-semibold text-[#F5F6F8] bg-[#101D32] hover:bg-[#192b49] rounded-lg"
                >
                  Send Recovery Token
                </button>
              </form>

              {resetPreviewToken && (
                <form onSubmit={handleCompleteReset} className="space-y-3 pt-2">
                  <div className="bg-white px-4 py-2.5 rounded-lg text-xs text-slate-600">
                    Recovery token (preview):{' '}
                    <span className="font-mono-tabular font-semibold text-[#101D32]">
                      {resetPreviewToken}
                    </span>
                  </div>
                  <input
                    type="text"
                    required
                    value={resetTokenInput}
                    onChange={(e) => setResetTokenInput(e.target.value)}
                    placeholder="Paste recovery token"
                    className="w-full bg-white px-4 py-2.5 rounded-lg text-xs font-mono-tabular text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    placeholder="New password (minimum 8 characters)"
                    className="w-full bg-white px-4 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full px-5 py-2.5 text-sm font-semibold text-white bg-[#4776A8] hover:bg-[#3a6593] rounded-lg"
                  >
                    Reset Password
                  </button>
                </form>
              )}

              <button
                type="button"
                onClick={() => {
                  setGatewayMode('login');
                  setErrorMsg(null);
                  setResetNotice('');
                }}
                className="text-xs font-medium text-[#4776A8] hover:underline"
              >
                Return to sign in
              </button>
            </div>
          )}

          {/* FEDERATED SSO / ORCID IDENTITY PROMPT */}
          {gatewayMode === 'sso_prompt' && (
            <form onSubmit={handleSsoSubmit} className="space-y-5">
              <div className="space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[#4776A8]">
                  {ssoProvider === 'institutional_sso'
                    ? 'Institutional Single Sign-On'
                    : ssoProvider === 'orcid'
                      ? 'ORCID Academic Identity'
                      : ssoProvider === 'google'
                        ? 'Google Workspace Identity'
                        : 'Microsoft Entra Institutional Identity'}
                </div>
                <h2 className="font-serif-editorial text-2xl font-semibold text-[#101D32]">
                  {ssoProvider === 'orcid'
                    ? 'Connect with ORCID iD.'
                    : ssoProvider === 'institutional_sso'
                      ? 'Select your institution.'
                      : 'Confirm research identity.'}
                </h2>
              </div>

              {ssoProvider === 'institutional_sso' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Authorised institution directory
                    </label>
                    <select
                      value={instDomain}
                      onChange={(e) => setInstDomain(e.target.value)}
                      className="w-full bg-white px-3.5 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                    >
                      {directories.map((dir) => (
                        <option key={dir.domain} value={dir.domain}>
                          {dir.name} ({dir.domain}) — {dir.protocol}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Institutional email address
                    </label>
                    <input
                      type="email"
                      value={ssoEmail}
                      onChange={(e) => setSsoEmail(e.target.value)}
                      placeholder={`researcher@${instDomain}`}
                      className="w-full bg-white px-3.5 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                    />
                  </div>
                </div>
              )}

              {ssoProvider === 'orcid' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      ORCID iD (16-digit scholar identifier)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required
                        value={ssoOrcid}
                        onChange={(e) => setSsoOrcid(e.target.value)}
                        placeholder="0000-0002-1825-0097"
                        className="flex-1 bg-white px-3.5 py-2.5 rounded-lg text-sm font-mono-tabular text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                      />
                      <button
                        type="button"
                        disabled={orcidVerifying || !ssoOrcid.trim()}
                        onClick={() =>
                          handleVerifyOrcid(ssoOrcid, (cleaned, name) => {
                            setSsoOrcid(cleaned);
                            setSsoOrcidVerifiedName(name);
                            setSsoName(name);
                          })
                        }
                        className="px-3.5 py-2 text-xs font-semibold text-[#101D32] bg-white hover:bg-slate-100 rounded-lg whitespace-nowrap"
                      >
                        {orcidVerifying ? 'Checking...' : 'Verify Registry'}
                      </button>
                    </div>
                  </div>
                  {ssoOrcidVerifiedName && (
                    <div className="flex items-center gap-2 text-xs text-emerald-700 font-medium">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      Verified ORCID Scholar: {ssoOrcidVerifiedName}
                    </div>
                  )}
                </div>
              )}

              {(ssoProvider === 'google' || ssoProvider === 'microsoft') && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Full name
                    </label>
                    <input
                      type="text"
                      required
                      value={ssoName}
                      onChange={(e) => setSsoName(e.target.value)}
                      placeholder="Dr. Amina Mensah"
                      className="w-full bg-white px-3.5 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Account email
                    </label>
                    <input
                      type="email"
                      required
                      value={ssoEmail}
                      onChange={(e) => setSsoEmail(e.target.value)}
                      placeholder="amina.mensah@university.edu"
                      className="w-full bg-white px-3.5 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Organisation
                    </label>
                    <input
                      type="text"
                      value={ssoOrg}
                      onChange={(e) => setSsoOrg(e.target.value)}
                      placeholder="University / Research Institute"
                      className="w-full bg-white px-3.5 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center gap-3 pt-1">
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#F5F6F8] bg-[#101D32] hover:bg-[#192b49] disabled:opacity-50 rounded-lg transition-colors"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    'Continue to Workspace'
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGatewayMode('login');
                    setErrorMsg(null);
                  }}
                  className="px-4 py-3 text-xs font-medium text-slate-600 hover:text-[#101D32]"
                >
                  Back
                </button>
              </div>
            </form>
          )}

          {/* SIGN-UP VIEW */}
          {gatewayMode === 'signup' && (
            <form onSubmit={handleRegister} className="space-y-4">
              <div className="space-y-1.5">
                <h2 className="font-serif-editorial text-3xl font-semibold tracking-tight text-[#101D32]">
                  Create your research workspace.
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Join a new generation of researchers using artificial intelligence
                  to explore knowledge, generate insights and advance discovery.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Full name
                  </label>
                  <input
                    type="text"
                    required
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="Dr. Kwame Boateng"
                    className="w-full bg-white px-3.5 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Work or academic email
                  </label>
                  <input
                    type="email"
                    required
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="k.boateng@ug.edu.gh"
                    className="w-full bg-white px-3.5 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full bg-white px-3.5 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Country
                  </label>
                  <select
                    value={regCountry}
                    onChange={(e) => setRegCountry(e.target.value)}
                    className="w-full bg-white px-3 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                  >
                    {COUNTRY_CHOICES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Professional role
                  </label>
                  <select
                    value={regRole}
                    onChange={(e) =>
                      setRegRole(e.target.value as ResearchRoleOption)
                    }
                    className="w-full bg-white px-3 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                  >
                    {ROLE_OPTIONS.filter(
                      (r) => r !== 'Institutional administrator'
                    ).map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Organisation / Institution
                  </label>
                  <input
                    type="text"
                    required
                    value={regOrganisation}
                    onChange={(e) => setRegOrganisation(e.target.value)}
                    placeholder="University, Ministry, or R&D Institute"
                    className="w-full bg-white px-3.5 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    ORCID iD (optional academic verification)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={regOrcid}
                      onChange={(e) => setRegOrcid(e.target.value)}
                      placeholder="0000-0000-0000-0000"
                      className="flex-1 bg-white px-3.5 py-2 rounded-lg text-xs font-mono-tabular text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                    />
                    {regOrcid.trim().length > 0 && (
                      <button
                        type="button"
                        disabled={orcidVerifying}
                        onClick={() =>
                          handleVerifyOrcid(regOrcid, (cleaned, name) => {
                            setRegOrcid(cleaned);
                            setRegOrcidName(name);
                          })
                        }
                        className="px-3 py-2 text-xs font-semibold text-[#4776A8] bg-white hover:bg-slate-100 rounded-lg whitespace-nowrap"
                      >
                        {orcidVerifying ? 'Checking...' : 'Verify'}
                      </button>
                    )}
                  </div>
                  {regOrcidName && (
                    <div className="text-[11px] text-emerald-700 mt-1">
                      Verified ORCID: {regOrcidName}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#F5F6F8] bg-[#101D32] hover:bg-[#192b49] disabled:opacity-50 rounded-lg transition-colors"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  'Create Research Workspace'
                )}
              </button>

              <div className="text-center text-xs text-slate-600 pt-1">
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setGatewayMode('login');
                    setErrorMsg(null);
                  }}
                  className="font-semibold text-[#4776A8] hover:underline"
                >
                  Sign in
                </button>
              </div>
            </form>
          )}

          {/* LOGIN VIEW (INDIVIDUAL / INSTITUTIONAL / ADMINISTRATOR) */}
          {gatewayMode === 'login' && (
            <>
              {accessTier === 'administrator' &&
              !adminConfigured &&
              !adminClaimed ? (
                <form onSubmit={handleClaimAdmin} className="space-y-5">
                  <div className="space-y-2">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-[#4776A8]">
                      <KeyRound className="w-3.5 h-3.5" />
                      Initial Administrator Setup
                    </div>
                    <h2 className="font-serif-editorial text-3xl font-semibold text-[#101D32]">
                      Claim Governance Access.
                    </h2>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      Establish the primary administrator credential for institutional
                      dashboards, user permissions, and infrastructure controls.
                    </p>
                  </div>

                  <div className="space-y-3.5">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Administrator name
                      </label>
                      <input
                        type="text"
                        required
                        value={claimName}
                        onChange={(e) => setClaimName(e.target.value)}
                        placeholder="Prof. Thabo Ndlovu"
                        className="w-full bg-white px-4 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Institutional email
                      </label>
                      <input
                        type="email"
                        required
                        value={claimEmail}
                        onChange={(e) => setClaimEmail(e.target.value)}
                        placeholder="admin@institution.ac.za"
                        className="w-full bg-white px-4 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Organisation
                      </label>
                      <input
                        type="text"
                        required
                        value={claimOrg}
                        onChange={(e) => setClaimOrg(e.target.value)}
                        placeholder="Research Council / University"
                        className="w-full bg-white px-4 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Administrator password (min. 8 characters)
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={claimPassword}
                        onChange={(e) => setClaimPassword(e.target.value)}
                        placeholder="Create secure password"
                        className="w-full bg-white px-4 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#F5F6F8] bg-[#101D32] hover:bg-[#192b49] disabled:opacity-50 rounded-lg transition-colors"
                  >
                    {submitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      'Claim & Open Admin Console'
                    )}
                  </button>
                </form>
              ) : (
                <div className="space-y-6">
                  <div className="space-y-2">
                    <h2 className="font-serif-editorial text-3xl font-semibold tracking-tight text-[#101D32]">
                      {accessTier === 'institutional'
                        ? 'Institutional access.'
                        : accessTier === 'administrator'
                          ? 'Governance console.'
                          : 'Welcome back.'}
                    </h2>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {accessTier === 'institutional'
                        ? 'Sign in through your university or organisation environment to restore shared projects.'
                        : accessTier === 'administrator'
                          ? 'Secure access to institutional dashboards, user management, and infrastructure controls.'
                          : 'Continue your research journey. Access your workspace and ongoing discoveries.'}
                    </p>
                  </div>

                  <form onSubmit={handleLogin} className="space-y-4">
                    {accessTier === 'institutional' && directories.length > 0 && (
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1.5">
                          Organisation environment
                        </label>
                        <select
                          value={instDomain}
                          onChange={(e) => setInstDomain(e.target.value)}
                          className="w-full bg-white px-3.5 py-2.5 rounded-lg text-sm text-[#101D32] focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                        >
                          {directories.map((dir) => (
                            <option key={dir.domain} value={dir.domain}>
                              {dir.name} ({dir.domain})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1.5">
                        Email address
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={
                          accessTier === 'institutional'
                            ? `scholar@${instDomain}`
                            : 'researcher@institution.org'
                        }
                        className="w-full bg-white px-4 py-3 rounded-lg text-sm text-[#101D32] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-medium text-slate-600">
                          {accessTier === 'administrator' && adminConfigured
                            ? 'Password or Admin Passcode'
                            : 'Password'}
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setResetEmail(email);
                            setGatewayMode('forgot');
                            setErrorMsg(null);
                          }}
                          className="text-xs font-medium text-[#4776A8] hover:underline"
                        >
                          Forgot password?
                        </button>
                      </div>
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter password"
                        className="w-full bg-white px-4 py-3 rounded-lg text-sm text-[#101D32] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#4776A8]"
                      />
                    </div>

                    <div className="flex items-center justify-between text-xs">
                      <label className="inline-flex items-center gap-2 text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="accent-[#101D32]"
                        />
                        <span>Remember me</span>
                      </label>
                      {accessTier === 'institutional' && (
                        <span className="text-[#4776A8] font-medium">
                          SAML 2.0 / OIDC Ready
                        </span>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#F5F6F8] bg-[#101D32] hover:bg-[#192b49] disabled:opacity-50 rounded-lg transition-colors"
                    >
                      {submitting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        'Sign in'
                      )}
                    </button>
                  </form>

                  {accessTier !== 'administrator' && (
                    <>
                      <div className="flex items-center gap-3">
                        <div className="h-px flex-1 bg-slate-300/70" />
                        <span className="text-[11px] font-medium tracking-[0.14em] uppercase text-slate-400">
                          OR CONTINUE WITH
                        </span>
                        <div className="h-px flex-1 bg-slate-300/70" />
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <button
                          type="button"
                          onClick={() => openSsoPrompt('google')}
                          className="px-3.5 py-2.5 bg-white hover:bg-slate-100 text-[#101D32] font-medium rounded-lg transition-colors whitespace-nowrap"
                        >
                          Continue with Google
                        </button>
                        <button
                          type="button"
                          onClick={() => openSsoPrompt('institutional_sso')}
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-white hover:bg-slate-100 text-[#101D32] font-medium rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Building2 className="w-3.5 h-3.5 text-[#4776A8]" />
                          Institutional SSO
                        </button>
                        <button
                          type="button"
                          onClick={() => openSsoPrompt('microsoft')}
                          className="px-3.5 py-2.5 bg-white hover:bg-slate-100 text-[#101D32] font-medium rounded-lg transition-colors whitespace-nowrap"
                        >
                          Microsoft Account
                        </button>
                        <button
                          type="button"
                          onClick={() => openSsoPrompt('orcid')}
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-white hover:bg-slate-100 text-[#101D32] font-medium rounded-lg transition-colors whitespace-nowrap"
                        >
                          <UserCheck className="w-3.5 h-3.5 text-[#D5B46B]" />
                          ORCID iD
                        </button>
                      </div>

                      <div className="text-center text-xs text-slate-600 pt-1">
                        New to the platform?{' '}
                        <button
                          type="button"
                          onClick={() => {
                            setGatewayMode('signup');
                            setErrorMsg(null);
                          }}
                          className="font-semibold text-[#4776A8] hover:underline"
                        >
                          Create an account
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <footer className="text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
          <span>Secure access · Privacy-first research environment</span>
          <span className="font-mono-tabular text-slate-400">
            Research OS Identity
          </span>
        </footer>
      </section>
    </div>
  );
};
