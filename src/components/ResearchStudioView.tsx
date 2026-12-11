import React, { useState } from 'react';
import {
  Braces,
  BookMarked,
  Download,
  ExternalLink,
  FileText,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import type {
  CitationFormat,
  ReaderTypographySettings,
  ResearchDossier,
  UserProfile,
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

interface ResearchStudioViewProps {
  activeDossier: ResearchDossier | null;
  citationFormat: CitationFormat;
  onChangeCitationFormat: (fmt: CitationFormat) => void;
  typography: ReaderTypographySettings;
  onChangeTypography: (next: ReaderTypographySettings) => void;
  onUpdateDossier: (updated: ResearchDossier) => void;
  onNavigate: (view: WorkspaceView) => void;
  currentUser: UserProfile;
  enforceOrcidForPublish: boolean;
  onRequestOrcidLink: () => void;
}

const CITATION_FORMATS: CitationFormat[] = ['APA', 'Harvard', 'Chicago', 'IEEE'];

export const ResearchStudioView: React.FC<ResearchStudioViewProps> = ({
  activeDossier,
  citationFormat,
  onChangeCitationFormat,
  typography,
  onChangeTypography,
  onUpdateDossier,
  onNavigate,
  currentUser,
  enforceOrcidForPublish,
  onRequestOrcidLink,
}) => {
  const [editingSummary, setEditingSummary] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState('');
  const [editingSectionIdx, setEditingSectionIdx] = useState<number | null>(null);
  const [sectionHeadingDraft, setSectionHeadingDraft] = useState('');
  const [sectionContentDraft, setSectionContentDraft] = useState('');
  const [inspectedClaimId, setInspectedClaimId] = useState<string | null>(null);
  const [inspectedSourceId, setInspectedSourceId] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  if (!activeDossier) {
    return (
      <div className="w-full py-16 text-center space-y-3">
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

  const inspectedSource = inspectedSourceId
    ? activeDossier.sources.find((s) => s.id === inspectedSourceId) || null
    : null;

  const inspectedClaim = !inspectedSource
    ? activeDossier.claims.find((c) => c.id === inspectedClaimId) ||
      activeDossier.claims[0] ||
      null
    : null;

  const proseClasses = getReaderProseClasses(typography);

  const handleSaveSummary = () => {
    onUpdateDossier({
      ...activeDossier,
      executiveSummary: summaryDraft,
    });
    setEditingSummary(false);
  };

  const handleSaveSection = (idx: number) => {
    const nextSections = activeDossier.sections.map((s, i) =>
      i === idx
        ? {
            ...s,
            heading: sectionHeadingDraft.trim() || s.heading,
            content: sectionContentDraft,
          }
        : s
    );
    onUpdateDossier({
      ...activeDossier,
      sections: nextSections,
    });
    setEditingSectionIdx(null);
  };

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
      'Publication export policy requires a verified ORCID iD. Link your personal ORCID iD in the sidebar before exporting or printing.'
    );
    return false;
  };

  const handleExportMd = () => {
    if (!ensureOrcidForExport()) return;
    const md = exportDossierMarkdown(
      activeDossier,
      citationFormat,
      scholarAttribution
    );
    downloadTextFile(`silacia-report-${activeDossier.id}.md`, md);
  };

  const handleExportJson = () => {
    if (!ensureOrcidForExport()) return;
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
    if (!ensureOrcidForExport()) return;
    const bib = exportDossierBibtex(activeDossier, scholarAttribution);
    downloadTextFile(
      `silacia-citations-${activeDossier.id}.bib`,
      bib,
      'application/x-bibtex;charset=utf-8'
    );
  };

  const handlePrint = () => {
    if (!ensureOrcidForExport()) return;
    window.print();
  };

  return (
    <div className="w-full space-y-10">
      <section className="flex flex-col xl:flex-row xl:items-end justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Research Writing & Citation Studio
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Click any manuscript section to inspect its supporting passage, methodology, limitations, and verification chain.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-xs">
          <ReaderTypographyControls
            value={typography}
            onChange={onChangeTypography}
          />

          <div className="flex items-center gap-3">
            {CITATION_FORMATS.map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => onChangeCitationFormat(fmt)}
                className={`font-medium transition-colors whitespace-nowrap shrink-0 ${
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

          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / PDF
          </button>
        </div>
      </section>

      {exportNotice && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-2.5 rounded-lg print:hidden"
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

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-12 items-start">
        <article className="xl:col-span-8 space-y-8">
          <header className="space-y-3">
            <div className="text-xs text-slate-400 dark:text-slate-500">
              SILACIA Dossier · {activeDossier.methodology.replace(/_/g, ' ')} ·{' '}
              {activeDossier.africaFirst ? 'Africa-First & Global Scope' : 'Global Scope'}
            </div>
            <h2 className="text-2xl font-semibold text-slate-900 dark:text-slate-100 leading-snug text-balance">
              {activeDossier.question}
            </h2>
            <div className="text-xs font-mono-tabular text-slate-400 dark:text-slate-500">
              Sources: {activeDossier.sources.length} · Audited Claims: {activeDossier.claims.length} · Format: {citationFormat}
              {typeof activeDossier.tokenCost === 'number'
                ? ` · ${
                    activeDossier.tokenCost === 0
                      ? 'Admin Exempt'
                      : `Cost: ${activeDossier.tokenCost} tokens`
                  }`
                : ''}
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
              <p
                className={`${proseClasses} text-slate-800 dark:text-slate-200 font-serif-editorial transition-[font-size,line-height] duration-150`}
              >
                {activeDossier.executiveSummary}
              </p>
            )}
          </section>

          {activeDossier.sections.map((sec, idx) => (
            <section
              key={idx}
              onClick={() => {
                if (editingSectionIdx === idx) return;
                if (sec.linkedClaimIds && sec.linkedClaimIds.length > 0) {
                  setInspectedSourceId(null);
                  setInspectedClaimId(sec.linkedClaimIds[0]);
                } else if (sec.citedSourceIds.length > 0) {
                  setInspectedClaimId(null);
                  setInspectedSourceId(sec.citedSourceIds[0]);
                }
              }}
              className="space-y-2.5 cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-2">
                {editingSectionIdx === idx ? (
                  <input
                    type="text"
                    value={sectionHeadingDraft}
                    onChange={(e) => setSectionHeadingDraft(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    className="flex-1 rounded-lg bg-slate-100/80 dark:bg-slate-900/70 px-3 py-1.5 text-base font-semibold text-slate-900 dark:text-slate-100 focus:outline-none"
                  />
                ) : (
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
                    {idx + 1}. {sec.heading}
                  </h3>
                )}

                <div
                  className="flex items-center gap-3 print:hidden shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  {editingSectionIdx === idx ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleSaveSection(idx)}
                        className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingSectionIdx(null)}
                        className="text-xs text-slate-500 hover:underline"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      {sec.linkedClaimIds && sec.linkedClaimIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setInspectedSourceId(null);
                            setInspectedClaimId(sec.linkedClaimIds![0]);
                          }}
                          className="text-xs text-blue-700 dark:text-blue-400 opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          Trace ({sec.linkedClaimIds.join(', ')})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSectionIdx(idx);
                          setSectionHeadingDraft(sec.heading);
                          setSectionContentDraft(sec.content);
                        }}
                        className="text-xs text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 transition-colors"
                      >
                        Edit Section
                      </button>
                    </>
                  )}
                </div>
              </div>

              {editingSectionIdx === idx ? (
                <textarea
                  rows={6}
                  value={sectionContentDraft}
                  onChange={(e) => setSectionContentDraft(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full rounded-xl bg-slate-100/70 dark:bg-slate-900/60 p-4 text-sm text-slate-900 dark:text-slate-100 focus:outline-none"
                />
              ) : (
                <p
                  className={`${proseClasses} text-slate-800 dark:text-slate-200 font-serif-editorial whitespace-pre-line transition-[font-size,line-height] duration-150`}
                >
                  {sec.content}
                </p>
              )}

              {sec.citedSourceIds.length > 0 && (
                <div
                  className="flex flex-wrap items-center gap-2 text-xs text-slate-400 print:hidden"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span>Sources:</span>
                  {sec.citedSourceIds.map((sid) => (
                    <button
                      key={sid}
                      type="button"
                      onClick={() => {
                        setInspectedClaimId(null);
                        setInspectedSourceId(sid);
                      }}
                      className="font-mono-tabular text-blue-700 dark:text-blue-400 hover:underline"
                    >
                      [{sid}]
                    </button>
                  ))}
                </div>
              )}
            </section>
          ))}

          <section className="space-y-3 pt-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              References ({citationFormat})
            </h3>
            <ol className="space-y-2.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {activeDossier.sources.map((src) => (
                <li key={src.id} className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setInspectedClaimId(null);
                      setInspectedSourceId(src.id);
                    }}
                    className="font-mono-tabular text-blue-700 dark:text-blue-400 hover:underline shrink-0"
                  >
                    [{src.id}]
                  </button>
                  <span className="break-words">{formatCitation(src, citationFormat)}</span>
                </li>
              ))}
            </ol>
          </section>
        </article>

        <aside className="xl:col-span-4 space-y-5 print:hidden">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-700 dark:text-blue-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {inspectedSource
                  ? `Source Record · ${inspectedSource.id}`
                  : 'Forensic Evidence Traceability'}
              </h3>
            </div>
            {inspectedSource && (
              <button
                type="button"
                onClick={() => setInspectedSourceId(null)}
                className="text-xs text-blue-700 dark:text-blue-400 hover:underline"
              >
                Back to Claims
              </button>
            )}
          </div>

          {activeDossier.claims.length > 0 && (
            <div className="flex flex-wrap gap-3 text-xs font-mono-tabular">
              {activeDossier.claims.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setInspectedSourceId(null);
                    setInspectedClaimId(c.id);
                  }}
                  className={`transition-colors ${
                    !inspectedSource && inspectedClaim?.id === c.id
                      ? 'text-blue-700 dark:text-blue-400 font-semibold'
                      : 'text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {c.id}
                </button>
              ))}
            </div>
          )}

          {inspectedSource ? (
            <div className="space-y-3 text-xs">
              <div className="font-mono-tabular text-slate-400">
                [{inspectedSource.id}] · {inspectedSource.origin} ·{' '}
                {inspectedSource.year ?? 'n.d.'}
              </div>
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {inspectedSource.title}
              </h4>
              <div className="text-slate-500">
                {inspectedSource.authors.join(', ')} · {inspectedSource.venue}
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed font-serif-editorial">
                {inspectedSource.abstract}
              </p>
              {inspectedSource.url.startsWith('http') && (
                <a
                  href={inspectedSource.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
                >
                  Open Original Record
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          ) : inspectedClaim ? (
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
                      <button
                        type="button"
                        onClick={() => setInspectedSourceId(sid)}
                        className="font-mono-tabular text-[11px] text-blue-700 dark:text-blue-400 hover:underline"
                      >
                        [{src.id}] · {src.year ?? 'n.d.'} · {src.venue}
                      </button>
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
