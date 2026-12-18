import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Coins,
  ExternalLink,
  Loader2,
  Lock,
  MailCheck,
  RefreshCw,
  X,
} from 'lucide-react';
import type { TokenTransaction, UserProfile } from '../types/research';
import {
  MAX_MILLIONS_PER_CHECKOUT,
  TOKENS_PER_PURCHASE_PACK,
  USD_PER_MILLION_TOKENS,
  WELCOME_FREE_TOKENS,
} from '../utils/tokenPricing';
import { apiFetch } from '../utils/api';

export interface CheckoutReturnState {
  status: 'success' | 'cancelled';
  sessionId?: string;
}

interface PendingCheckoutSession {
  sessionId: string;
  checkoutUrl: string;
  millions: number;
  tokensAdded: number;
  amountUsdCents: number;
}

interface TokenWalletModalProps {
  isOpen: boolean;
  currentUser: UserProfile;
  checkoutReturn?: CheckoutReturnState | null;
  onClearCheckoutReturn?: () => void;
  onClose: () => void;
  onBalanceUpdated: (nextBalance: number) => void;
  onUserUpdated?: (user: UserProfile) => void;
}

const PRESET_PACK_MILLIONS = [1, 5, 10, 50];

function isSafeStripeCheckoutUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === 'https:' && parsed.hostname === 'checkout.stripe.com'
    );
  } catch {
    return false;
  }
}

function isRunningInIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function formatUsdFromCents(cents: number): string {
  return (cents / 100).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const TokenWalletModal: React.FC<TokenWalletModalProps> = ({
  isOpen,
  currentUser,
  checkoutReturn = null,
  onClearCheckoutReturn,
  onClose,
  onBalanceUpdated,
  onUserUpdated,
}) => {
  const [balance, setBalance] = useState<number>(currentUser.tokenBalance || 0);
  const [welcomeBonusGranted, setWelcomeBonusGranted] = useState<boolean>(
    Boolean(currentUser.welcomeBonusGranted)
  );
  const [transactions, setTransactions] = useState<TokenTransaction[]>([]);
  const [loadingWallet, setLoadingWallet] = useState(false);
  const [stripeConfigured, setStripeConfigured] = useState<boolean | null>(null);
  const [stripeMode, setStripeMode] = useState<'live' | 'test' | null>(null);
  const [millionsInput, setMillionsInput] = useState<string>('1');
  const [creatingSession, setCreatingSession] = useState(false);
  const [verifyingSession, setVerifyingSession] = useState(false);
  const [sendingVerifyCode, setSendingVerifyCode] = useState(false);
  const [verifyingEmailCode, setVerifyingEmailCode] = useState(false);
  const [verifyCodeInput, setVerifyCodeInput] = useState('');
  const [verifyChallengeId, setVerifyChallengeId] = useState('');
  const [pendingCheckout, setPendingCheckout] =
    useState<PendingCheckoutSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [receiptNotice, setReceiptNotice] = useState<string | null>(null);

  const onBalanceUpdatedRef = useRef(onBalanceUpdated);
  onBalanceUpdatedRef.current = onBalanceUpdated;
  const onUserUpdatedRef = useRef(onUserUpdated);
  onUserUpdatedRef.current = onUserUpdated;
  const onClearCheckoutReturnRef = useRef(onClearCheckoutReturn);
  onClearCheckoutReturnRef.current = onClearCheckoutReturn;
  const openedExternalCheckoutRef = useRef(false);
  const verifyInFlightRef = useRef(false);

  const loadWallet = useCallback(async () => {
    if (!currentUser?.id) return;
    setLoadingWallet(true);
    try {
      const res = await apiFetch('/api/tokens/wallet');
      const json = (await res.json()) as {
        error?: string;
        tokenBalance?: number;
        welcomeBonusGranted?: boolean;
        transactions?: TokenTransaction[];
        stripe?: {
          configured?: boolean;
          mode?: 'live' | 'test' | null;
        };
      };
      if (!res.ok) {
        throw new Error(json.error || 'Unable to load token wallet.');
      }
      const nextBal = Number(json.tokenBalance ?? 0);
      setBalance(nextBal);
      if (typeof json.welcomeBonusGranted === 'boolean') {
        setWelcomeBonusGranted(json.welcomeBonusGranted);
      }
      setTransactions(Array.isArray(json.transactions) ? json.transactions : []);
      setStripeConfigured(Boolean(json.stripe?.configured));
      setStripeMode(json.stripe?.mode ?? null);
      onBalanceUpdatedRef.current(nextBal);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load wallet.');
    } finally {
      setLoadingWallet(false);
    }
  }, [currentUser?.id]);

  const verifyCheckoutSession = useCallback(
    async (sessionId: string, options?: { silentPending?: boolean }) => {
      if (!currentUser?.id || !sessionId || verifyInFlightRef.current) return;
      verifyInFlightRef.current = true;
      setVerifyingSession(true);
      if (!options?.silentPending) {
        setError(null);
        setInfoNotice(null);
      }

      try {
        const res = await apiFetch('/api/tokens/checkout-session/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId }),
        });
        const json = (await res.json()) as {
          error?: string;
          status?: 'fulfilled' | 'pending' | 'expired' | 'failed';
          tokenBalance?: number;
          transaction?: TokenTransaction | null;
        };
        if (!res.ok) {
          throw new Error(json.error || 'Unable to verify Stripe payment.');
        }

        if (json.status === 'fulfilled') {
          if (
            typeof json.tokenBalance === 'number' &&
            Number.isFinite(json.tokenBalance)
          ) {
            setBalance(json.tokenBalance);
            onBalanceUpdatedRef.current(json.tokenBalance);
          }
          setPendingCheckout(null);
          openedExternalCheckoutRef.current = false;
          setInfoNotice(null);
          setError(null);
          if (json.transaction) {
            const tx = json.transaction;
            setTransactions((prev) => [
              tx,
              ...prev.filter((item) => item.id !== tx.id),
            ]);
            setReceiptNotice(
              `Payment confirmed via Stripe. Credited ${tx.tokensDelta.toLocaleString()} tokens ($${formatUsdFromCents(
                tx.amountUsdCents || 0
              )} USD)${tx.referenceId ? ` · Ref ${tx.referenceId}` : ''}.`
            );
          } else {
            setReceiptNotice('Payment confirmed via Stripe. Your token balance has been updated.');
          }
          onClearCheckoutReturnRef.current?.();
          await loadWallet();
        } else if (json.status === 'expired' || json.status === 'failed') {
          setPendingCheckout(null);
          openedExternalCheckoutRef.current = false;
          setError(
            json.status === 'expired'
              ? 'That Stripe checkout session expired before payment completed.'
              : 'Stripe reported that the payment did not complete. Please try again.'
          );
          onClearCheckoutReturnRef.current?.();
        } else if (!options?.silentPending) {
          setInfoNotice(
            'Payment has not been confirmed by Stripe yet. Complete checkout or check again in a moment.'
          );
        }
      } catch (err) {
        if (!options?.silentPending) {
          setError(
            err instanceof Error ? err.message : 'Unable to verify payment.'
          );
        }
      } finally {
        verifyInFlightRef.current = false;
        setVerifyingSession(false);
      }
    },
    [currentUser?.id, loadWallet]
  );

  // Sync displayed balance when prop changes from completed research runs.
  useEffect(() => {
    setBalance(currentUser.tokenBalance || 0);
  }, [currentUser.tokenBalance]);

  // Load wallet ledger once whenever modal opens.
  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (!checkoutReturn) {
      setReceiptNotice(null);
      setInfoNotice(null);
    }
    loadWallet();
  }, [isOpen, loadWallet]);

  // Handle redirect return from Stripe Checkout (?checkout=success|cancelled).
  useEffect(() => {
    if (!isOpen || !checkoutReturn) return;
    if (checkoutReturn.status === 'cancelled') {
      setPendingCheckout(null);
      setInfoNotice('Stripe checkout was cancelled. No charge was made.');
      onClearCheckoutReturnRef.current?.();
      return;
    }
    if (checkoutReturn.status === 'success' && checkoutReturn.sessionId) {
      verifyCheckoutSession(checkoutReturn.sessionId);
    }
  }, [isOpen, checkoutReturn, verifyCheckoutSession]);

  // When checkout opened in a new tab (embedded preview), re-check automatically on tab return.
  useEffect(() => {
    if (!isOpen || !pendingCheckout) return;
    const handleReturnFocus = () => {
      if (document.visibilityState === 'hidden') return;
      if (!openedExternalCheckoutRef.current) return;
      verifyCheckoutSession(pendingCheckout.sessionId, { silentPending: true });
    };
    window.addEventListener('focus', handleReturnFocus);
    document.addEventListener('visibilitychange', handleReturnFocus);
    return () => {
      window.removeEventListener('focus', handleReturnFocus);
      document.removeEventListener('visibilitychange', handleReturnFocus);
    };
  }, [isOpen, pendingCheckout, verifyCheckoutSession]);

  if (!isOpen) return null;

  const trimmedInput = millionsInput.trim();
  const parsedMillions = Number(trimmedInput);
  const validQuantity =
    trimmedInput.length > 0 &&
    Number.isInteger(parsedMillions) &&
    parsedMillions >= 1 &&
    parsedMillions <= MAX_MILLIONS_PER_CHECKOUT;
  const exceedsSingleCheckoutCap =
    trimmedInput.length > 0 &&
    Number.isInteger(parsedMillions) &&
    parsedMillions > MAX_MILLIONS_PER_CHECKOUT;
  const totalTokensToAdd = validQuantity
    ? parsedMillions * TOKENS_PER_PURCHASE_PACK
    : 0;
  const totalUsd = validQuantity ? parsedMillions * USD_PER_MILLION_TOKENS : 0;

  const canConfirmEmailForBonus =
    currentUser.accessTier !== 'administrator' &&
    !welcomeBonusGranted &&
    Boolean(currentUser.email) &&
    !currentUser.email.endsWith('.local') &&
    !currentUser.email.endsWith('.localhost') &&
    !currentUser.email.endsWith('.invalid');

  const handleSendVerificationCode = async () => {
    if (sendingVerifyCode || verifyingEmailCode) return;
    setSendingVerifyCode(true);
    setError(null);
    setInfoNotice(null);
    try {
      const res = await apiFetch('/api/auth/email/send-verification', {
        method: 'POST',
      });
      const json = (await res.json()) as {
        error?: string;
        sent?: boolean;
        alreadyVerified?: boolean;
        message?: string;
        challengeId?: string;
        email?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || 'Unable to send confirmation code.');
      }
      if (json.alreadyVerified) {
        setWelcomeBonusGranted(true);
        setInfoNotice(json.message || 'Your email is already confirmed.');
        await loadWallet();
        return;
      }
      if (json.challengeId) setVerifyChallengeId(json.challengeId);
      setInfoNotice(
        `Sent a 6-digit confirmation code to ${json.email || currentUser.email}. It expires in 15 minutes.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to send confirmation code.'
      );
    } finally {
      setSendingVerifyCode(false);
    }
  };

  const handleVerifyEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = verifyCodeInput.trim();
    if (!/^\d{6}$/.test(cleaned) || verifyingEmailCode) return;
    setVerifyingEmailCode(true);
    setError(null);
    setInfoNotice(null);
    try {
      const res = await apiFetch('/api/auth/email/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: cleaned,
          ...(verifyChallengeId ? { challengeId: verifyChallengeId } : {}),
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        granted?: boolean;
        tokenBalance?: number;
        user?: UserProfile;
      };
      if (!res.ok) {
        throw new Error(json.error || 'Unable to confirm email code.');
      }
      setWelcomeBonusGranted(true);
      setVerifyCodeInput('');
      setVerifyChallengeId('');
      if (json.user) {
        onUserUpdatedRef.current?.(json.user);
      }
      if (typeof json.tokenBalance === 'number') {
        setBalance(json.tokenBalance);
        onBalanceUpdatedRef.current(json.tokenBalance);
      }
      setReceiptNotice(
        json.granted
          ? `Email confirmed — ${WELCOME_FREE_TOKENS.toLocaleString()} welcome tokens added to your balance.`
          : 'Your email is already confirmed and your welcome grant has been credited.'
      );
      await loadWallet();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to confirm email code.'
      );
    } finally {
      setVerifyingEmailCode(false);
    }
  };

  const handleStartCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validQuantity || creatingSession || verifyingSession) return;
    setCreatingSession(true);
    setError(null);
    setInfoNotice(null);
    setReceiptNotice(null);

    try {
      const res = await apiFetch('/api/tokens/checkout-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ millions: parsedMillions }),
      });
      const json = (await res.json()) as {
        error?: string;
        sessionId?: string;
        checkoutUrl?: string;
        millions?: number;
        tokensAdded?: number;
        amountUsdCents?: number;
      };
      if (!res.ok) {
        throw new Error(json.error || 'Could not start Stripe checkout.');
      }
      if (!json.sessionId || !isSafeStripeCheckoutUrl(json.checkoutUrl)) {
        throw new Error('Stripe returned an invalid checkout URL.');
      }

      const nextPending: PendingCheckoutSession = {
        sessionId: json.sessionId,
        checkoutUrl: json.checkoutUrl,
        millions: Number(json.millions ?? parsedMillions),
        tokensAdded: Number(json.tokensAdded ?? totalTokensToAdd),
        amountUsdCents: Number(json.amountUsdCents ?? totalUsd * 100),
      };

      if (isRunningInIframe()) {
        openedExternalCheckoutRef.current = false;
        setPendingCheckout(nextPending);
      } else {
        window.location.assign(nextPending.checkoutUrl);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not start Stripe checkout.'
      );
    } finally {
      setCreatingSession(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="token-wallet-heading"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-2xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-7"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-400">
              <Coins className="w-3.5 h-3.5" />
              SILACIA Research Tokens
            </div>
            <h2
              id="token-wallet-heading"
              className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100"
            >
              Token Wallet &amp; Stripe Top-Up
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Every new Individual &amp; Institutional account receives{' '}
              {WELCOME_FREE_TOKENS.toLocaleString()} free tokens after confirming
              its email address. Research runs reserve 100 tokens upfront and
              settle to 10–100 tokens based on server work completed (max 2
              concurrent runs). AI-assisted discovery, gap analysis, observatory
              briefs, and Data Lab analysis cost 10 tokens; PDF text extraction
              costs 15 tokens.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close token wallet"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Current Balance */}
        <div className="flex flex-wrap items-baseline justify-between gap-4 border-y border-slate-200 dark:border-slate-800 py-4">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Available Balance
            </div>
            <div className="text-3xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-100 mt-0.5">
              {balance.toLocaleString()}{' '}
              <span className="text-sm font-normal text-slate-500 dark:text-slate-400">
                tokens
              </span>
            </div>
          </div>
          <div className="text-right text-xs text-slate-500 dark:text-slate-400">
            <div>Top-Up Rate</div>
            <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
              ${USD_PER_MILLION_TOKENS}.00 USD / 1,000,000 tokens
            </div>
          </div>
        </div>

        {canConfirmEmailForBonus && (
          <div className="space-y-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <MailCheck className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Confirm your email to unlock{' '}
                    {WELCOME_FREE_TOKENS.toLocaleString()} free tokens
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Enter the 6-digit code sent to{' '}
                    <span className="font-medium text-slate-800 dark:text-slate-200 break-all">
                      {currentUser.email}
                    </span>{' '}
                    or request a new one below.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSendVerificationCode}
                disabled={sendingVerifyCode || verifyingEmailCode}
                className="shrink-0 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:bg-blue-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                {sendingVerifyCode ? 'Sending...' : 'Send / Resend Code'}
              </button>
            </div>
            <form
              onSubmit={handleVerifyEmailCode}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={verifyCodeInput}
                onChange={(e) =>
                  setVerifyCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                }
                placeholder="6-digit code"
                aria-label="Email confirmation code"
                className="w-36 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs font-mono-tabular tracking-widest text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={verifyingEmailCode || verifyCodeInput.trim().length !== 6}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white disabled:opacity-50"
              >
                {verifyingEmailCode ? 'Confirming...' : 'Confirm & Claim'}
              </button>
            </form>
          </div>
        )}

        {stripeConfigured === false && (
          <div
            role="status"
            className="flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-3 rounded-lg"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Stripe checkout is currently unavailable. Please contact your
              platform administrator to enable token top-ups.
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="text-xs font-medium text-red-700 dark:text-red-400 bg-red-50/80 dark:bg-red-950/30 px-4 py-2.5 rounded-lg"
          >
            {error}
          </div>
        )}

        {infoNotice && (
          <div className="text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100/80 dark:bg-slate-900 px-4 py-2.5 rounded-lg">
            {infoNotice}
          </div>
        )}

        {receiptNotice && (
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30 px-4 py-2.5 rounded-lg">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{receiptNotice}</span>
          </div>
        )}

        {verifyingSession && !pendingCheckout && (
          <div className="flex items-center gap-2 text-xs text-blue-700 dark:text-blue-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Confirming your Stripe payment...
          </div>
        )}

        {/* Purchase Form or Ready Stripe Checkout Link (Iframe-Safe) */}
        {pendingCheckout ? (
          <div className="space-y-4 rounded-xl bg-slate-50 dark:bg-slate-900/70 p-4 sm:p-5 border border-slate-200 dark:border-slate-800">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Stripe Checkout Session Ready
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Complete payment of{' '}
                <span className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                  ${formatUsdFromCents(pendingCheckout.amountUsdCents)} USD
                </span>{' '}
                for{' '}
                <span className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                  {pendingCheckout.tokensAdded.toLocaleString()} tokens
                </span>{' '}
                in a new secure Stripe tab. Return here afterward to confirm
                your balance.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={pendingCheckout.checkoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  openedExternalCheckoutRef.current = true;
                }}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
              >
                Open Stripe Checkout ($
                {formatUsdFromCents(pendingCheckout.amountUsdCents)})
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button
                type="button"
                disabled={verifyingSession}
                onClick={() => verifyCheckoutSession(pendingCheckout.sessionId)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-blue-700 dark:hover:text-blue-400 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {verifyingSession ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                {verifyingSession ? 'Checking...' : 'I Paid · Check Status'}
              </button>
              <button
                type="button"
                disabled={verifyingSession}
                onClick={() => {
                  openedExternalCheckoutRef.current = false;
                  setPendingCheckout(null);
                  setInfoNotice(null);
                }}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 transition-colors ml-auto"
              >
                Change amount
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleStartCheckout} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Buy Additional Tokens
              </span>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                {PRESET_PACK_MILLIONS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMillionsInput(String(m))}
                    className={`font-mono-tabular transition-colors ${
                      validQuantity && parsedMillions === m
                        ? 'font-semibold text-blue-700 dark:text-blue-400 underline'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {m}M (${m * USD_PER_MILLION_TOKENS})
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4">
                <label
                  htmlFor="token-millions-input"
                  className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                >
                  Number of 1M-token packs
                </label>
                <input
                  id="token-millions-input"
                  type="number"
                  min={1}
                  max={MAX_MILLIONS_PER_CHECKOUT}
                  step={1}
                  required
                  value={millionsInput}
                  onChange={(e) => setMillionsInput(e.target.value)}
                  className="w-full rounded-lg bg-slate-100/80 dark:bg-slate-900 px-3.5 py-2.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
                />
              </div>

              <div className="sm:col-span-4 text-xs space-y-0.5 py-1">
                <div className="text-slate-500 dark:text-slate-400">
                  Tokens:{' '}
                  <span className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                    {totalTokensToAdd.toLocaleString()}
                  </span>
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  Total:{' '}
                  <span className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                    ${totalUsd.toLocaleString()}.00 USD
                  </span>
                </div>
              </div>

              <div className="sm:col-span-4">
                <button
                  type="submit"
                  disabled={
                    !validQuantity ||
                    creatingSession ||
                    verifyingSession ||
                    stripeConfigured === false
                  }
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
                >
                  {creatingSession ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Connecting...
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      Pay ${totalUsd.toLocaleString()} with Stripe
                    </>
                  )}
                </button>
              </div>
            </div>

            {exceedsSingleCheckoutCap ? (
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                Stripe supports up to{' '}
                {MAX_MILLIONS_PER_CHECKOUT.toLocaleString()}M tokens ($999,999
                USD) per checkout. Complete multiple checkouts for larger
                totals.
              </p>
            ) : (
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                Tokens are credited automatically after Stripe verifies payment
                {stripeMode === 'test' ? ' (Stripe test mode)' : ''}.
              </p>
            )}
          </form>
        )}

        {/* Transaction Ledger */}
        <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Token Activity Ledger
            </h3>
            {loadingWallet && (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />
            )}
          </div>

          {transactions.length === 0 ? (
            <p className="text-xs text-slate-400 py-3">
              No token transactions recorded yet.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
              {transactions.map((tx) => (
                <div
                  key={tx.id}
                  className="flex items-start justify-between gap-4 text-xs py-1.5 border-b border-slate-100 dark:border-slate-900 last:border-b-0"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {tx.description}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-slate-400">
                      {tx.createdAt.slice(0, 19).replace('T', ' ')} UTC
                      {tx.referenceId ? ` · ${tx.referenceId}` : ''}
                    </div>
                  </div>
                  <div className="text-right shrink-0 font-mono-tabular">
                    <div
                      className={`font-semibold ${
                        tx.tokensDelta >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {tx.tokensDelta >= 0 ? '+' : ''}
                      {tx.tokensDelta.toLocaleString()}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Bal {tx.balanceAfter.toLocaleString()}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
