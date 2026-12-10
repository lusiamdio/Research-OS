import React, { useState } from 'react';
import { Download, ExternalLink, FileText, Printer, ShieldCheck } from 'lucide-react';
import type {
  CitationFormat,
  ResearchDossier,
  WorkspaceView,
} from '../types/research';
import {
  downloadTextFile,
  epistemicLabel,
  exportDossierMarkdown,
  formatCitation,
} from '../utils/citations';

interface ResearchStudioViewProps {
  activeDossier: ResearchDossier | null;
  citationFormat: CitationFormat;
  onChangeCitationFormat: (fmt: CitationFormat) => void;
  onUpdateDossier: (updated: ResearchDossier) => void;
  onNavigate: (view: WorkspaceView) => void;
}

const CITATION_FORMATS: CitationFormat[] = ['APA', 'Harvard', 'Chicago', 'IEEE'];

export const ResearchStudioView: React.FC<ResearchStudioViewProps> = ({
  activeDossier,
  citationFormat,
  onChangeCitationFormat,
  onUpdateDossier,
  onNavigate,
}) => {
  const [editingSummary, setEditingSummary] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState('');
  const [inspectedClaimId, setInspectedClaimId] = useState<string | null>(null);

  if (!activeDossier) {
    return (
      <div className="py-16 text-center space-y-3">
        <FileText className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Research Writing & Evidence Studio
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Complete an investigation in the Command Centre to refine your manuscript, audit claim-level provenance, and export citations.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('command_centre')}
          className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
        >
          Open Command Centre
        </button>
      </div>
    );
  }

  const inspectedClaim =
    activeDossier.claims.find((c) => c.id === inspectedClaimId) ||
    activeDossier.claims[0] ||
    null;

  const handleSaveSummary = () => {
    onUpdateDossier({
      ...activeDossier,
      executiveSummary: summaryDraft,
    });
    setEditingSummary(false);
  };

  const handleExportMd = () => {
    const md = exportDossierMarkdown(activeDossier, citationFormat);
    downloadTextFile(`research-os-report-${activeDossier.id}.md`, md);
  };

  return (
    <div className="space-y-10">
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Research Writing & Citation Studio
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Click any manuscript section to inspect its supporting passage, methodology, limitations, and verification chain.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-5 text-xs">
          <div className="flex items-center gap-3">
            {CITATION_FORMATS.map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => onChangeCitationFormat(fmt)}
                className={`font-medium transition-colors ${
                  citationFormat === fmt
                    ? 'text-blue-700 dark:text-blue-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {fmt}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportMd}
            className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export Markdown
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / PDF
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-12 items-start">
        <article className="xl:col-span-8 space-y-8">
          <header className="space-y-3">
            <div className="text-xs text-slate-400 dark:text-slate-500">
              Research OS Dossier · {activeDossier.methodology.replace(/_/g, ' ')} ·{' '}
              {activeDossier.africaFirst ? 'Africa-First & Global Scope' : 'Global Scope'}
            </div>
            <h2 className="text-2xl font-semibold text-slate-900 dark:text-slate-100 leading-snug text-balance">
              {activeDossier.question}
            </h2>
            <div className="text-xs font-mono-tabular text-slate-400 dark:text-slate-500">
              Sources: {activeDossier.sources.length} · Audited Claims: {activeDossier.claims.length} · Format: {citationFormat}
            </div>
          </header>

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Executive Summary
              </h3>
              {!editingSummary ? (
                <button
                  type="button"
                  onClick={() => {
                    setSummaryDraft(activeDossier.executiveSummary);
                    setEditingSummary(true);
                  }}
                  className="text-xs text-blue-700 dark:text-blue-400 hover:underline print:hidden"
                >
                  Edit Summary
                </button>
              ) : (
                <div className="flex items-center gap-3 print:hidden">
                  <button
                    type="button"
                    onClick={handleSaveSummary}
                    className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingSummary(false)}
                    className="text-xs text-slate-500 hover:underline"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>

            {editingSummary ? (
              <textarea
                rows={5}
                value={summaryDraft}
                onChange={(e) => setSummaryDraft(e.target.value)}
                className="w-full rounded-xl bg-slate-100/70 dark:bg-slate-900/60 p-4 text-sm text-slate-900 dark:text-slate-100 focus:outline-none"
              />
            ) : (
              <p className="text-base leading-7 text-slate-800 dark:text-slate-200 font-serif-editorial">
                {activeDossier.executiveSummary}
              </p>
            )}
          </section>

          {activeDossier.sections.map((sec, idx) => (
            <section
              key={idx}
              onClick={() => {
                if (sec.linkedClaimIds && sec.linkedClaimIds.length > 0) {
                  setInspectedClaimId(sec.linkedClaimIds[0]);
                }
              }}
              className="space-y-2.5 cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
                  {idx + 1}. {sec.heading}
                </h3>
                {sec.linkedClaimIds && sec.linkedClaimIds.length > 0 && (
                  <span className="text-xs text-blue-700 dark:text-blue-400 opacity-0 group-hover:opacity-100 transition-opacity print:hidden">
                    Trace ({sec.linkedClaimIds.join(', ')})
                  </span>
                )}
              </div>
              <p className="text-base leading-7 text-slate-800 dark:text-slate-200 font-serif-editorial whitespace-pre-line">
                {sec.content}
              </p>
            </section>
          ))}

          <section className="space-y-3 pt-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              References ({citationFormat})
            </h3>
            <ol className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
              {activeDossier.sources.map((src) => (
                <li key={src.id} className="flex gap-3">
                  <span className="font-mono-tabular text-slate-400 shrink-0">
                    [{src.id}]
                  </span>
                  <span className="break-words">{formatCitation(src, citationFormat)}</span>
                </li>
              ))}
            </ol>
          </section>
        </article>

        <aside className="xl:col-span-4 space-y-5 print:hidden">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Forensic Evidence Traceability
            </h3>
          </div>

          {activeDossier.claims.length > 0 && (
            <div className="flex flex-wrap gap-3 text-xs font-mono-tabular">
              {activeDossier.claims.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setInspectedClaimId(c.id)}
                  className={`transition-colors ${
                    inspectedClaim?.id === c.id
                      ? 'text-blue-700 dark:text-blue-400 font-semibold'
                      : 'text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {c.id}
                </button>
              ))}
            </div>
          )}

          {inspectedClaim ? (
            <div className="space-y-4 text-xs">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {epistemicLabel(inspectedClaim.classification)} · {inspectedClaim.confidence} confidence
              </div>
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                {inspectedClaim.statement}
              </p>

              <div className="space-y-3">
                <div>
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Supporting Passage:{' '}
                  </span>
                  <span className="text-slate-600 dark:text-slate-400">
                    {inspectedClaim.supportingPassage || inspectedClaim.verificationNote}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Methodology:{' '}
                  </span>
                  <span className="text-slate-600 dark:text-slate-400">
                    {inspectedClaim.sourceMethodology || 'Mixed empirical & policy synthesis'}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Limitations:{' '}
                  </span>
                  <span className="text-slate-600 dark:text-slate-400">
                    {inspectedClaim.sourceLimitations || inspectedClaim.confidenceReason}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Reasoning Chain:{' '}
                  </span>
                  <span className="text-slate-600 dark:text-slate-400">
                    {inspectedClaim.reasoningChain || inspectedClaim.verificationNote}
                  </span>
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <div className="font-semibold text-slate-700 dark:text-slate-300">
                  Original Publications
                </div>
                {inspectedClaim.supportingSourceIds.map((sid) => {
                  const src = activeDossier.sources.find((s) => s.id === sid);
                  if (!src) return null;
                  return (
                    <div key={sid} className="space-y-0.5">
                      <div className="font-mono-tabular text-[11px] text-slate-400">
                        [{src.id}] · {src.year ?? 'n.d.'} · {src.venue}
                      </div>
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {src.title}
                      </div>
                      {src.url.startsWith('http') && (
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
                        >
                          Open Source
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400">No claims logged for inspection.</p>
          )}
        </aside>
      </div>
    </div>
  );
};
