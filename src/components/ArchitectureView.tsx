import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  Cpu,
  Layers,
  Shield,
} from 'lucide-react';
import type { WorkspaceView } from '../types/research';

interface ArchitectureViewProps {
  onNavigate?: (view: WorkspaceView) => void;
  dossiersCount?: number;
  documentsCount?: number;
  datasetsCount?: number;
}

const EIGHT_LAYERS: Array<{
  layer: string;
  responsibility: string;
  status: string;
  tech: string;
  targetView?: WorkspaceView;
}> = [
  {
    layer: '01. Autonomous Research Council & Debate',
    responsibility:
      'Multidisciplinary specialist agents investigating independent lenses + inter-agent debate resolution',
    status: 'Operational',
    tech: 'Multi-Agent AI Engine + SSE Orchestrator',
    targetView: 'command_centre',
  },
  {
    layer: '02. Research Gap & Scientific Discovery',
    responsibility:
      'Candidate research gap detection, underexplored intersection mapping, and novelty assessment',
    status: 'Operational',
    tech: 'Federated Literature Coverage Analyzer + Caveat Guardrails',
    targetView: 'discover',
  },
  {
    layer: '03. Evidence Traceability Engine',
    responsibility:
      'Clickable claim-to-passage audit (source, quote, date, methodology, limitations, conflicts, reasoning)',
    status: 'Operational',
    tech: 'Epistemic Classifier + Forensic Provenance Drawer',
    targetView: 'research_studio',
  },
  {
    layer: '04. African Intelligence Observatory',
    responsibility:
      '54-country profiles, multi-country comparisons, live World Bank indicators & OpenAlex research metrics',
    status: 'Operational',
    tech: 'World Bank Open Data v2 + OpenAlex Country APIs',
    targetView: 'african_observatory',
  },
  {
    layer: '05. Cross-Language Knowledge Discovery',
    responsibility:
      'Multilingual federated search across English, French, Portuguese, and Arabic literature',
    status: 'Operational',
    tech: 'OpenAlex Language Filters + Cross-Language Translation',
    targetView: 'discover',
  },
  {
    layer: '06. Knowledge Graph & Data Lab',
    responsibility:
      'Entity-relationship graph explorer, CSV/JSON ingestion, OLS regression & reproducible Python scripts',
    status: 'Operational',
    tech: 'Interactive SVG Graph + Deterministic TS Stats Engine',
    targetView: 'data_lab',
  },
  {
    layer: '07. Institutional Repositories & Studio',
    responsibility:
      'PDF/Text RAG chunking, saved dossiers, collaborative manuscript studio (APA/Harvard/Chicago/IEEE)',
    status: 'Operational',
    tech: 'Express Ingest API + Document Extractor',
    targetView: 'knowledge_library',
  },
  {
    layer: '08. Enterprise Governance & Federation',
    responsibility:
      'Multi-role RBAC, OIDC/SAML federation directories, and access governance',
    status: 'Operational',
    tech: 'Supabase PostgreSQL / SQLite RBAC + Signed HttpOnly Session Cookies',
    targetView: 'command_centre',
  },
];

const ROADMAP_WAVES = [
  {
    wave: 'Wave 1: Core Research Intelligence (Operational)',
    deliverables: [
      'Autonomous Research Council & Research Debate Engine',
      'Candidate Research Gap Discovery with explicit coverage caveats',
      '7-Point Forensic Evidence Traceability Engine',
      'Local Document RAG Library & Citation Studio',
    ],
    criteria: 'Zero fabricated DOIs; every claim linked to verified source IDs.',
    targetView: 'command_centre' as WorkspaceView,
  },
  {
    wave: 'Wave 2: Advanced Discovery & Computation (Operational)',
    deliverables: [
      'Cross-Language Knowledge Discovery (EN, FR, PT, AR)',
      'Interactive Entity-Relationship Knowledge Graph',
      'Computational Data Lab (Descriptive Stats, OLS Regression & Python Scripts)',
    ],
    criteria:
      'Exact numerical parity between computed stats and AI interpretation.',
    targetView: 'data_lab' as WorkspaceView,
  },
  {
    wave: 'Wave 3: African & Institutional Observatory (Operational)',
    deliverables: [
      '54-Country African Intelligence Observatory (Live World Bank + OpenAlex)',
      'Multi-country development & research capacity comparison matrix',
      'Institutional Knowledge Graph & multi-faculty repository federation',
    ],
    criteria:
      'Real-time authoritative data retrieval across all 54 African Union states.',
    targetView: 'african_observatory' as WorkspaceView,
  },
  {
    wave: 'Wave 4: Persistent Workspace & Studio Publishing (Operational)',
    deliverables: [
      'Persistent researcher dossiers, document RAG repositories, and datasets',
      'Recognized browser session continuity & institutional directory controls',
      'Manuscript editing, APA/Harvard/Chicago/IEEE export & print studio',
    ],
    criteria:
      'Per-user data isolation with server-side credential protection.',
    targetView: 'research_studio' as WorkspaceView,
  },
];

