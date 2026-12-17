export const WELCOME_FREE_TOKENS = 100_000;
export const TOKENS_PER_PURCHASE_PACK = 1_000_000;
export const USD_CENTS_PER_MILLION_TOKENS = 300;
export const USD_PER_MILLION_TOKENS = 3;
export const MAX_MILLIONS_PER_CHECKOUT = 333_333; // $999,999 USD max per single Stripe checkout; unlimited checkouts allowed
export const MIN_RESEARCH_TOKENS = 10;
export const MAX_RESEARCH_TOKENS = 100;
export const MAX_CONCURRENT_RESEARCH_RUNS = 2;
export const MAX_CONCURRENT_ADMIN_RUNS = 5;

export const ENDPOINT_TOKEN_COSTS = {
  discoverAi: 10,
  gapDiscovery: 10,
  observatoryBrief: 10,
  libraryPdfIngest: 15,
  dataLabAnalyze: 10,
} as const;

/**
 * Returns the metering envelope for a research run. Client-selected methodology
 * guides the prompt only and never lowers or raises the server price.
 */
export function estimateResearchTokenCost(_params?: {
  methodology?: string;
  africaFirst?: boolean;
  multilingual?: boolean;
}): { min: number; max: number; reserve: number; levelLabel: string } {
  return {
    min: MIN_RESEARCH_TOKENS,
    max: MAX_RESEARCH_TOKENS,
    reserve: MAX_RESEARCH_TOKENS,
    levelLabel: 'Metered by server work',
  };
}

/**
 * Computes the final token charge strictly from server-measured work.
 */
export function calculateCompletedResearchTokenCost(params: {
  modelCalls: number;
  sourceCount: number;
  claimCount: number;
  sectionCount: number;
  webGroundingUsed?: boolean;
  multilingualUsed?: boolean;
}): { cost: number; levelLabel: string } {
  const calls = Math.max(0, Math.trunc(params.modelCalls));
  const sources = Math.max(0, Math.trunc(params.sourceCount));
  const claims = Math.max(0, Math.trunc(params.claimCount));
  const sections = Math.max(0, Math.trunc(params.sectionCount));

  const callCharge = calls * 8;
  const groundingCharge = params.webGroundingUsed ? 8 : 0;
  const multilingualCharge = params.multilingualUsed ? 10 : 0;
  const evidenceCharge = Math.min(20, Math.floor((sources + claims + sections) / 2));

  const total = callCharge + groundingCharge + multilingualCharge + evidenceCharge;
  const cost = Math.max(MIN_RESEARCH_TOKENS, Math.min(MAX_RESEARCH_TOKENS, total));

  let levelLabel = 'Standard Research Run';
  if (cost >= 80) {
    levelLabel = 'Full Council Synthesis';
  } else if (cost >= 55) {
    levelLabel = 'Extended Research Run';
  } else if (cost <= 25) {
    levelLabel = 'Compact Research Run';
  }

  return { cost, levelLabel };
}

/**
 * Computes a partial charge when a research run fails or disconnects after model calls fired.
 */
export function calculatePartialFailedResearchCost(modelCalls: number): number {
  const calls = Math.max(0, Math.trunc(modelCalls));
  if (calls <= 0) return 0;
  return Math.min(MAX_RESEARCH_TOKENS, Math.max(MIN_RESEARCH_TOKENS, calls * 8));
}
