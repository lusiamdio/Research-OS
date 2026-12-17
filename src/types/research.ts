export type ResearchMethodology =
  | 'deep_research'
  | 'systematic_review'
  | 'policy_analysis'
  | 'comparative_research'
  | 'mixed_methods'
  | 'scoping_review';

export type EpistemicClassification =
  | 'established_fact'
  | 'evidence_backed_conclusion'
  | 'interpretation'
  | 'hypothesis'
  | 'conflicting_evidence';

export type SourceOrigin =
  | 'openalex'
  | 'crossref'
  | 'arxiv'
  | 'web_grounding'
  | 'library_document';

export type CitationFormat = 'APA' | 'Harvard' | 'Chicago' | 'IEEE';

export interface ResearchSource {
  id: string;
  title: string;
  originalTitle?: string;
  language?: string;
  authors: string[];
  year: number | null;
  venue: string;
  doi?: string;
  url: string;
  abstract: string;
  citationCount?: number;
  openAccess?: boolean;
  origin: SourceOrigin;
  retrievedAt: string;
  relevanceScore: number;
  isAfricanContext: boolean;
  institutions?: string[];
  license?: string;
  methodologyNote?: string;
}

export type AgentId =
  | 'strategist'
  | 'discovery'
  | 'council_specialists'
  | 'debate_verification'
  | 'gap_discovery'
  | 'knowledge_graph'
  | 'synthesis_policy';

export interface AgentTrace {
  agentId: AgentId;
  agentName: string;
  role: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  startedAt?: string;
  completedAt?: string;
  summary?: string;
  metrics?: Record<string, string | number>;
}

export interface CouncilSpecialistReport {
  specialistName: string;
  discipline: string;
  focusArea: string;
  keyFindings: string[];
  methodologyLens: string;
  supportingSourceIds: string[];
  caveats: string;
}

export interface CouncilDebatePoint {
  id: string;
  topic: string;
  perspectives: Array<{
    agent: string;
    position: string;
    sourceIds: string[];
  }>;
  synthesisResolution: string;
  consensusLevel: 'consensus' | 'partial_agreement' | 'unresolved_tension';
}

export interface CandidateResearchGap {
  id: string;
  title: string;
  intersection: string;
  rationale: string;
  evidenceSummary: string;
  proposedQuestions: string[];
  noveltySignal: 'high' | 'moderate';
  relatedSourceIds: string[];
  coverageCaveat: string;
}

export interface ResearchPlan {
  interpretedIntent: string;
  methodologyRationale: string;
  objectives: string[];
  subQuestions: string[];
  searchQueries: string[];
  regionalScope: string;
  councilDisciplines?: string[];
}

export interface VerifiedClaim {
  id: string;
  statement: string;
  classification: EpistemicClassification;
  confidence: 'high' | 'moderate' | 'low';
  confidenceReason: string;
  supportingSourceIds: string[];
  contradictingSourceIds?: string[];
  verificationNote: string;
  supportingPassage?: string;
  sourceMethodology?: string;
  sourceLimitations?: string;
  reasoningChain?: string;
}

export interface ContradictionOrGap {
  type: 'contradiction' | 'research_gap' | 'limitation';
  title: string;
  description: string;
  sourceIds: string[];
}

export type KnowledgeNodeType =
  | 'publication'
  | 'researcher'
  | 'institution'
  | 'concept'
  | 'policy'
  | 'country'
  | 'technology'
  | 'dataset';

export interface KnowledgeGraphNode {
  id: string;
  label: string;
  type: KnowledgeNodeType;
  description?: string;
  sourceIds?: string[];
}

export interface KnowledgeGraphEdge {
  id: string;
  source: string;
  target: string;
  relation: string;
  weight?: number;
}

export interface ReportSection {
  heading: string;
  content: string;
  citedSourceIds: string[];
  linkedClaimIds?: string[];
}

export interface ResearchQualityMetrics {
  sourceCount: number;
  peerReviewedCount: number;
  openAccessCount: number;
  verifiedClaimCount: number;
  conflictCount: number;
  citationTraceabilityPct: number;
  africanSourceCount: number;
  candidateGapCount: number;
  reviewNotice: string;
}

export interface ResearchDossier {
  id: string;
  question: string;
  methodology: ResearchMethodology;
  africaFirst: boolean;
  councilMode?: boolean;
  multilingual?: boolean;
  createdAt: string;
  completedAt?: string;
  status: 'running' | 'completed' | 'failed';
  plan?: ResearchPlan;
  sources: ResearchSource[];
  councilReports?: CouncilSpecialistReport[];
  debatePoints?: CouncilDebatePoint[];
  candidateGaps?: CandidateResearchGap[];
  claims: VerifiedClaim[];
  contradictionsAndGaps: ContradictionOrGap[];
  knowledgeGraph: {
    nodes: KnowledgeGraphNode[];
    edges: KnowledgeGraphEdge[];
  };
  executiveSummary: string;
  sections: ReportSection[];
  policyImplications: string[];
  qualityMetrics: ResearchQualityMetrics;
  agentTraces: AgentTrace[];
  tokenCost?: number;
  tokenLevelLabel?: string;
  error?: string;
}

