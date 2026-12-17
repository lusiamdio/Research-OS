import crypto from 'node:crypto';
import type {
  AuthAccessTier,
  TokenTransaction,
} from '../src/types/research.ts';
import {
  fulfillStripeOrderInDb,
  getUserById,
  insertStripeCheckoutOrder,
  listTokenTransactionsForUser,
  markStripeCheckoutOrderStatusIfPending,
  reserveResearchTokensInDb,
  settleResearchTokensInDb,
  type StripeCheckoutOrderRecord,
} from './db.ts';

import {
  ENDPOINT_TOKEN_COSTS,
  MAX_CONCURRENT_ADMIN_RUNS,
  MAX_CONCURRENT_RESEARCH_RUNS,
  MAX_MILLIONS_PER_CHECKOUT,
  MAX_RESEARCH_TOKENS,
  MIN_RESEARCH_TOKENS,
  TOKENS_PER_PURCHASE_PACK,
  USD_CENTS_PER_MILLION_TOKENS,
  WELCOME_FREE_TOKENS,
  calculateCompletedResearchTokenCost,
  calculatePartialFailedResearchCost,
  estimateResearchTokenCost,
} from '../src/utils/tokenPricing.ts';

export {
  ENDPOINT_TOKEN_COSTS,
  MAX_CONCURRENT_ADMIN_RUNS,
  MAX_CONCURRENT_RESEARCH_RUNS,
  MAX_MILLIONS_PER_CHECKOUT,
  MAX_RESEARCH_TOKENS,
  MIN_RESEARCH_TOKENS,
  TOKENS_PER_PURCHASE_PACK,
  USD_CENTS_PER_MILLION_TOKENS,
  WELCOME_FREE_TOKENS,
  calculateCompletedResearchTokenCost,
  calculatePartialFailedResearchCost,
  estimateResearchTokenCost,
};

export async function getUserTokenWallet(userId: string): Promise<{
  tokenBalance: number;
  exempt: boolean;
  transactions: TokenTransaction[];
} | null> {
  const [stored, transactions] = await Promise.all([
    getUserById(userId),
    listTokenTransactionsForUser(userId, 50),
  ]);
  if (!stored) return null;
  const exempt = stored.profile.accessTier === 'administrator';
  return {
    tokenBalance: exempt ? 0 : stored.profile.tokenBalance,
    exempt,
    transactions,
  };
}

export async function reserveTokensForRun(params: {
  userId: string;
  accessTier: AuthAccessTier;
  referenceId: string;
}): Promise<
  | { ok: true; reservationId: string; exempt: boolean; tokenBalance: number }
  | {
      ok: false;
      reason: 'CONCURRENT_LIMIT' | 'INSUFFICIENT_TOKENS';
      tokenBalance: number;
      activeCount: number;
    }
> {
  const reservationId = `res_run_${crypto.randomBytes(8).toString('hex')}`;
  const isAdmin = params.accessTier === 'administrator';
  const result = await reserveResearchTokensInDb({
    reservationId,
    userId: params.userId,
    amount: isAdmin ? 0 : MAX_RESEARCH_TOKENS,
    kind: 'research_run',
    referenceId: params.referenceId,
    maxConcurrent: isAdmin
      ? MAX_CONCURRENT_ADMIN_RUNS
      : MAX_CONCURRENT_RESEARCH_RUNS,
    ttlSeconds: 15 * 60,
  });
  if (!result.ok) {
    return {
      ok: false,
      reason:
        result.reason === 'CONCURRENT_LIMIT'
          ? 'CONCURRENT_LIMIT'
          : 'INSUFFICIENT_TOKENS',
      tokenBalance: result.tokenBalance,
      activeCount: result.activeCount,
    };
  }
  return {
    ok: true,
    reservationId,
    exempt: result.exempt,
    tokenBalance: result.tokenBalance,
  };
}

