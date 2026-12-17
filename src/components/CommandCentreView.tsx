import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookMarked,
  BookOpen,
  Braces,
  CheckCircle2,
  Clock,
  Coins,
  Compass,
  Download,
  ExternalLink,
  Globe,
  Languages,
  Loader2,
  MessageSquareWarning,
  Network,
  Play,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  AgentTrace,
  CitationFormat,
  EpistemicClassification,
  ReaderTypographySettings,
  ResearchDossier,
  ResearchMethodology,
  ResearchSource,
  UserProfile,
  VerifiedClaim,
  WorkspaceView,
} from '../types/research';
import {
  downloadTextFile,
  epistemicLabel,
  exportDossierBibtex,
  exportDossierJsonBundle,
  exportDossierMarkdown,
  formatCitation,
  type ScholarAttribution,
} from '../utils/citations';
import {
  ReaderTypographyControls,
  getReaderProseClasses,
} from './ReaderTypographyControls';
import { estimateResearchTokenCost } from '../utils/tokenPricing';

interface CommandCentreViewProps {
  activeDossier: ResearchDossier | null;
  isRunning: boolean;
  errorMsg: string | null;
  onStartResearch: (params: {
    question: string;
    methodology: ResearchMethodology;
    africaFirst: boolean;
    multilingual: boolean;
  }) => void;
  onNavigate: (view: WorkspaceView) => void;
  citationFormat: CitationFormat;
  typography: ReaderTypographySettings;
  onChangeTypography: (next: ReaderTypographySettings) => void;
  currentUser: UserProfile;
  enforceOrcidForPublish: boolean;
  onRequestOrcidLink: () => void;
  onOpenTokenWallet?: () => void;
}

const METHODOLOGY_OPTIONS: { value: ResearchMethodology; label: string }[] = [
  { value: 'deep_research', label: 'Deep Research Council' },
  { value: 'systematic_review', label: 'Systematic Literature Review' },
  { value: 'policy_analysis', label: 'Policy & Institutional Analysis' },
  { value: 'comparative_research', label: 'Comparative Regional Study' },
  { value: 'mixed_methods', label: 'Mixed-Methods Investigation' },
  { value: 'scoping_review', label: 'Scoping Review' },
];

const SAMPLE_PROMPTS = [
  {
    title: 'AI & Youth Employment in Sub-Saharan Africa',
    question:
      'Assess the impact of artificial intelligence on youth employment, informal sector productivity, and skills transitions in Sub-Saharan Africa over the next ten years.',
    methodology: 'policy_analysis' as ResearchMethodology,
  },
  {
    title: 'Renewable Energy Forecasting & Rural Affordability',
    question:
      'Investigate the intersection of AI-based solar microgrid forecasting, energy policy, and rural household affordability across East and West Africa.',
    methodology: 'comparative_research' as ResearchMethodology,
  },
  {
    title: 'Sovereign Compute & African Data Governance',
    question:
      'What policy frameworks, energy bottlenecks, and regional data governance models (including POPIA and AU Data Policy Framework) shape sovereign AI compute infrastructure in Africa?',
    methodology: 'deep_research' as ResearchMethodology,
  },
];

function epistemicColorClass(c: EpistemicClassification): string {
  switch (c) {
    case 'established_fact':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'evidence_backed_conclusion':
      return 'text-blue-700 dark:text-blue-400';
    case 'interpretation':
      return 'text-slate-700 dark:text-slate-300';
    case 'hypothesis':
      return 'text-amber-700 dark:text-amber-400';
    case 'conflicting_evidence':
      return 'text-red-700 dark:text-red-400';
  }
}

function AgentStatusBadge({ status }: { status: AgentTrace['status'] }) {
  if (status === 'completed') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-3 h-3" />
        Done
      </span>
    );
  }
  if (status === 'running') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 whitespace-nowrap">
        <Loader2 className="w-3 h-3 animate-spin" />
        Running
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 dark:text-red-400 whitespace-nowrap">
        <XCircle className="w-3 h-3" />
        Failed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap">
      <Clock className="w-3 h-3" />
      Queued
    </span>
  );
}

