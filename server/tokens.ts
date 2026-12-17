import type {
  AuthAccessTier,
  ResearchDossier,
  ResearchMethodology,
  TokenTransaction,
} from '../src/types/research.ts';
import {
  chargeResearchTokensInDb,
  fulfillStripeOrderInDb,
  getUserById,
  insertStripeCheckoutOrder,
  listTokenTransactionsForUser,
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

export async function chargeCompletedResearchTokens(params: {
  userId: string;
  accessTier: AuthAccessTier;
  methodology: ResearchMethodology;
  africaFirst: boolean;
  multilingual?: boolean;
  dossier: ResearchDossier;
}): Promise<{
  exempt: boolean;
  tokenCost: number;
  levelLabel: string;
  tokenBalance: number;
}> {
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

  const description = `${levelLabel}: "${params.dossier.question.slice(0, 80)}${
    params.dossier.question.length > 80 ? '...' : ''
  }"`;

  const result = await chargeResearchTokensInDb({
    userId: params.userId,
    cost,
    referenceId: params.dossier.id,
    description,
  });

  return {
    exempt: result.exempt,
    tokenCost: result.tokenCost,
    levelLabel,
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
