import { Type, ThinkingLevel } from '@google/genai';
import type {
  AgentId,
  AgentTrace,
  CandidateResearchGap,
  ContradictionOrGap,
  CouncilDebatePoint,
  CouncilSpecialistReport,
  EpistemicClassification,
  KnowledgeGraphEdge,
  KnowledgeGraphNode,
  LibraryDocument,
  ReportSection,
  ResearchDossier,
  ResearchMethodology,
  ResearchPlan,
  ResearchSource,
  VerifiedClaim,
} from '../src/types/research.ts';
import { deduplicateAndRankSources, federatedDiscover } from './discovery.ts';
import { formatGeminiError, getGeminiClient, withRetry } from './gemini.ts';
import { retrieveRelevantLibrarySources } from './rag.ts';

export function computeCitationTraceabilityPct(
  claims: Array<{ supportingSourceIds: string[] }>
): number {
  if (claims.length === 0) return 0;
  const cited = claims.filter((c) => c.supportingSourceIds.length > 0).length;
  return Math.round((cited / claims.length) * 100);
}

export type PipelineEvent =
  | { type: 'trace'; traces: AgentTrace[] }
  | { type: 'plan'; plan: ResearchPlan }
  | { type: 'sources'; sources: ResearchSource[] }
  | {
      type: 'council';
      councilReports: CouncilSpecialistReport[];
    }
  | {
      type: 'verification';
      claims: VerifiedClaim[];
      debatePoints: CouncilDebatePoint[];
      contradictionsAndGaps: ContradictionOrGap[];
    }
  | {
      type: 'gaps';
      candidateGaps: CandidateResearchGap[];
    }
  | {
      type: 'knowledge_graph';
      knowledgeGraph: {
        nodes: KnowledgeGraphNode[];
        edges: KnowledgeGraphEdge[];
      };
    }
  | {
      type: 'complete';
      dossier: ResearchDossier;
      tokenCost?: number;
      tokenBalance?: number;
    }
  | { type: 'error'; message: string };

