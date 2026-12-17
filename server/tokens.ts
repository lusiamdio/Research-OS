import crypto from 'crypto';
import type {
  AuthAccessTier,
  ResearchDossier,
  ResearchMethodology,
  TokenTransaction,
} from '../src/types/research.ts';
import {
  db,
  getStripeCheckoutOrder,
  getTokenTransactionById,
  getUserById,
  insertStripeCheckoutOrder,
  insertTokenTransactionRow,
  listTokenTransactionsForUser,
  markStripeCheckoutOrderFulfilled,
  markStripeCheckoutOrderStatusIfPending,
  type StripeCheckoutOrderRecord,
} from './db.ts';

import {
  MAX_MILLIONS_PER_CHECKOUT,
  MAX_RESEARCH_TOKENS,
  MIN_RESEARCH_TOKENS,
  TOKENS_PER_PURCHASE_PACK,
  USD_CENTS_PER_MILLION_TOKENS,
  WELCOME_FREE_TOKENS,
  calculateCompletedResearchTokenCost,
  estimateResearchTokenCost,
} from '../src/utils/tokenPricing.ts';

export {
  MAX_MILLIONS_PER_CHECKOUT,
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
}): {
  exempt: boolean;
  tokenCost: number;
  levelLabel: string;
  tokenBalance: number;
} {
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

export function validateCheckoutMillions(
  rawMillions: unknown
):
  | { millions: number; tokensAdded: number; amountUsdCents: number }
  | { error: string; status: number } {
  const isAllowedInput =
    typeof rawMillions === 'number' ||
    (typeof rawMillions === 'string' && rawMillions.trim().length > 0);
  const millions = isAllowedInput ? Number(rawMillions) : NaN;
  if (!Number.isFinite(millions) || millions < 1 || !Number.isInteger(millions)) {
    return {
      error:
        'Enter a whole-number pack of at least 1 million tokens ($3.00 per 1,000,000 tokens).',
      status: 400,
    };
  }
  if (millions > MAX_MILLIONS_PER_CHECKOUT) {
    return {
      error: `Stripe supports up to ${MAX_MILLIONS_PER_CHECKOUT.toLocaleString()}M tokens ($${(
        (MAX_MILLIONS_PER_CHECKOUT * USD_CENTS_PER_MILLION_TOKENS) /
        100
      ).toLocaleString()} USD) per checkout. You may complete multiple checkouts for larger totals.`,
      status: 400,
    };
  }

  const tokensAdded = millions * TOKENS_PER_PURCHASE_PACK;
  const amountUsdCents = millions * USD_CENTS_PER_MILLION_TOKENS;
  if (!Number.isSafeInteger(tokensAdded) || !Number.isSafeInteger(amountUsdCents)) {
    return {
      error: 'Requested token quantity exceeds wallet limit.',
      status: 400,
    };
  }

  return { millions, tokensAdded, amountUsdCents };
}

export function recordPendingStripeCheckoutOrder(params: {
  stripeSessionId: string;
  userId: string;
  millions: number;
  tokensAdded: number;
  amountUsdCents: number;
}): StripeCheckoutOrderRecord {
  const order: StripeCheckoutOrderRecord = {
    stripeSessionId: params.stripeSessionId,
    userId: params.userId,
    millions: params.millions,
    tokensAmount: params.tokensAdded,
    amountUsdCents: params.amountUsdCents,
    currency: 'usd',
    status: 'pending',
    paymentIntentId: null,
    createdAt: new Date().toISOString(),
    fulfilledAt: null,
  };
  insertStripeCheckoutOrder(order);
  return order;
}

export function stripeTransactionIdForSession(stripeSessionId: string): string {
  return `tok_stripe_${stripeSessionId}`;
}

export function fulfillVerifiedStripePayment(params: {
  stripeSessionId: string;
  userId: string;
  paymentIntentId: string | null;
  amountTotalCents: number;
  currency: string;
  paymentStatus: string;
}):
  | {
      alreadyFulfilled: boolean;
      tokenBalance: number;
      transaction: TokenTransaction | null;
    }
  | { error: string; status: number } {
  const now = new Date().toISOString();
  const txId = stripeTransactionIdForSession(params.stripeSessionId);

  db.exec('BEGIN IMMEDIATE');
  let committed = false;
  try {
    const order = getStripeCheckoutOrder(params.stripeSessionId);
    if (!order) {
      db.exec('ROLLBACK');
      return { error: 'Checkout session not found.', status: 404 };
    }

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
      const existingTx = getTokenTransactionById(txId);
      db.exec('COMMIT');
      committed = true;
      return {
        alreadyFulfilled: true,
        tokenBalance: currentBalance,
        transaction: existingTx,
      };
    }

    if (params.paymentStatus !== 'paid') {
      db.exec('ROLLBACK');
      return { error: 'Payment has not completed yet.', status: 409 };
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
      id: txId,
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
    insertTokenTransactionRow(tx);

    const transitioned = markStripeCheckoutOrderFulfilled({
      stripeSessionId: order.stripeSessionId,
      paymentIntentId: params.paymentIntentId,
      fulfilledAt: now,
    });
    if (!transitioned) {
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

export function expireOrFailStripeOrder(
  stripeSessionId: string,
  status: 'expired' | 'failed'
): void {
  markStripeCheckoutOrderStatusIfPending(stripeSessionId, status);
}