export const CommandCentreView: React.FC<CommandCentreViewProps> = ({
  activeDossier,
  isRunning,
  errorMsg,
  onStartResearch,
  onNavigate,
  citationFormat,
  typography,
  onChangeTypography,
  currentUser,
  enforceOrcidForPublish,
  onRequestOrcidLink,
  onOpenTokenWallet,
}) => {
  const [question, setQuestion] = useState(activeDossier?.question || '');
  const [methodology, setMethodology] = useState<ResearchMethodology>(
    activeDossier?.methodology || 'deep_research'
  );
  const [africaFirst, setAfricaFirst] = useState<boolean>(
    activeDossier?.africaFirst ?? true
  );
  const [multilingual, setMultilingual] = useState<boolean>(
    activeDossier?.multilingual ?? false
  );
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [selectedClaimId, setSelectedClaimId] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    'synthesis' | 'council' | 'gaps' | 'claims' | 'plan'
  >('synthesis');

  useEffect(() => {
    setQuestion(activeDossier?.question || '');
    setMethodology(activeDossier?.methodology || 'deep_research');
    setAfricaFirst(activeDossier?.africaFirst ?? true);
    setMultilingual(activeDossier?.multilingual ?? false);
    setSelectedSourceId(null);
    setSelectedClaimId(null);
  }, [activeDossier?.id]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim() || isRunning) return;
    setSelectedSourceId(null);
    setSelectedClaimId(null);
    setActiveTab('synthesis');
    onStartResearch({
      question: question.trim(),
      methodology,
      africaFirst,
      multilingual,
    });
  };

  const sources: ResearchSource[] = activeDossier?.sources || [];
  const claims: VerifiedClaim[] = activeDossier?.claims || [];
  const selectedSource =
    sources.find((s) => s.id === selectedSourceId) || null;
  const selectedClaim =
    claims.find((c) => c.id === selectedClaimId) || null;

  const scholarAttribution: ScholarAttribution = {
    fullName: currentUser.fullName,
    organisation: currentUser.organisation,
    orcidId: currentUser.orcidId,
    orcidVerifiedName: currentUser.orcidVerifiedName,
  };

  const canPublishExport = !enforceOrcidForPublish || Boolean(currentUser.orcidId);

  const ensureOrcidForExport = (): boolean => {
    if (canPublishExport) {
      setExportNotice(null);
      return true;
    }
    setExportNotice(
      'Publication export policy requires a linked ORCID iD. Link your verified ORCID iD in the sidebar before exporting.'
    );
    return false;
  };

  const handleExportMarkdown = () => {
    if (!activeDossier || !ensureOrcidForExport()) return;
    const md = exportDossierMarkdown(
      activeDossier,
      citationFormat,
      scholarAttribution
    );
    downloadTextFile(
      `silacia-dossier-${activeDossier.id}.md`,
      md,
      'text/markdown;charset=utf-8'
    );
  };

  const handleExportJson = () => {
    if (!activeDossier || !ensureOrcidForExport()) return;
    const json = exportDossierJsonBundle(
      activeDossier,
      citationFormat,
      scholarAttribution
    );
    downloadTextFile(
      `silacia-dossier-${activeDossier.id}.json`,
      json,
      'application/json;charset=utf-8'
    );
  };

  const handleExportBibtex = () => {
    if (!activeDossier || !ensureOrcidForExport()) return;
    const bib = exportDossierBibtex(activeDossier, scholarAttribution);
    downloadTextFile(
      `silacia-citations-${activeDossier.id}.bib`,
      bib,
      'application/x-bibtex;charset=utf-8'
    );
  };

  const proseClasses = getReaderProseClasses(typography);

  const handleInspectSectionClaim = (
    linkedClaimIds?: string[],
    citedSourceIds?: string[]
  ) => {
    if (linkedClaimIds && linkedClaimIds.length > 0) {
      setSelectedSourceId(null);
      setSelectedClaimId(linkedClaimIds[0]);
    } else if (citedSourceIds && citedSourceIds.length > 0) {
      setSelectedClaimId(null);
      setSelectedSourceId(citedSourceIds[0]);
    }
  };

  return (
    <div className="w-full space-y-12">
      {/* Research Question Composer */}
      <section className="w-full space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Autonomous Research Council
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Convene specialist agents, verify evidence passages, and surface candidate research gaps.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs shrink-0">
            <button
              type="button"
              onClick={() => setAfricaFirst((v) => !v)}
              className={`inline-flex items-center gap-1.5 font-medium transition-colors whitespace-nowrap ${
                africaFirst
                  ? 'text-blue-700 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              {africaFirst ? 'Africa-First Priority: On' : 'Global Priority'}
            </button>

            <button
              type="button"
              onClick={() => setMultilingual((v) => !v)}
              className={`inline-flex items-center gap-1.5 font-medium transition-colors whitespace-nowrap ${
                multilingual
                  ? 'text-blue-700 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Languages className="w-3.5 h-3.5" />
              {multilingual ? 'Cross-Language (EN/FR/PT/AR): On' : 'English Only'}
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <textarea
            id="research-question-input"
            rows={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Pose a complex research question or policy inquiry..."
            className="w-full rounded-xl bg-slate-100/70 dark:bg-slate-900/60 px-4 py-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
          />

          {(() => {
            const estimate = estimateResearchTokenCost({
              methodology,
              africaFirst,
              multilingual,
            });
            const isAdmin = currentUser.accessTier === 'administrator';
            return (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Methodology
                  </label>
                  <select
                    value={methodology}
                    onChange={(e) =>
                      setMethodology(e.target.value as ResearchMethodology)
                    }
                    className="rounded-lg bg-slate-100/70 dark:bg-slate-900/60 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 focus:outline-none"
                  >
                    {METHODOLOGY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <span className="inline-flex items-center gap-1.5 text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                    <Coins className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                    {isAdmin
                      ? `${estimate.levelLabel} · Admin Exempt`
                      : `${estimate.min}–${estimate.max} tokens (metered by server work; ${estimate.reserve} reserved)`}
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={!question.trim() || isRunning}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {isRunning ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Council Investigating
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4" />
                      Convene Research Council
                    </>
                  )}
                </button>
              </div>
            );
          })()}
        </form>

        {!activeDossier && !isRunning && (
          <div className="pt-4 space-y-3">
            <p className="text-xs font-medium text-slate-400 dark:text-slate-500">
              Suggested Research Inquiries
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {SAMPLE_PROMPTS.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => {
                    setQuestion(item.question);
                    setMethodology(item.methodology);
                  }}
                  className="text-left group space-y-1 transition-colors"
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400">
                    {item.title}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                    {item.question}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 text-sm text-red-700 dark:text-red-400"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Pipeline Error: </span>
              {errorMsg}
            </div>
          </div>
          {onOpenTokenWallet &&
            currentUser.accessTier !== 'administrator' &&
            errorMsg.toLowerCase().includes('token') && (
              <button
                type="button"
                onClick={onOpenTokenWallet}
                className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Buy Tokens ($3 / 1M)
              </button>
            )}
        </div>
      )}

      {activeDossier && (
        <div className="space-y-10">
          {/* Orchestration & Telemetry */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Council Execution Pipeline
                </h2>
                {activeDossier.plan?.councilDisciplines?.length ? (
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    Specialists: {activeDossier.plan.councilDisciplines.join(' · ')}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs">
                {activeDossier.knowledgeGraph.nodes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onNavigate('knowledge_graph')}
                    className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 whitespace-nowrap shrink-0"
                  >
                    <Network className="w-3.5 h-3.5" />
                    Graph ({activeDossier.knowledgeGraph.nodes.length})
                  </button>
                )}
                {(activeDossier.status === 'completed' ||
                  activeDossier.sources.length > 0) && (
                  <>
                    <button
                      type="button"
                      onClick={handleExportMarkdown}
                      className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export Markdown
                    </button>
                    <button
                      type="button"
                      onClick={handleExportJson}
                      className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 whitespace-nowrap shrink-0"
                    >
                      <Braces className="w-3.5 h-3.5" />
                      Export JSON
                    </button>
                    <button
                      type="button"
                      onClick={handleExportBibtex}
                      className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 whitespace-nowrap shrink-0"
                    >
                      <BookMarked className="w-3.5 h-3.5" />
                      Export BibTeX
                    </button>
                  </>
                )}
              </div>
            </div>

            {exportNotice && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-2.5 rounded-lg"
              >
                <span>{exportNotice}</span>
                <button
                  type="button"
                  onClick={onRequestOrcidLink}
                  className="font-semibold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  Link ORCID iD
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4">
              {activeDossier.agentTraces.map((trace, idx) => (
                <div key={trace.agentId} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      0{idx + 1}. {trace.agentName}
                    </span>
                    <AgentStatusBadge status={trace.status} />
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {trace.summary || trace.role}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Evidence Metrics Strip */}
          {activeDossier.sources.length > 0 && (
            <section className="space-y-2">
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-6">
                <div>
                  <div className="text-xs text-slate-400 dark:text-slate-500">Sources</div>
                  <div className="text-xl font-semibold font-mono-tabular">
                    {activeDossier.sources.length}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400 dark:text-slate-500">Indexed Scholarly</div>
                  <div className="text-xl font-semibold font-mono-tabular">
                    {activeDossier.qualityMetrics.peerReviewedCount}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400 dark:text-slate-500">Africa Context</div>
                  <div className="text-xl font-semibold font-mono-tabular">
                    {activeDossier.qualityMetrics.africanSourceCount}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400 dark:text-slate-500">Extracted Claims</div>
                  <div className="text-xl font-semibold font-mono-tabular">
                    {activeDossier.claims.length}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400 dark:text-slate-500">Debates</div>
                  <div className="text-xl font-semibold font-mono-tabular">
                    {activeDossier.debatePoints?.length || 0}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400 dark:text-slate-500">Candidate Gaps</div>
                  <div className="text-xl font-semibold font-mono-tabular">
                    {activeDossier.candidateGaps?.length || 0}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400 dark:text-slate-500">Traceability</div>
                  <div className="text-xl font-semibold font-mono-tabular text-emerald-700 dark:text-emerald-400">
                    {activeDossier.qualityMetrics.citationTraceabilityPct}%
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                {activeDossier.qualityMetrics.reviewNotice}
              </p>
            </section>
          )}

          {/* Split Workspace: Report & Council Tabs + Forensic Traceability Inspector */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-10 items-start">
            <div className="xl:col-span-7 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-5 text-xs">
                  {(
                    [
                      { id: 'synthesis', label: 'Consolidated Report' },
                      {
                        id: 'council',
                        label: `Council & Debate (${activeDossier.debatePoints?.length || 0})`,
                      },
                      {
                        id: 'gaps',
                        label: `Candidate Gaps (${activeDossier.candidateGaps?.length || 0})`,
                      },
                      {
                        id: 'claims',
                        label: `Evidence Ledger (${claims.length})`,
                      },
                      { id: 'plan', label: 'Plan' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setActiveTab(t.id)}
                      className={`pb-1 font-medium transition-colors whitespace-nowrap ${
                        activeTab === t.id
                          ? 'text-blue-700 dark:text-blue-400 font-semibold'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  <ReaderTypographyControls
                    value={typography}
                    onChange={onChangeTypography}
                  />
                  {activeDossier.status === 'completed' && (
                    <button
                      type="button"
                      onClick={() => onNavigate('research_studio')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      Open Studio
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {activeTab === 'synthesis' && (
                <div className="space-y-8">
                  {!activeDossier.executiveSummary && isRunning ? (
                    <div className="py-12 text-center space-y-3">
                      <Loader2 className="w-6 h-6 animate-spin text-blue-700 dark:text-blue-400 mx-auto" />
                      <p className="text-sm text-slate-500 dark:text-slate-400">
                        Research Council specialists are auditing sources and verifying claims...
                      </p>
                    </div>
                  ) : (
                    <>
                      <header className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 dark:text-slate-500">
                          <span>
                            {activeDossier.methodology.replace(/_/g, ' ')} ·{' '}
                            {activeDossier.africaFirst
                              ? 'Africa-First & Global Comparative'
                              : 'Global Comparative'}
                            {activeDossier.multilingual ? ' · Cross-Language' : ''}
                          </span>
                          {typeof activeDossier.tokenCost === 'number' && (
                            <span className="font-mono-tabular">
                              {activeDossier.tokenLevelLabel
                                ? `${activeDossier.tokenLevelLabel} · `
                                : ''}
                              {activeDossier.tokenCost === 0
                                ? 'Admin Exempt (0 tokens)'
                                : `Charged: ${activeDossier.tokenCost} tokens`}
                            </span>
                          )}
                        </div>
                        <h2 className="text-2xl font-semibold text-slate-900 dark:text-slate-100 text-balance leading-snug">
                          {activeDossier.question}
                        </h2>
                        <p className="text-xs text-blue-700 dark:text-blue-400">
                          Select any section or claim tag to inspect its 7-point forensic provenance.
                        </p>
                      </header>

                      <div className="space-y-2">
                        <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                          Executive Summary
                        </h3>
                        <p
                          className={`${proseClasses} text-slate-800 dark:text-slate-200 font-serif-editorial transition-[font-size,line-height] duration-150`}
                        >
                          {activeDossier.executiveSummary}
                        </p>
                      </div>

                      {activeDossier.sections.map((sec, idx) => (
                        <article
                          key={idx}
                          onClick={() =>
                            handleInspectSectionClaim(
                              sec.linkedClaimIds,
                              sec.citedSourceIds
                            )
                          }
                          className="space-y-2.5 cursor-pointer group"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
                              {idx + 1}. {sec.heading}
                            </h3>
                            <span className="text-xs text-blue-700 dark:text-blue-400 opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">
                              Trace Evidence
                            </span>
                          </div>
                          <p
                            className={`${proseClasses} text-slate-700 dark:text-slate-300 font-serif-editorial whitespace-pre-line transition-[font-size,line-height] duration-150`}
                          >
                            {sec.content}
                          </p>
                          <div
                            className="flex flex-wrap items-center gap-3 text-xs text-slate-400 dark:text-slate-500"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {sec.linkedClaimIds && sec.linkedClaimIds.length > 0 && (
                              <span className="flex items-center gap-1.5">
                                <span>Claims:</span>
                                {sec.linkedClaimIds.map((cid) => (
                                  <button
                                    key={cid}
                                    type="button"
                                    onClick={() => {
                                      setSelectedSourceId(null);
                                      setSelectedClaimId(cid);
                                    }}
                                    className="font-mono-tabular text-emerald-700 dark:text-emerald-400 hover:underline"
                                  >
                                    {cid}
                                  </button>
                                ))}
                              </span>
                            )}
                            {sec.citedSourceIds.length > 0 && (
                              <span className="flex items-center gap-1.5">
                                <span>Sources:</span>
                                {sec.citedSourceIds.map((sid) => (
                                  <button
                                    key={sid}
                                    type="button"
                                    onClick={() => {
                                      setSelectedClaimId(null);
                                      setSelectedSourceId(sid);
                                    }}
                                    className="font-mono-tabular text-blue-700 dark:text-blue-400 hover:underline"
                                  >
                                    [{sid}]
                                  </button>
                                ))}
                              </span>
                            )}
                          </div>
                        </article>
                      ))}

                      {activeDossier.policyImplications.length > 0 && (
                        <div className="space-y-3 pt-2">
                          <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                            Policy & Institutional Implications
                          </h3>
                          <ul className="space-y-2.5">
                            {activeDossier.policyImplications.map((imp, idx) => (
                              <li
                                key={idx}
                                className={`${proseClasses} text-slate-700 dark:text-slate-300 font-serif-editorial flex items-start gap-3 transition-[font-size,line-height] duration-150`}
                              >
                                <span className="font-mono-tabular text-xs text-slate-400 mt-1.5 shrink-0">
                                  0{idx + 1}.
                                </span>
                                <span>{imp}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {activeTab === 'council' && (
                <div className="space-y-8">
                  <div className="space-y-4">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Disciplinary Specialist Investigations
                      </h3>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      {(activeDossier.councilReports || []).map((rep, i) => (
                        <div key={i} className="space-y-2">
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {rep.specialistName}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {rep.discipline} · {rep.methodologyLens}
                          </div>
                          <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                            {rep.keyFindings.map((f, j) => (
                              <li key={j}>• {f}</li>
                            ))}
                          </ul>
                          <div className="text-[11px] text-slate-400 dark:text-slate-500">
                            Caveat: {rep.caveats}
                          </div>
                          {rep.supportingSourceIds && rep.supportingSourceIds.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                              <span>Sources:</span>
                              {rep.supportingSourceIds.map((sid) => (
                                <button
                                  key={sid}
                                  type="button"
                                  onClick={() => {
                                    setSelectedClaimId(null);
                                    setSelectedSourceId(sid);
                                  }}
                                  className="font-mono-tabular text-blue-700 dark:text-blue-400 hover:underline"
                                >
                                  [{sid}]
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className="flex items-center gap-2">
                      <MessageSquareWarning className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Research Debate Engine
                      </h3>
                    </div>
                    <div className="space-y-6">
                      {(activeDossier.debatePoints || []).map((deb) => (
                        <div key={deb.id} className="space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {deb.topic}
                            </span>
                            <span className="text-xs font-mono-tabular text-amber-700 dark:text-amber-400">
                              {deb.consensusLevel.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <div className="space-y-1.5">
                            {deb.perspectives.map((p, k) => (
                              <div key={k} className="text-xs leading-relaxed space-y-1">
                                <div>
                                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                                    {p.agent}:{' '}
                                  </span>
                                  <span className="text-slate-600 dark:text-slate-300">
                                    {p.position}
                                  </span>
                                </div>
                                {p.sourceIds && p.sourceIds.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                    {p.sourceIds.map((sid) => (
                                      <button
                                        key={sid}
                                        type="button"
                                        onClick={() => {
                                          setSelectedClaimId(null);
                                          setSelectedSourceId(sid);
                                        }}
                                        className="font-mono-tabular text-blue-700 dark:text-blue-400 hover:underline"
                                      >
                                        [{sid}]
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              Resolution:{' '}
                            </span>
                            {deb.synthesisResolution}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'gaps' && (
                <div className="space-y-6">
                  <div className="flex items-center gap-2">
                    <Compass className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Candidate Research Gaps & Underexplored Intersections
                    </h3>
                  </div>
                  <div className="space-y-6">
                    {(activeDossier.candidateGaps || []).map((gap) => (
                      <div key={gap.id} className="space-y-2.5">
                        <div className="flex items-center justify-between text-xs font-mono-tabular">
                          <span className="text-blue-700 dark:text-blue-400 font-semibold">
                            {gap.id} · Candidate Gap
                          </span>
                          <span className="text-slate-400">
                            Novelty: {gap.noveltySignal}
                          </span>
                        </div>
                        <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                          {gap.title}
                        </h4>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          Intersection: {gap.intersection}
                        </div>
                        <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                          {gap.rationale} {gap.evidenceSummary}
                        </p>
                        <div className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
                          {gap.proposedQuestions.map((pq, i) => (
                            <div key={i} className="flex items-start gap-2">
                              <span>•</span>
                              <button
                                type="button"
                                onClick={() => setQuestion(pq)}
                                className="text-left hover:text-blue-700 dark:hover:text-blue-400 transition-colors"
                                title="Load into inquiry composer"
                              >
                                {pq}
                              </button>
                            </div>
                          ))}
                        </div>
                        <div className="text-[11px] text-amber-700 dark:text-amber-400">
                          Coverage Caveat: {gap.coverageCaveat}
                        </div>
                        <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
                          <button
                            type="button"
                            disabled={isRunning}
                            onClick={() =>
                              onStartResearch({
                                question:
                                  gap.proposedQuestions[0] ||
                                  `Investigate research gap: ${gap.title} (${gap.intersection})`,
                                methodology: 'deep_research',
                                africaFirst,
                                multilingual,
                              })
                            }
                            className="inline-flex items-center gap-1.5 font-semibold text-blue-700 dark:text-blue-400 hover:underline disabled:opacity-50"
                          >
                            Investigate in Research Council
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                          {gap.relatedSourceIds && gap.relatedSourceIds.length > 0 && (
                            <span className="flex items-center gap-1.5 text-[11px] text-slate-400">
                              <span>Related:</span>
                              {gap.relatedSourceIds.map((sid) => (
                                <button
                                  key={sid}
                                  type="button"
                                  onClick={() => {
                                    setSelectedClaimId(null);
                                    setSelectedSourceId(sid);
                                  }}
                                  className="font-mono-tabular text-blue-700 dark:text-blue-400 hover:underline"
                                >
                                  [{sid}]
                                </button>
                              ))}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === 'claims' && (
                <div className="space-y-5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Epistemic Claim Ledger
                  </h3>
                  <div className="space-y-5">
                    {claims.map((claim) => (
                      <button
                        key={claim.id}
                        type="button"
                        onClick={() => {
                          setSelectedSourceId(null);
                          setSelectedClaimId(claim.id);
                        }}
                        className="w-full text-left space-y-1 group"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span
                            className={`font-semibold ${epistemicColorClass(
                              claim.classification
                            )}`}
                          >
                            {epistemicLabel(claim.classification)}
                          </span>
                          <span className="text-slate-400 font-mono-tabular">
                            {claim.id} · {claim.confidence} confidence
                          </span>
                        </div>
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
                          {claim.statement}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Sources: {claim.supportingSourceIds.join(', ') || 'None verified'}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === 'plan' && activeDossier.plan && (
                <div className="space-y-5">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-400 mb-1">
                      Interpreted Intent
                    </h3>
                    <p className="text-sm">{activeDossier.plan.interpretedIntent}</p>
                  </div>
                  <div>
                    <h3 className="text-xs font-semibold text-slate-400 mb-1">
                      Objectives & Methodology ({activeDossier.plan.regionalScope})
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mb-2">
                      {activeDossier.plan.methodologyRationale}
                    </p>
                    <ul className="space-y-1.5 text-xs">
                      {activeDossier.plan.objectives.map((o, i) => (
                        <li key={i}>0{i + 1}. {o}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>

            {/* Right 5 Cols: Borderless Forensic Traceability & Source Inspector */}
            <aside className="xl:col-span-5 space-y-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {selectedClaim
                      ? `Evidence Traceability · ${selectedClaim.id}`
                      : selectedSource
                        ? `Source Provenance · ${selectedSource.id}`
                        : `Evidence Sources (${sources.length})`}
                  </h3>
                </div>
                {(selectedSource || selectedClaim) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSourceId(null);
                      setSelectedClaimId(null);
                    }}
                    className="text-xs text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    All Sources
                  </button>
                )}
              </div>

              {selectedClaim ? (
                <div className="space-y-4 text-xs">
                  <div>
                    <div className={`font-semibold ${epistemicColorClass(selectedClaim.classification)}`}>
                      {epistemicLabel(selectedClaim.classification)} · {selectedClaim.confidence} confidence
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1">
                      {selectedClaim.statement}
                    </p>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">
                        1. Supporting Passage / Excerpt
                      </div>
                      <p className="text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                        {selectedClaim.supportingPassage || selectedClaim.verificationNote}
                      </p>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">
                        2. Source Methodology
                      </div>
                      <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                        {selectedClaim.sourceMethodology || 'Peer-reviewed empirical / policy synthesis'}
                      </p>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">
                        3. Source Limitations
                      </div>
                      <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                        {selectedClaim.sourceLimitations || selectedClaim.confidenceReason}
                      </p>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">
                        4. AI Verification Reasoning Chain
                      </div>
                      <p className="text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                        {selectedClaim.reasoningChain || selectedClaim.verificationNote}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2 pt-2">
                    <div className="font-semibold text-slate-700 dark:text-slate-300">
                      5. Linked Publications ({selectedClaim.supportingSourceIds.length})
                    </div>
                    {selectedClaim.supportingSourceIds.map((sid) => {
                      const src = sources.find((s) => s.id === sid);
                      if (!src) return null;
                      return (
                        <button
                          key={sid}
                          type="button"
                          onClick={() => {
                            setSelectedClaimId(null);
                            setSelectedSourceId(sid);
                          }}
                          className="w-full text-left py-1.5 group"
                        >
                          <div className="font-mono-tabular text-[11px] text-blue-700 dark:text-blue-400">
                            [{src.id}] · {src.year ?? 'n.d.'} · {src.venue}
                          </div>
                          <div className="font-medium text-slate-900 dark:text-slate-100 group-hover:underline">
                            {src.title}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : selectedSource ? (
                <div className="space-y-4">
                  <div className="text-xs text-slate-400 font-mono-tabular">
                    [{selectedSource.id}] · {selectedSource.origin} ·{' '}
                    {selectedSource.language ? `${selectedSource.language.toUpperCase()} · ` : ''}
                    {selectedSource.year ?? 'n.d.'}
                  </div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                    {selectedSource.title}
                  </h4>
                  {selectedSource.originalTitle && (
                    <div className="text-xs italic text-slate-500">
                      Original Title: {selectedSource.originalTitle}
                    </div>
                  )}
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {selectedSource.authors.join(', ')}
                  </div>
                  <div className="text-xs text-slate-500 space-y-1">
                    <div>Venue: {selectedSource.venue}</div>
                    {selectedSource.doi && (
                      <div className="font-mono-tabular">DOI: {selectedSource.doi}</div>
                    )}
                    <div className="font-mono-tabular">
                      Retrieved: {selectedSource.retrievedAt.slice(0, 19).replace('T', ' ')} UTC
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300 font-serif-editorial">
                    {selectedSource.abstract}
                  </p>
                  <div className="text-xs text-slate-500">
                    <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {citationFormat} Reference
                    </div>
                    <p className="break-words">
                      {formatCitation(selectedSource, citationFormat)}
                    </p>
                  </div>
                  {selectedSource.url.startsWith('http') && (
                    <a
                      href={selectedSource.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline"
                    >
                      Open Original Record
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              ) : (
                <div className="space-y-4 max-h-[680px] overflow-y-auto pr-2">
                  {sources.length === 0 ? (
                    <div className="py-8 text-xs text-slate-400 space-y-2">
                      <BookOpen className="w-5 h-5 text-slate-300 dark:text-slate-700" />
                      <p>
                        Retrieved scholarly publications, policy reports, and traceable claim provenance will appear here.
                      </p>
                    </div>
                  ) : (
                    sources.map((src) => (
                      <button
                        key={src.id}
                        type="button"
                        onClick={() => {
                          setSelectedClaimId(null);
                          setSelectedSourceId(src.id);
                        }}
                        className="w-full text-left group space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 font-mono-tabular">
                          <span>
                            [{src.id}] · {src.origin}
                            {src.language && src.language !== 'en'
                              ? ` · ${src.language.toUpperCase()}`
                              : ''}{' '}
                            · {src.year ?? 'n.d.'}
                          </span>
                          <span>Rel {src.relevanceScore}%</span>
                        </div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 line-clamp-2 transition-colors">
                          {src.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {src.authors.slice(0, 2).join(', ')} · {src.venue}
                          {src.isAfricanContext ? ' · Africa context' : ''}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </aside>
          </div>
        </div>
      )}
    </div>
  );
};