const INITIAL_TRACES: AgentTrace[] = [
  {
    agentId: 'strategist',
    agentName: 'Research Planning Agent',
    role: 'Question decomposition, methodology design & specialist council selection',
    status: 'pending',
  },
  {
    agentId: 'discovery',
    agentName: 'Discovery & Multilingual RAG Agent',
    role: 'Federated search (OpenAlex, Crossref, arXiv, Web, Library & EN/FR/PT/AR)',
    status: 'pending',
  },
  {
    agentId: 'council_specialists',
    agentName: 'Autonomous Research Council',
    role: 'Multidisciplinary specialist agents investigating independent evidence lenses',
    status: 'pending',
  },
  {
    agentId: 'debate_verification',
    agentName: 'Debate & Evidence Verification Engine',
    role: 'Inter-agent challenge, epistemic classification & claim-level traceability',
    status: 'pending',
  },
  {
    agentId: 'gap_discovery',
    agentName: 'Research Gap Discovery Engine',
    role: 'Underexplored intersection detection & candidate research opportunities',
    status: 'pending',
  },
  {
    agentId: 'knowledge_graph',
    agentName: 'Knowledge Graph Agent',
    role: 'Entity resolution & relational knowledge network construction',
    status: 'pending',
  },
  {
    agentId: 'synthesis_policy',
    agentName: 'Policy & Synthesis Agent',
    role: 'Consolidated assessment, clickable claim provenance & policy implications',
    status: 'pending',
  },
];

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    const match = raw.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (match) {
      try {
        return JSON.parse(match[0]) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

export async function detectCandidateGaps(
  question: string,
  sources: ResearchSource[],
  onModelCall?: () => void
): Promise<CandidateResearchGap[]> {
  if (sources.length === 0) return [];
  const ai = getGeminiClient();
  const corpus = sources
    .slice(0, 14)
    .map(
      (s) =>
        `[${s.id}] (${s.year ?? 'n.d.'}, ${s.origin}) ${s.title} — ${s.abstract.slice(0, 350)}`
    )
    .join('\n');

  onModelCall?.();
  const resp = await withRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `You are the Research Gap & Scientific Discovery Engine.
Analyze the retrieved literature for: "${question}".
Identify 3 to 4 **candidate research gaps** (underexplored intersections, missing empirical linkages, geographic/methodological blind spots).
IMPORTANT SCIENTIFIC INTEGRITY RULE: Label all opportunities strictly as candidate research gaps based on observed coverage, and provide an explicit coverageCaveat explaining that broader archival or non-indexed literature may still exist.

Retrieved Sources:
${corpus}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              title: { type: Type.STRING },
              intersection: { type: Type.STRING },
              rationale: { type: Type.STRING },
              evidenceSummary: { type: Type.STRING },
              proposedQuestions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              noveltySignal: { type: Type.STRING },
              relatedSourceIds: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              coverageCaveat: { type: Type.STRING },
            },
            required: [
              'id',
              'title',
              'intersection',
              'rationale',
              'evidenceSummary',
              'proposedQuestions',
              'noveltySignal',
              'relatedSourceIds',
              'coverageCaveat',
            ],
          },
        },
      },
    })
  );

  const validIds = new Set(sources.map((s) => s.id));
  const raw = safeJsonParse<CandidateResearchGap[]>(resp.text, []);
  return raw.map((g, i) => ({
    ...g,
    id: g.id || `GAP-${i + 1}`,
    noveltySignal: g.noveltySignal === 'high' ? 'high' : 'moderate',
    relatedSourceIds: (g.relatedSourceIds || []).filter((id) => validIds.has(id)),
    coverageCaveat:
      g.coverageCaveat ||
      `Candidate gap inferred from ${sources.length} retrieved federated records; additional domain-specific repository screening recommended.`,
  }));
}

export async function runAutonomousResearchPipeline(
  params: {
    id: string;
    question: string;
    methodology: ResearchMethodology;
    africaFirst: boolean;
    multilingual?: boolean;
    libraryDocuments: LibraryDocument[];
  },
  emit: (event: PipelineEvent) => void,
  onUsage?: (delta: {
    modelCalls?: number;
    webGroundingUsed?: boolean;
    multilingualUsed?: boolean;
  }) => void
): Promise<ResearchDossier> {
  const {
    id,
    question,
    methodology,
    africaFirst,
    multilingual = false,
    libraryDocuments,
  } = params;
  const createdAt = new Date().toISOString();
  const ai = getGeminiClient();

  const traces: AgentTrace[] = INITIAL_TRACES.map((t) => ({ ...t }));
  const updateTrace = (agentId: AgentId, patch: Partial<AgentTrace>) => {
    const idx = traces.findIndex((t) => t.agentId === agentId);
    if (idx !== -1) {
      traces[idx] = { ...traces[idx], ...patch };
    }
    emit({ type: 'trace', traces: traces.map((t) => ({ ...t })) });
  };

  const dossier: ResearchDossier = {
    id,
    question,
    methodology,
    africaFirst,
    councilMode: true,
    multilingual,
    createdAt,
    status: 'running',
    sources: [],
    councilReports: [],
    debatePoints: [],
    candidateGaps: [],
    claims: [],
    contradictionsAndGaps: [],
    knowledgeGraph: { nodes: [], edges: [] },
    executiveSummary: '',
    sections: [],
    policyImplications: [],
    qualityMetrics: {
      sourceCount: 0,
      peerReviewedCount: 0,
      openAccessCount: 0,
      verifiedClaimCount: 0,
      conflictCount: 0,
      citationTraceabilityPct: 0,
      africanSourceCount: 0,
      candidateGapCount: 0,
      reviewNotice:
        'Automated evidence metrics reflect retrieved source coverage and citation mapping; they do not replace formal human academic peer review.',
    },
    agentTraces: traces,
  };

  try {
    // ------------------------------------------------------------------
    // 1. RESEARCH PLANNING AGENT + COUNCIL CONVENING
    // ------------------------------------------------------------------
    updateTrace('strategist', {
      status: 'running',
      startedAt: new Date().toISOString(),
    });

    onUsage?.({ modelCalls: 1 });
    const planResp = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are the Research Planning Agent in an enterprise AI Research Operating System.
Decompose the research question into objectives, sub-questions, search queries, and select 4 specialized disciplinary agents to convene on the Research Council (e.g., Economics Agent, Labour Market Agent, AI & Emerging Technology Agent, African Development Policy Agent, Epidemiology Agent, etc., tailored specifically to the question).
Research Question: "${question}"
Methodology: "${methodology}"
Regional Priority: ${africaFirst ? 'Africa-First Intelligence & Global Comparative' : 'Global Comparative'}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              interpretedIntent: { type: Type.STRING },
              methodologyRationale: { type: Type.STRING },
              objectives: { type: Type.ARRAY, items: { type: Type.STRING } },
              subQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
              searchQueries: { type: Type.ARRAY, items: { type: Type.STRING } },
              regionalScope: { type: Type.STRING },
              councilDisciplines: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'interpretedIntent',
              'methodologyRationale',
              'objectives',
              'subQuestions',
              'searchQueries',
              'regionalScope',
              'councilDisciplines',
            ],
          },
        },
      })
    );

    const plan = safeJsonParse<ResearchPlan>(planResp.text, {
      interpretedIntent: question,
      methodologyRationale: `Structured ${methodology.replace(/_/g, ' ')} investigation.`,
      objectives: ['Synthesize verified literature', 'Audit evidence contradictions and gaps'],
      subQuestions: [question],
      searchQueries: [question],
      regionalScope: africaFirst ? 'Africa-First & Global Comparative' : 'Global',
      councilDisciplines: [
        'Economics & Policy Specialist',
        'Domain Technical Specialist',
        'Quantitative Methodology Specialist',
        'Regional Institutional Specialist',
      ],
    });
    if (!plan.searchQueries?.length) plan.searchQueries = [question];
    if (!plan.councilDisciplines?.length) {
      plan.councilDisciplines = [
        'Economics & Policy Specialist',
        'Domain Technical Specialist',
        'Quantitative Methodology Specialist',
        'Regional Institutional Specialist',
      ];
    }

    dossier.plan = plan;
    emit({ type: 'plan', plan });
    updateTrace('strategist', {
      status: 'completed',
      completedAt: new Date().toISOString(),
      summary: `Convened ${plan.councilDisciplines.length} council specialists and generated ${plan.searchQueries.length} search queries.`,
    });

    // ------------------------------------------------------------------
    // 2. FEDERATED DISCOVERY & MULTILINGUAL RAG
    // ------------------------------------------------------------------
    updateTrace('discovery', {
      status: 'running',
      startedAt: new Date().toISOString(),
    });

    const [discoveryRes, libraryHits] = await Promise.all([
      federatedDiscover({
        queries: plan.searchQueries.slice(0, 2),
        africaFirst,
        includeOpenAlex: true,
        includeCrossref: true,
        includeArxiv: true,
        includeWebGrounding: true,
        multilingual,
        languages: multilingual ? ['en', 'fr', 'pt', 'ar'] : ['en'],
        maxResults: 16,
        onModelCall: () => onUsage?.({ modelCalls: 1 }),
      }),
      Promise.resolve(retrieveRelevantLibrarySources(question, libraryDocuments, 4)),
    ]);
    onUsage?.({
      webGroundingUsed: discoveryRes.webGroundingUsed,
      multilingualUsed: discoveryRes.multilingualUsed,
    });

    let sources = deduplicateAndRankSources(
      [...libraryHits, ...discoveryRes.sources],
      18
    );

    if (sources.length < 3) {
      const broadQuery = question
        .replace(/[^\w\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3)
        .slice(0, 5)
        .join(' ');
      if (broadQuery) {
        const retryRes = await federatedDiscover({
          queries: [broadQuery],
          africaFirst,
          includeOpenAlex: true,
          includeCrossref: true,
          includeArxiv: true,
          includeWebGrounding: true,
          maxResults: 12,
          onModelCall: () => onUsage?.({ modelCalls: 1 }),
        });
        if (retryRes.webGroundingUsed) {
          onUsage?.({ webGroundingUsed: true });
        }
        sources = deduplicateAndRankSources([...sources, ...retryRes.sources], 18);
      }
    }

    dossier.sources = sources;
    emit({ type: 'sources', sources });

    const africanCount = sources.filter((s) => s.isAfricanContext).length;
    updateTrace('discovery', {
      status: 'completed',
      completedAt: new Date().toISOString(),
      summary: `Retrieved ${sources.length} deduplicated sources (${africanCount} Africa-context${multilingual ? ', multilingual EN/FR/PT/AR' : ''}).`,
    });

    const sourceCorpus = sources
      .map(
        (s) =>
          `[${s.id}] Title: ${s.title}${s.originalTitle ? ` (Original [${s.language}]: ${s.originalTitle})` : ''}\nAuthors: ${s.authors.join(', ')}\nYear: ${s.year ?? 'n.d.'}\nVenue: ${s.venue} (${s.origin})\nDOI: ${s.doi || 'N/A'}\nURL: ${s.url}\nAbstract/Excerpt: ${s.abstract}`
      )
      .join('\n\n---\n\n');

    const validSourceIds = new Set(sources.map((s) => s.id));

    // ------------------------------------------------------------------
    // 3. AUTONOMOUS RESEARCH COUNCIL (SPECIALISTS)
    // ------------------------------------------------------------------
    updateTrace('council_specialists', {
      status: 'running',
      startedAt: new Date().toISOString(),
    });

    onUsage?.({ modelCalls: 1 });
    const councilResp = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are orchestrating the Autonomous Research Council for: "${question}".
Activate these 4 specialized agents: ${plan.councilDisciplines!.join(', ')}.
Each specialist agent must independently investigate the retrieved corpus through their disciplinary lens, cite exact source IDs ([S1]..[Sn]) from the corpus, and note disciplinary caveats. Never invent citations.

Institutional Briefing Context:
${discoveryRes.briefingNotes || 'None'}

Retrieved Source Corpus:
${sourceCorpus}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                specialistName: { type: Type.STRING },
                discipline: { type: Type.STRING },
                focusArea: { type: Type.STRING },
                keyFindings: { type: Type.ARRAY, items: { type: Type.STRING } },
                methodologyLens: { type: Type.STRING },
                supportingSourceIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                caveats: { type: Type.STRING },
              },
              required: [
                'specialistName',
                'discipline',
                'focusArea',
                'keyFindings',
                'methodologyLens',
                'supportingSourceIds',
                'caveats',
              ],
            },
          },
        },
      })
    );

    const councilReports = safeJsonParse<CouncilSpecialistReport[]>(
      councilResp.text,
      []
    ).map((r) => ({
      ...r,
      supportingSourceIds: (r.supportingSourceIds || []).filter((id) =>
        validSourceIds.has(id)
      ),
    }));

    dossier.councilReports = councilReports;
    emit({ type: 'council', councilReports });
    updateTrace('council_specialists', {
      status: 'completed',
      completedAt: new Date().toISOString(),
      summary: `${councilReports.length} specialist agents completed independent disciplinary investigations.`,
    });

    // ------------------------------------------------------------------
    // 4. RESEARCH DEBATE ENGINE + EVIDENCE TRACEABILITY VERIFICATION
    // ------------------------------------------------------------------
    updateTrace('debate_verification', {
      status: 'running',
      startedAt: new Date().toISOString(),
    });

    onUsage?.({ modelCalls: 1 });
    const verResp = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are the Research Debate & Evidence Verification Engine.
1. Run an explicit Research Debate comparing the Council Specialists' reports: identify 2-4 key analytical tensions, disagreements, or consensus points across disciplines.
2. Perform forensic Claim-Level Verification for 5-8 core claims, providing all Evidence Traceability fields:
   - classification: "established_fact" | "evidence_backed_conclusion" | "interpretation" | "hypothesis" | "conflicting_evidence"
   - supportingPassage: direct quote or tight evidence paraphrase from the source abstract/excerpt
   - sourceMethodology: methodology observed in the cited sources (e.g., panel econometrics, systematic review, qualitative policy analysis)
   - sourceLimitations: explicit scope or methodological limitations of the cited studies
   - reasoningChain: how the verification engine arrived at the epistemic classification
   - supportingSourceIds & contradictingSourceIds strictly matching [S1]..[Sn].
3. Log explicit contradictions, limitations, and gaps.

Council Reports:
${JSON.stringify(councilReports, null, 2)}

Retrieved Source Corpus:
${sourceCorpus}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              debatePoints: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    topic: { type: Type.STRING },
                    perspectives: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          agent: { type: Type.STRING },
                          position: { type: Type.STRING },
                          sourceIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                        },
                        required: ['agent', 'position', 'sourceIds'],
                      },
                    },
                    synthesisResolution: { type: Type.STRING },
                    consensusLevel: { type: Type.STRING },
                  },
                  required: [
                    'id',
                    'topic',
                    'perspectives',
                    'synthesisResolution',
                    'consensusLevel',
                  ],
                },
              },
              claims: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    statement: { type: Type.STRING },
                    classification: { type: Type.STRING },
                    confidence: { type: Type.STRING },
                    confidenceReason: { type: Type.STRING },
                    supportingSourceIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                    contradictingSourceIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                    verificationNote: { type: Type.STRING },
                    supportingPassage: { type: Type.STRING },
                    sourceMethodology: { type: Type.STRING },
                    sourceLimitations: { type: Type.STRING },
                    reasoningChain: { type: Type.STRING },
                  },
                  required: [
                    'id',
                    'statement',
                    'classification',
                    'confidence',
                    'confidenceReason',
                    'supportingSourceIds',
                    'verificationNote',
                    'supportingPassage',
                    'sourceMethodology',
                    'sourceLimitations',
                    'reasoningChain',
                  ],
                },
              },
              contradictionsAndGaps: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    type: { type: Type.STRING },
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    sourceIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ['type', 'title', 'description', 'sourceIds'],
                },
              },
            },
            required: ['debatePoints', 'claims', 'contradictionsAndGaps'],
          },
        },
      })
    );

    const verData = safeJsonParse<{
      debatePoints: CouncilDebatePoint[];
      claims: VerifiedClaim[];
      contradictionsAndGaps: ContradictionOrGap[];
    }>(verResp.text, {
      debatePoints: [],
      claims: [],
      contradictionsAndGaps: [],
    });

    const validClassifications = new Set<EpistemicClassification>([
      'established_fact',
      'evidence_backed_conclusion',
      'interpretation',
      'hypothesis',
      'conflicting_evidence',
    ]);

    const cleanedClaims: VerifiedClaim[] = (verData.claims || []).map((c, idx) => {
      const supporting = (c.supportingSourceIds || []).filter((sid) =>
        validSourceIds.has(sid)
      );
      const contradicting = (c.contradictingSourceIds || []).filter((sid) =>
        validSourceIds.has(sid)
      );
      let classification: EpistemicClassification = validClassifications.has(
        c.classification as EpistemicClassification
      )
        ? (c.classification as EpistemicClassification)
        : 'interpretation';
      if (
        supporting.length === 0 &&
        (classification === 'established_fact' ||
          classification === 'evidence_backed_conclusion')
      ) {
        classification = 'hypothesis';
      }
      return {
        ...c,
        id: c.id || `C${idx + 1}`,
        classification,
        confidence:
          c.confidence === 'high' ||
          c.confidence === 'moderate' ||
          c.confidence === 'low'
            ? c.confidence
            : supporting.length >= 2
              ? 'high'
              : supporting.length === 1
                ? 'moderate'
                : 'low',
        supportingSourceIds: supporting,
        contradictingSourceIds: contradicting,
      };
    });

    const cleanedDebates: CouncilDebatePoint[] = (verData.debatePoints || []).map(
      (d, idx) => ({
        ...d,
        id: d.id || `D${idx + 1}`,
        consensusLevel:
          d.consensusLevel === 'consensus' ||
          d.consensusLevel === 'partial_agreement' ||
          d.consensusLevel === 'unresolved_tension'
            ? d.consensusLevel
            : 'partial_agreement',
        perspectives: (d.perspectives || []).map((p) => ({
          ...p,
          sourceIds: (p.sourceIds || []).filter((sid) => validSourceIds.has(sid)),
        })),
      })
    );

    const cleanedGaps: ContradictionOrGap[] = (
      verData.contradictionsAndGaps || []
    ).map((g) => ({
      type:
        g.type === 'contradiction' ||
        g.type === 'research_gap' ||
        g.type === 'limitation'
          ? g.type
          : 'research_gap',
      title: g.title,
      description: g.description,
      sourceIds: (g.sourceIds || []).filter((sid) => validSourceIds.has(sid)),
    }));

    dossier.claims = cleanedClaims;
    dossier.debatePoints = cleanedDebates;
    dossier.contradictionsAndGaps = cleanedGaps;
    emit({
      type: 'verification',
      claims: cleanedClaims,
      debatePoints: cleanedDebates,
      contradictionsAndGaps: cleanedGaps,
    });

    updateTrace('debate_verification', {
      status: 'completed',
      completedAt: new Date().toISOString(),
      summary: `Audited ${cleanedClaims.length} traceable claims and ${cleanedDebates.length} council debate points.`,
    });

    // ------------------------------------------------------------------
    // 5, 6, 7 IN PARALLEL: GAP DISCOVERY + KNOWLEDGE GRAPH + SYNTHESIS
    // ------------------------------------------------------------------
    updateTrace('gap_discovery', {
      status: 'running',
      startedAt: new Date().toISOString(),
    });
    updateTrace('knowledge_graph', {
      status: 'running',
      startedAt: new Date().toISOString(),
    });
    updateTrace('synthesis_policy', {
      status: 'running',
      startedAt: new Date().toISOString(),
    });

    const gapsPromise = detectCandidateGaps(question, sources, () =>
      onUsage?.({ modelCalls: 1 })
    );

    onUsage?.({ modelCalls: 1 });
    const kgPromise = withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Extract a clean knowledge graph (12-18 nodes, 14-24 directed edges) connecting real entities in the retrieved sources and claims for: "${question}".
Allowed node types: "publication", "researcher", "institution", "concept", "policy", "country", "technology", "dataset".

Sources:
${sources
  .slice(0, 10)
  .map(
    (s) =>
      `[${s.id}] ${s.title} | Authors: ${s.authors.slice(0, 2).join(', ')} | Institutions: ${(s.institutions || []).join(', ')}`
  )
  .join('\n')}

Verified Claims:
${cleanedClaims.map((c) => `${c.id}: ${c.statement}`).join('\n')}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              nodes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    label: { type: Type.STRING },
                    type: { type: Type.STRING },
                    description: { type: Type.STRING },
                    sourceIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ['id', 'label', 'type'],
                },
              },
              edges: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    source: { type: Type.STRING },
                    target: { type: Type.STRING },
                    relation: { type: Type.STRING },
                  },
                  required: ['id', 'source', 'target', 'relation'],
                },
              },
            },
            required: ['nodes', 'edges'],
          },
        },
      })
    );

    onUsage?.({ modelCalls: 1 });
    const synthesisPromise = withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are the Policy Intelligence & Consolidated Synthesis Agent.
Synthesize the Research Council's findings, debate resolutions, and verified claims into a consolidated report for: "${question}".
${africaFirst ? 'Prioritize actionable African policy, institutional, and regional socioeconomic intelligence alongside global comparative benchmarks.' : ''}

STRICT EVIDENCE TRACEABILITY RULES:
- Cite sources inline using [S1], [S2], etc., strictly matching retrieved sources.
- Link each report section to the exact verified claim IDs (linkedClaimIds, e.g., ["C1", "C2"]) that support its arguments so users can click any section to inspect forensic provenance.

Verified Claims:
${JSON.stringify(cleanedClaims, null, 2)}

Council Debate Points:
${JSON.stringify(cleanedDebates, null, 2)}

Retrieved Sources:
${sourceCorpus}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              executiveSummary: { type: Type.STRING },
              sections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    heading: { type: Type.STRING },
                    content: { type: Type.STRING },
                    citedSourceIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                    linkedClaimIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ['heading', 'content', 'citedSourceIds', 'linkedClaimIds'],
                },
              },
              policyImplications: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['executiveSummary', 'sections', 'policyImplications'],
          },
        },
      })
    );

    const [candidateGaps, kgResp, synResp] = await Promise.all([
      gapsPromise,
      kgPromise,
      synthesisPromise,
    ]);

    dossier.candidateGaps = candidateGaps;
    emit({ type: 'gaps', candidateGaps });
    updateTrace('gap_discovery', {
      status: 'completed',
      completedAt: new Date().toISOString(),
      summary: `Identified ${candidateGaps.length} candidate research gaps with explicit coverage caveats.`,
    });

    const kgRaw = safeJsonParse<{
      nodes: KnowledgeGraphNode[];
      edges: KnowledgeGraphEdge[];
    }>(kgResp.text, { nodes: [], edges: [] });

    const validNodeIds = new Set(kgRaw.nodes.map((n) => n.id));
    const cleanedNodes = (kgRaw.nodes || []).slice(0, 22).map((n) => ({
      ...n,
      sourceIds: (n.sourceIds || []).filter((sid) => validSourceIds.has(sid)),
    }));
    const cleanedEdges = (kgRaw.edges || []).filter(
      (e) => validNodeIds.has(e.source) && validNodeIds.has(e.target) && e.source !== e.target
    );

    dossier.knowledgeGraph = { nodes: cleanedNodes, edges: cleanedEdges };
    emit({ type: 'knowledge_graph', knowledgeGraph: dossier.knowledgeGraph });
    updateTrace('knowledge_graph', {
      status: 'completed',
      completedAt: new Date().toISOString(),
      summary: `Constructed graph with ${cleanedNodes.length} entities and ${cleanedEdges.length} typed relations.`,
    });

    const validClaimIds = new Set(cleanedClaims.map((c) => c.id));
    const synData = safeJsonParse<{
      executiveSummary: string;
      sections: ReportSection[];
      policyImplications: string[];
    }>(synResp.text, {
      executiveSummary: 'Research synthesis completed based on retrieved academic and institutional sources.',
      sections: [],
      policyImplications: [],
    });

    dossier.executiveSummary = synData.executiveSummary;
    dossier.sections = (synData.sections || []).map((sec) => ({
      ...sec,
      citedSourceIds: (sec.citedSourceIds || []).filter((sid) =>
        validSourceIds.has(sid)
      ),
      linkedClaimIds: (sec.linkedClaimIds || []).filter((cid) =>
        validClaimIds.has(cid)
      ),
    }));
    dossier.policyImplications = synData.policyImplications || [];

    const citedClaimsCount = cleanedClaims.filter(
      (c) => c.supportingSourceIds.length > 0
    ).length;
    const traceabilityPct = computeCitationTraceabilityPct(cleanedClaims);

    dossier.qualityMetrics = {
      sourceCount: sources.length,
      peerReviewedCount: sources.filter(
        (s) => s.origin === 'openalex' || s.origin === 'crossref'
      ).length,
      openAccessCount: sources.filter((s) => s.openAccess === true).length,
      verifiedClaimCount: citedClaimsCount,
      conflictCount: cleanedGaps.filter((g) => g.type === 'contradiction').length,
      citationTraceabilityPct: traceabilityPct,
      africanSourceCount: africanCount,
      candidateGapCount: candidateGaps.length,
      reviewNotice:
        'Automated evidence metrics reflect retrieved source coverage and citation mapping; they do not replace formal human academic peer review.',
    };

    updateTrace('synthesis_policy', {
      status: 'completed',
      completedAt: new Date().toISOString(),
      summary: `Compiled ${dossier.sections.length} traceable sections and ${dossier.policyImplications.length} policy recommendations.`,
    });

    dossier.completedAt = new Date().toISOString();
    dossier.status = 'completed';
    dossier.agentTraces = traces;
    emit({ type: 'complete', dossier });
    return dossier;
  } catch (err: unknown) {
    const message = formatGeminiError(err).message;
    dossier.status = 'failed';
    dossier.error = message;
    for (const t of traces) {
      if (t.status === 'running') t.status = 'error';
    }
    emit({ type: 'trace', traces });
    emit({ type: 'error', message });
    return dossier;
  }
}