export async function settleTokensForRun(params: {
  reservationId: string;
  actualCost: number;
  referenceId: string;
  description: string;
}): Promise<{
  settled: boolean;
  exempt: boolean;
  tokenCost: number;
  tokenBalance: number;
}> {
  const result = await settleResearchTokensInDb({
    reservationId: params.reservationId,
    actualCost: Math.max(0, Math.min(MAX_RESEARCH_TOKENS, Math.round(params.actualCost))),
    referenceId: params.referenceId,
    description: params.description,
  });
  return {
    settled: result.settled,
    exempt: result.exempt,
    tokenCost: result.tokenCost,
    tokenBalance: result.tokenBalance,
  };
}

export async function reserveEndpointTokens(params: {
  userId: string;
  accessTier: AuthAccessTier;
  amount: number;
  kind: string;
  referenceId: string;
  maxConcurrent?: number;
}): Promise<
  | { ok: true; reservationId: string; exempt: boolean; tokenBalance: number }
  | {
      ok: false;
      reason: 'CONCURRENT_LIMIT' | 'INSUFFICIENT_TOKENS';
      tokenBalance: number;
      activeCount: number;
    }
> {
  const reservationId = `res_api_${crypto.randomBytes(8).toString('hex')}`;
  const isAdmin = params.accessTier === 'administrator';
  const result = await reserveResearchTokensInDb({
    reservationId,
    userId: params.userId,
    amount: isAdmin ? 0 : Math.max(0, Math.round(params.amount)),
    kind: params.kind,
    referenceId: params.referenceId,
    maxConcurrent: isAdmin ? 10 : Math.max(1, params.maxConcurrent ?? 4),
    ttlSeconds: 5 * 60,
  });
  if (!result.ok) {
    return {
      ok: false,
      reason:
        result.reason === 'CONCURRENT_LIMIT'
          ? 'CONCURRENT_LIMIT'
          : 'INSUFFICIENT_TOKENS',
      tokenBalance: result.tokenBalance,
      activeCount: result.activeCount,
    };
  }
  return {
    ok: true,
    reservationId,
    exempt: result.exempt,
    tokenBalance: result.tokenBalance,
  };
}

export async function settleEndpointTokens(params: {
  reservationId: string;
  actualCost: number;
  referenceId: string;
  description: string;
}): Promise<{
  settled: boolean;
  exempt: boolean;
  tokenCost: number;
  tokenBalance: number;
}> {
  const result = await settleResearchTokensInDb({
    reservationId: params.reservationId,
    actualCost: Math.max(0, Math.round(params.actualCost)),
    referenceId: params.referenceId,
    description: params.description,
  });
  return {
    settled: result.settled,
    exempt: result.exempt,
    tokenCost: result.tokenCost,
    tokenBalance: result.tokenBalance,
  };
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

export async function recordPendingStripeCheckoutOrder(params: {
  stripeSessionId: string;
  userId: string;
  millions: number;
  tokensAdded: number;
  amountUsdCents: number;
}): Promise<StripeCheckoutOrderRecord> {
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
  await insertStripeCheckoutOrder(order);
  return order;
}

export function stripeTransactionIdForSession(stripeSessionId: string): string {
  return `tok_stripe_${stripeSessionId}`;
}

export async function fulfillVerifiedStripePayment(params: {
  stripeSessionId: string;
  userId: string;
  paymentIntentId: string | null;
  amountTotalCents: number;
  currency: string;
  paymentStatus: string;
}): Promise<
  | {
      alreadyFulfilled: boolean;
      tokenBalance: number;
      transaction: TokenTransaction | null;
    }
  | { error: string; status: number }
> {
  return fulfillStripeOrderInDb({
    stripeSessionId: params.stripeSessionId,
    userId: params.userId,
    paymentIntentId: params.paymentIntentId,
    amountTotalCents: params.amountTotalCents,
    currency: params.currency,
    paymentStatus: params.paymentStatus,
    transactionId: stripeTransactionIdForSession(params.stripeSessionId),
  });
}

export async function expireOrFailStripeOrder(
  stripeSessionId: string,
  status: 'expired' | 'failed'
): Promise<void> {
  await markStripeCheckoutOrderStatusIfPending(stripeSessionId, status);
}
