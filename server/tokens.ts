import crypto from 'crypto';
import type {
  AuthAccessTier,
  ResearchDossier,
  ResearchMethodology,
  TokenTransaction,
} from '../src/types/research.ts';
import {
  db,
  getUserById,
  insertTokenTransactionRow,
  listTokenTransactionsForUser,
} from './db.ts';

import {
  MAX_RESEARCH_TOKENS,
  MIN_RESEARCH_TOKENS,
  TOKENS_PER_PURCHASE_PACK,
  USD_CENTS_PER_MILLION_TOKENS,
  WELCOME_FREE_TOKENS,
  calculateCompletedResearchTokenCost,
  estimateResearchTokenCost,
} from '../src/utils/tokenPricing.ts';

export {
  MAX_RESEARCH_TOKENS,
  MIN_RESEARCH_TOKENS,
  TOKENS_PER_PURCHASE_PACK,
  USD_CENTS_PER_MILLION_TOKENS,
  WELCOME_FREE_TOKENS,
  calculateCompletedResearchTokenCost,
  estimateResearchTokenCost,
};

export function getUserTokenWallet(userId: string): {
  tokenBalance: number;
  exempt: boolean;
  transactions: TokenTransaction[];
} | null {
  const stored = getUserById(userId);
  if (!stored) return null;
  const exempt = stored.profile.accessTier === 'administrator';
  return {
    tokenBalance: exempt ? 0 : stored.profile.tokenBalance,
    exempt,
    transactions: listTokenTransactionsForUser(userId, 50),
  };
}

export function chargeCompletedResearchTokens(params: {
  userId: string;
  accessTier: AuthAccessTier;
  methodology: ResearchMethodology;
  africaFirst: boolean;
  multilingual?: boolean;
  dossier: ResearchDossier;
}): { exempt: boolean; tokenCost: number; levelLabel: string; tokenBalance: number } {
  const { cost, levelLabel } = calculateCompletedResearchTokenCost({
    methodology: params.methodology,
    africaFirst: params.africaFirst,
    multilingual: params.multilingual,
    dossier: params.dossier,
  });

  if (params.accessTier === 'administrator') {
    return {
      exempt: true,
      tokenCost: 0,
      levelLabel,
      tokenBalance: 0,
    };
  }

  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare('SELECT token_balance FROM users WHERE id = ?')
      .get(params.userId) as { token_balance: number } | undefined;
    const currentBalance = Number(row?.token_balance ?? 0);
    const actualCharge = Math.min(currentBalance, cost);
    const nextBalance = Math.max(0, currentBalance - actualCharge);

    db.prepare('UPDATE users SET token_balance = ? WHERE id = ?').run(
      nextBalance,
      params.userId
    );

    insertTokenTransactionRow({
      id: `tok_spend_${crypto.randomBytes(6).toString('hex')}`,
      userId: params.userId,
      kind: 'research_spend',
      tokensDelta: -actualCharge,
      balanceAfter: nextBalance,
      amountUsdCents: null,
      referenceId: params.dossier.id,
      description: `${levelLabel}: "${params.dossier.question.slice(0, 80)}${
        params.dossier.question.length > 80 ? '...' : ''
      }"`,
      createdAt: now,
    });

    db.exec('COMMIT');
    return {
      exempt: false,
      tokenCost: actualCharge,
      levelLabel,
      tokenBalance: nextBalance,
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function purchaseUserTokens(params: {
  userId: string;
  accessTier: AuthAccessTier;
  millions: number;
}):
  | {
      tokenBalance: number;
      transaction: TokenTransaction;
    }
  | { error: string; status: number } {
  if (params.accessTier === 'administrator') {
    return {
      error: 'Administrator governance accounts have unlimited access and do not purchase tokens.',
      status: 400,
    };
  }

  const millions = Number(params.millions);
  if (
    !Number.isFinite(millions) ||
    millions < 1 ||
    !Number.isInteger(millions) ||
    millions > 1_000_000_000
  ) {
    return {
      error:
        'Enter a whole-number pack of at least 1 million tokens ($3.00 per 1,000,000 tokens).',
      status: 400,
    };
  }

  const tokensAdded = millions * TOKENS_PER_PURCHASE_PACK;
  const amountUsdCents = millions * USD_CENTS_PER_MILLION_TOKENS;
  const now = new Date().toISOString();
  const referenceId = `SIL-TOPUP-${crypto
    .randomBytes(4)
    .toString('hex')
    .toUpperCase()}`;

  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare('SELECT token_balance FROM users WHERE id = ?')
      .get(params.userId) as { token_balance: number } | undefined;
    if (!row) {
      db.exec('ROLLBACK');
      return { error: 'Account not found.', status: 404 };
    }

    const nextBalance = Number(row.token_balance ?? 0) + tokensAdded;
    if (!Number.isSafeInteger(nextBalance)) {
      db.exec('ROLLBACK');
      return { error: 'Requested token quantity exceeds wallet limit.', status: 400 };
    }

    db.prepare('UPDATE users SET token_balance = ? WHERE id = ?').run(
      nextBalance,
      params.userId
    );

    const tx: TokenTransaction = {
      id: `tok_buy_${crypto.randomBytes(6).toString('hex')}`,
      userId: params.userId,
      kind: 'purchase',
      tokensDelta: tokensAdded,
      balanceAfter: nextBalance,
      amountUsdCents,
      referenceId,
      description: `Purchased ${millions.toLocaleString()}M tokens at $3.00 / 1M ($${(
        amountUsdCents / 100
      ).toFixed(2)} USD)`,
      createdAt: now,
    };
    insertTokenTransactionRow(tx);

    db.exec('COMMIT');
    return { tokenBalance: nextBalance, transaction: tx };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
