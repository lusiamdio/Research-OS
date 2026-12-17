import type { ResearchDossier, ResearchMethodology } from '../types/research';

export const WELCOME_FREE_TOKENS = 100_000;
export const TOKENS_PER_PURCHASE_PACK = 1_000_000;
export const USD_CENTS_PER_MILLION_TOKENS = 300;
export const USD_PER_MILLION_TOKENS = 3;
export const MAX_MILLIONS_PER_CHECKOUT = 333_333; // $999,999 USD max per single Stripe checkout; unlimited checkouts allowed
export const MIN_RESEARCH_TOKENS = 10;
export const MAX_RESEARCH_TOKENS = 100;

export const METHODOLOGY_PRICING: Record<
  ResearchMethodology,
  { base: number; levelLabel: string }
> = {
  scoping_review: { base: 10, levelLabel: 'Level 1 · Scoping Review' },
  policy_analysis: { base: 22, levelLabel: 'Level 2 · Policy Analysis' },
  comparative_research: {
    base: 32,
    levelLabel: 'Level 3 · Comparative Regional Study',
  },
  mixed_methods: {
    base: 42,
    levelLabel: 'Level 4 · Mixed-Methods Investigation',
  },
  systematic_review: {
    base: 52,
    levelLabel: 'Level 5 · Systematic Literature Review',
  },
  deep_research: { base: 65, levelLabel: 'Level 6 · Deep Research Council' },
};

export function estimateResearchTokenCost(params: {
  methodology: ResearchMethodology;
  africaFirst: boolean;
  multilingual?: boolean;
}): { min: number; max: number; levelLabel: string } {
  const tier =
    METHODOLOGY_PRICING[params.methodology] ||
    METHODOLOGY_PRICING.deep_research;
  const scopeAddon =
    (params.africaFirst ? 5 : 0) + (params.multilingual ? 15 : 0);
  const rawMin = tier.base + scopeAddon;
  const rawMax = rawMin + 15;
  return {
    min: Math.max(MIN_RESEARCH_TOKENS, Math.min(MAX_RESEARCH_TOKENS, rawMin)),
    max: Math.max(MIN_RESEARCH_TOKENS, Math.min(MAX_RESEARCH_TOKENS, rawMax)),
    levelLabel: tier.levelLabel,
  };
}

export function calculateCompletedResearchTokenCost(params: {
  methodology: ResearchMethodology;
  africaFirst: boolean;
  multilingual?: boolean;
  dossier: ResearchDossier;
}): { cost: number; levelLabel: string } {
  const tier =
    METHODOLOGY_PRICING[params.methodology] ||
    METHODOLOGY_PRICING.deep_research;
  const scopeAddon =
    (params.africaFirst ? 5 : 0) + (params.multilingual ? 15 : 0);

  const evidenceWeight =
    (params.dossier.sources?.length || 0) +
    (params.dossier.claims?.length || 0) +
    (params.dossier.sections?.length || 0);
  const depthAddon = Math.min(15, Math.floor(evidenceWeight / 3));

  const total = tier.base + scopeAddon + depthAddon;
  return {
    cost: Math.max(MIN_RESEARCH_TOKENS, Math.min(MAX_RESEARCH_TOKENS, total)),
    levelLabel: tier.levelLabel,
  };
}
