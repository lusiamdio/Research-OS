import React, { useState } from 'react';
import { Layers, Shield, Cpu, CheckCircle2, Circle } from 'lucide-react';

const EIGHT_LAYERS = [
  {
    layer: '01. Autonomous Research Council & Debate',
    responsibility: 'Multidisciplinary specialist agents investigating independent lenses + inter-agent debate resolution',
    status: 'Operational',
    tech: 'Gemini 4 Hydrogen + SSE Orchestrator',
  },
  {
    layer: '02. Research Gap & Scientific Discovery',
    responsibility: 'Candidate research gap detection, underexplored intersection mapping, and novelty assessment',
    status: 'Operational',
    tech: 'Federated Literature Coverage Analyzer + Caveat Guardrails',
  },
  {
    layer: '03. Evidence Traceability Engine',
    responsibility: 'Clickable claim-to-passage audit (source, quote, date, methodology, limitations, conflicts, reasoning)',
    status: 'Operational',
    tech: 'Epistemic Classifier + Forensic Provenance Drawer',
  },
  {
    layer: '04. African Intelligence Observatory',
    responsibility: '54-country profiles, multi-country comparisons, live World Bank indicators & OpenAlex research metrics',
    status: 'Operational',
    tech: 'World Bank Open Data v2 + OpenAlex Country APIs',
  },
  {
    layer: '05. Cross-Language Knowledge Discovery',
    responsibility: 'Multilingual federated search across English, French, Portuguese, and Arabic literature',
    status: 'Operational',
    tech: 'OpenAlex Language Filters + Cross-Language Translation',
  },
  {
    layer: '06. Knowledge Graph & Data Lab',
    responsibility: 'Entity-relationship graph explorer, CSV/JSON ingestion, OLS regression & reproducible Python scripts',
    status: 'Operational',
    tech: 'Interactive SVG Graph + Deterministic TS Stats Engine',
  },
  {
    layer: '07. Institutional Repositories & Studio',
    responsibility: 'PDF/Text RAG chunking, saved dossiers, collaborative manuscript studio (APA/Harvard/Chicago/IEEE)',
    status: 'Operational',
    tech: 'Express Ingest API + Gemini PDF Extractor',
  },
  {
    layer: '08. Enterprise Compute & Research Digital Twin',
    responsibility: 'Multi-tenant RBAC, GPU resource scheduling, private LLM hosting, and institutional digital twin simulation',
    status: 'Wave 3-4 Blueprint',
    tech: 'Kubernetes, PostgreSQL/pgvector, Neo4j, Model Router',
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
  },
  {
    wave: 'Wave 2: Advanced Discovery & Computation (Operational)',
    deliverables: [
      'Cross-Language Knowledge Discovery (EN, FR, PT, AR)',
      'Interactive Entity-Relationship Knowledge Graph',
      'Computational Data Lab (Descriptive Stats, OLS Regression & Python Scripts)',
    ],
    criteria: 'Exact numerical parity between computed stats and AI interpretation.',
  },
  {
    wave: 'Wave 3: African & Institutional Observatory (Operational + Scaling)',
    deliverables: [
      '54-Country African Intelligence Observatory (Live World Bank + OpenAlex)',
      'Multi-country development & research capacity comparison matrix',
      'Institutional Knowledge Graph & multi-faculty repository federation (Wave 3 Scale)',
    ],
    criteria: 'Real-time authoritative data retrieval across all 54 African Union states.',
  },
  {
    wave: 'Wave 4: Compute & Research Digital Twin (Enterprise Blueprint)',
    deliverables: [
      'Research Workload Optimiser & private LLM routing',
      'Dedicated GPU cluster scheduling & usage metering',
      'Institutional Research Digital Twin simulation & funding intelligence',
    ],
    criteria: 'POPIA/GDPR tenant isolation with zero training on institutional data.',
  },
];

export const ArchitectureView: React.FC = () => {
  const [tab, setTab] = useState<'layers' | 'roadmap' | 'governance'>('layers');

  return (
    <div className="space-y-10">
      <section className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            System Architecture & Innovation Blueprint
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Transparent separation between operational capabilities in Research OS and Wave 3–4 enterprise infrastructure specifications.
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
                  ? 'Wave 1–4 Roadmap'
                  : 'Scientific Trust & Governance'}
            </button>
          ))}
        </div>
      </section>

      {tab === 'layers' && (
        <section className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-slate-500 dark:text-slate-400">
              <tr>
                <th className="text-left py-3 pr-4 font-semibold">Capability Layer</th>
                <th className="text-left py-3 pr-4 font-semibold">Primary Responsibility</th>
                <th className="text-left py-3 pr-4 font-semibold">Implementation Stack</th>
                <th className="text-left py-3 font-semibold">Runtime State</th>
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
                    {row.status === 'Operational' ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Operational
                      </span>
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
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {w.wave}
              </h2>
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
          </section>

          <section className="space-y-2.5">
            <Layers className="w-5 h-5 text-blue-700 dark:text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              54-Country African Intelligence
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Queries live World Bank Open Data and OpenAlex national institution records across all 54 African Union states alongside multilingual French, Portuguese, and Arabic scholarly indexing.
            </p>
          </section>

          <section className="space-y-2.5">
            <Cpu className="w-5 h-5 text-blue-700 dark:text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Human Review & Data Sovereignty
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Automated evidence metrics never substitute for human peer or ethics review. All API credentials remain server-side, and uploaded institutional documents stay isolated in the user workspace.
            </p>
          </section>
        </div>
      )}
    </div>
  );
};
