import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Coins, Loader2, X } from 'lucide-react';
import type { TokenTransaction, UserProfile } from '../types/research';
import {
  TOKENS_PER_PURCHASE_PACK,
  USD_PER_MILLION_TOKENS,
  WELCOME_FREE_TOKENS,
} from '../utils/tokenPricing';

interface TokenWalletModalProps {
  isOpen: boolean;
  sessionToken: string;
  currentUser: UserProfile;
  onClose: () => void;
  onBalanceUpdated: (nextBalance: number) => void;
}

const PRESET_PACK_MILLIONS = [1, 5, 10, 50];

export const TokenWalletModal: React.FC<TokenWalletModalProps> = ({
  isOpen,
  sessionToken,
  currentUser,
  onClose,
  onBalanceUpdated,
}) => {
  const [balance, setBalance] = useState<number>(currentUser.tokenBalance || 0);
  const [transactions, setTransactions] = useState<TokenTransaction[]>([]);
  const [loadingWallet, setLoadingWallet] = useState(false);
  const [millionsInput, setMillionsInput] = useState<string>('1');
  const [purchasing, setPurchasing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receiptNotice, setReceiptNotice] = useState<string | null>(null);

  const loadWallet = useCallback(async () => {
    if (!sessionToken) return;
    setLoadingWallet(true);
    setError(null);
    try {
      const res = await fetch('/api/tokens/wallet', {
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'SILACIA-App',
        },
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Unable to load token wallet.');
      }
      const nextBal = Number(json.tokenBalance ?? 0);
      setBalance(nextBal);
      setTransactions(Array.isArray(json.transactions) ? json.transactions : []);
      onBalanceUpdated(nextBal);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load wallet.');
    } finally {
      setLoadingWallet(false);
    }
  }, [sessionToken, onBalanceUpdated]);

  useEffect(() => {
    if (isOpen) {
      setReceiptNotice(null);
      setError(null);
      setBalance(currentUser.tokenBalance || 0);
      loadWallet();
    }
  }, [isOpen, currentUser.tokenBalance, loadWallet]);

  if (!isOpen) return null;

  const parsedMillions = Math.floor(Number(millionsInput));
  const validQuantity =
    Number.isFinite(parsedMillions) &&
    parsedMillions >= 1 &&
    parsedMillions <= 1_000_000_000;
  const totalTokensToAdd = validQuantity
    ? parsedMillions * TOKENS_PER_PURCHASE_PACK
    : 0;
  const totalUsd = validQuantity ? parsedMillions * USD_PER_MILLION_TOKENS : 0;

  const handlePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validQuantity || purchasing) return;
    setPurchasing(true);
    setError(null);
    setReceiptNotice(null);

    try {
      const res = await fetch('/api/tokens/purchase', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'SILACIA-App',
        },
        body: JSON.stringify({ millions: parsedMillions }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Token purchase failed.');
      }
      const nextBal = Number(json.tokenBalance ?? balance);
      setBalance(nextBal);
      onBalanceUpdated(nextBal);
      if (json.transaction) {
        setTransactions((prev) => [json.transaction, ...prev]);
        setReceiptNotice(
          `Credited ${json.transaction.tokensDelta.toLocaleString()} tokens ($${(
            (json.transaction.amountUsdCents || 0) / 100
          ).toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })} USD) · Ref ${json.transaction.referenceId}`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Token purchase failed.');
    } finally {
      setPurchasing(false);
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
              Token Wallet &amp; Top-Up
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Every new Individual &amp; Institutional account starts with{' '}
              {WELCOME_FREE_TOKENS.toLocaleString()} free tokens. Completed
              Command Centre investigations cost 10 to 100 tokens by depth.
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

        {error && (
          <div
            role="alert"
            className="text-xs font-medium text-red-700 dark:text-red-400 bg-red-50/80 dark:bg-red-950/30 px-4 py-2.5 rounded-lg"
          >
            {error}
          </div>
        )}

        {receiptNotice && (
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30 px-4 py-2.5 rounded-lg">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{receiptNotice}</span>
          </div>
        )}

        {/* Purchase Form */}
        <form onSubmit={handlePurchase} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Buy Additional Tokens (Unlimited Quantity)
            </span>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              {PRESET_PACK_MILLIONS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMillionsInput(String(m))}
                  className={`font-mono-tabular transition-colors ${
                    parsedMillions === m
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
            <div className="sm:col-span-5">
              <label
                htmlFor="token-millions-input"
                className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
              >
                Number of 1,000,000-token packs
              </label>
              <input
                id="token-millions-input"
                type="number"
                min={1}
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
                Total Price:{' '}
                <span className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                  ${totalUsd.toLocaleString()}.00 USD
                </span>
              </div>
            </div>

            <div className="sm:col-span-3">
              <button
                type="submit"
                disabled={!validQuantity || purchasing}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {purchasing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  `Buy $${totalUsd.toLocaleString()}`
                )}
              </button>
            </div>
          </div>
        </form>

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