export const ArchitectureView: React.FC<ArchitectureViewProps> = ({
  onNavigate,
  dossiersCount = 0,
  documentsCount = 0,
  datasetsCount = 0,
}) => {
  const [tab, setTab] = useState<'layers' | 'roadmap' | 'governance'>('layers');
  const [health, setHealth] = useState<{
    status: string;
    geminiConfigured: boolean;
    deepseekConfigured?: boolean;
    deepseekActive?: boolean;
    aiPrimaryProvider?: 'deepseek' | 'gemini' | 'none';
    timestamp: string;
  } | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setHealth(d))
      .catch(() => {});
  }, []);

  return (
    <div className="space-y-10">
      <section className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            System Architecture & Capability Blueprint
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Live SILACIA capabilities—click any operational layer or roadmap wave to launch that workspace module.
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs shrink-0">
          {(['layers', 'roadmap', 'governance'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`pb-1 font-medium transition-colors capitalize ${
                tab === t
                  ? 'text-blue-700 dark:text-blue-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {t === 'layers'
                ? 'Core Stack'
                : t === 'roadmap'
                  ? 'Wave 1–4 Capabilities'
                  : 'Scientific Trust & Governance'}
            </button>
          ))}
        </div>
      </section>

      {/* Live Workspace & Engine Telemetry */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-6 text-xs">
        <div>
          <div className="text-slate-400">Saved Dossiers</div>
          <div className="text-xl font-semibold font-mono-tabular">
            {dossiersCount}
          </div>
        </div>
        <div>
          <div className="text-slate-400">Indexed RAG Documents</div>
          <div className="text-xl font-semibold font-mono-tabular">
            {documentsCount}
          </div>
        </div>
        <div>
          <div className="text-slate-400">Loaded Datasets</div>
          <div className="text-xl font-semibold font-mono-tabular">
            {datasetsCount}
          </div>
        </div>
        <div>
          <div className="text-slate-400">Research Engine Runtime</div>
          <div className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 mt-1">
            {health?.status === 'operational'
              ? health.deepseekActive
                ? 'Operational · DeepSeek + Gemini'
                : health.geminiConfigured
                  ? 'Operational · AI Connected'
                  : 'Operational · Key Pending'
              : 'Connecting...'}
          </div>
        </div>
      </section>

      {tab === 'layers' && (
        <section className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-slate-500 dark:text-slate-400">
              <tr>
                <th className="text-left py-3 pr-4 font-semibold">
                  Capability Layer
                </th>
                <th className="text-left py-3 pr-4 font-semibold">
                  Primary Responsibility
                </th>
                <th className="text-left py-3 pr-4 font-semibold">
                  Implementation Stack
                </th>
                <th className="text-left py-3 font-semibold">Launch Module</th>
              </tr>
            </thead>
            <tbody>
              {EIGHT_LAYERS.map((row) => (
                <tr
                  key={row.layer}
                  className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40 transition-colors"
                >
                  <td className="py-3.5 pr-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {row.layer}
                  </td>
                  <td className="py-3.5 pr-4 text-slate-600 dark:text-slate-300">
                    {row.responsibility}
                  </td>
                  <td className="py-3.5 pr-4 font-mono-tabular text-slate-500 dark:text-slate-400">
                    {row.tech}
                  </td>
                  <td className="py-3.5 whitespace-nowrap">
                    {row.targetView && onNavigate ? (
                      <button
                        type="button"
                        onClick={() => onNavigate(row.targetView!)}
                        className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Open Module
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-500 dark:text-slate-400">
                        <Circle className="w-3.5 h-3.5" />
                        {row.status}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {tab === 'roadmap' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
          {ROADMAP_WAVES.map((w) => (
            <section key={w.wave} className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {w.wave}
                </h2>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate(w.targetView)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline shrink-0"
                  >
                    Launch
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
              <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                {w.deliverables.map((d) => (
                  <li key={d}>• {d}</li>
                ))}
              </ul>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold">Acceptance Gate: </span>
                {w.criteria}
              </div>
            </section>
          ))}
        </div>
      )}

      {tab === 'governance' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-10">
          <section className="space-y-2.5">
            <Shield className="w-5 h-5 text-blue-700 dark:text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Epistemic & Causal Rigor
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Every claim separates verified facts from hypotheses, exposes statistical caveats rather than conflating correlation with causation, and labels unstudied intersections strictly as candidate research gaps.
            </p>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('research_studio')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline"
              >
                Inspect in Studio
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </section>

          <section className="space-y-2.5">
            <Layers className="w-5 h-5 text-blue-700 dark:text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              54-Country African Intelligence
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Queries live World Bank Open Data and OpenAlex national institution records across all 54 African Union states alongside multilingual French, Portuguese, and Arabic scholarly indexing.
            </p>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('african_observatory')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline"
              >
                Open Observatory
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </section>

          <section className="space-y-2.5">
            <Cpu className="w-5 h-5 text-blue-700 dark:text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Human Review & Data Governance
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Automated evidence metrics never substitute for human peer or ethics review. All API credentials remain server-side, and uploaded institutional documents stay isolated in the user workspace.
            </p>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('knowledge_library')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline"
              >
                Open Library
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