export interface DocumentChunk {
  id: string;
  index: number;
  text: string;
}

export interface LibraryDocument {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  uploadedAt: string;
  collection: string;
  wordCount: number;
  chunkCount: number;
  chunks: DocumentChunk[];
  rawText: string;
}

export interface DatasetRecord {
  id: string;
  name: string;
  sourceLabel: string;
  createdAt: string;
  columns: string[];
  rows: Record<string, string | number>[];
}

export type AfricanRegion =
  | 'North Africa'
  | 'West Africa'
  | 'East Africa'
  | 'Central Africa'
  | 'Southern Africa';

export interface AfricanCountryMeta {
  name: string;
  iso2: string;
  iso3: string;
  region: AfricanRegion;
  capital: string;
  languages: string[];
}

export interface CountryIndicatorPoint {
  code: string;
  label: string;
  category:
    | 'Economy'
    | 'Education'
    | 'Governance'
    | 'Technology'
    | 'Development'
    | 'Investment';
  unit: string;
  latestYear: number | null;
  latestValue: number | null;
  series: Array<{ year: number; value: number }>;
}

export interface CountryObservatoryProfile {
  country: AfricanCountryMeta;
  retrievedAt: string;
  indicators: CountryIndicatorPoint[];
  researchMetrics: {
    totalIndexedWorks: number;
    recentWorksCount: number;
    topInstitutions: Array<{ name: string; worksCount: number }>;
    recentPublications: Array<{
      title: string;
      year: number | null;
      doi?: string;
      url: string;
      citations: number;
      venue: string;
    }>;
  };
  intelligenceBrief?: {
    summary: string;
    categories: Array<{
      category: string;
      assessment: string;
    }>;
  };
}

export type ReaderFontSize = 'sm' | 'md' | 'lg' | 'xl';
export type ReaderLineSpacing = 'compact' | 'standard' | 'relaxed' | 'loose';

export interface ReaderTypographySettings {
  fontSize: ReaderFontSize;
  lineSpacing: ReaderLineSpacing;
}

export type AuthAccessTier = 'individual' | 'institutional' | 'administrator';

export type ResearchRoleOption =
  | 'Academic researcher'
  | 'University student'
  | 'Research professional'
  | 'Policy analyst'
  | 'Government official'
  | 'Corporate R&D professional'
  | 'Institutional administrator';

export type ResearchInterestOption =
  | 'Artificial Intelligence'
  | 'Public Policy'
  | 'Economics'
  | 'Governance'
  | 'Education'
  | 'Climate & Sustainability'
  | 'Health Sciences'
  | 'International Relations'
  | 'Engineering'
  | 'Social Sciences';

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  country: string;
  organisation: string;
  role: ResearchRoleOption;
  accessTier: AuthAccessTier;
  interests: ResearchInterestOption[];
  orcidId?: string;
  orcidVerifiedName?: string;
  mfaEnabled: boolean;
  onboardingCompleted: boolean;
  ssoProvider?:
    | 'credentials'
    | 'ory'
    | 'google'
    | 'microsoft'
    | 'institutional_sso'
    | 'orcid';
  tokenBalance: number;
  welcomeBonusGranted?: boolean;
  createdAt: string;
  lastLoginAt: string;
}

export interface TokenTransaction {
  id: string;
  userId: string;
  kind: 'welcome_grant' | 'purchase' | 'research_spend' | 'admin_adjustment';
  tokensDelta: number;
  balanceAfter: number;
  amountUsdCents?: number | null;
  referenceId?: string | null;
  description: string;
  createdAt: string;
}

export interface InstitutionSsoDirectory {
  domain: string;
  name: string;
  country: string;
  protocol: 'SAML 2.0' | 'OIDC';
}

export interface PlatformPolicyState {
  requireInstitutionalMfa: boolean;
  allowSelfRegistration: boolean;
  enforceOrcidForPublish: boolean;
  defaultDataResidency: string;
}

export type WorkspaceView =
  | 'command_centre'
  | 'discover'
  | 'african_observatory'
  | 'knowledge_graph'
  | 'data_lab'
  | 'research_studio'
  | 'knowledge_library'
  | 'architecture'
  | 'admin_console';
