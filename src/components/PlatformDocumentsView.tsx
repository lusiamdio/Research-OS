import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Download,
  Moon,
  Printer,
  Search,
  Sun,
} from 'lucide-react';
import {
  getPlatformDocumentBySlug,
  PLATFORM_DOCUMENTS,
  type DocumentCategory,
  type PlatformDocument,
} from '../data/platformDocuments';

interface PlatformDocumentsViewProps {
  activeSlug?: string;
  isAuthenticated: boolean;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSelectDocument: (slug?: string) => void;
  onReturnToApp: () => void;
}

const CATEGORY_OPTIONS: Array<'All' | DocumentCategory> = [
  'All',
  'Core Legal & Privacy',
  'AI Governance & Ethics',
  'Research & Institutional',
  'Security & Compliance',
];

function buildDocumentMarkdown(doc: PlatformDocument): string {
  const lines: string[] = [
    `# ${doc.number}. ${doc.title}`,
    '',
    `**Platform:** SILACIA — AI Research OS`,
    `**Category:** ${doc.category}`,
    `**Version:** ${doc.version} | **Effective Date:** ${doc.effectiveDate}`,
    `**Applies To:** ${doc.appliesTo}`,
    '',
    `> ${doc.summary}`,
    '',
    '## Key Commitments',
    ...doc.keyTakeaways.map((k) => `- ${k}`),
    '',
  ];

  for (const section of doc.sections) {
    lines.push(`## ${section.heading}`, '');
    for (const p of section.paragraphs) {
      lines.push(p, '');
    }
    if (section.bullets && section.bullets.length > 0) {
      for (const b of section.bullets) {
        lines.push(`- ${b}`);
      }
      lines.push('');
    }
  }

  lines.push(
    '---',
    'Contact: Information Officer & Platform Governance — informationofficer@silacia.co.za (https://silacia.co.za)'
  );
  return lines.join('\n');
}

export const PlatformDocumentsView: React.FC<PlatformDocumentsViewProps> = ({
  activeSlug,
  isAuthenticated,
  darkMode,
  onToggleDarkMode,
  onSelectDocument,
  onReturnToApp,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<
    'All' | DocumentCategory
  >('All');

  const activeDoc = useMemo(
    () => getPlatformDocumentBySlug(activeSlug),
    [activeSlug]
  );

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return PLATFORM_DOCUMENTS.filter((doc) => {
      if (selectedCategory !== 'All' && doc.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      const inMeta =
        doc.number.includes(q) ||
        doc.title.toLowerCase().includes(q) ||
        doc.summary.toLowerCase().includes(q) ||
        doc.category.toLowerCase().includes(q);
      if (inMeta) return true;
      return doc.sections.some(
        (s) =>
          s.heading.toLowerCase().includes(q) ||
          s.paragraphs.some((p) => p.toLowerCase().includes(q)) ||
          (s.bullets?.some((b) => b.toLowerCase().includes(q)) ?? false)
      );
    });
  }, [searchQuery, selectedCategory]);

  const activeIndex = activeDoc
    ? PLATFORM_DOCUMENTS.findIndex((d) => d.slug === activeDoc.slug)
    : -1;
  const previousDoc =
    activeIndex > 0 ? PLATFORM_DOCUMENTS[activeIndex - 1] : undefined;
  const nextDoc =
    activeIndex >= 0 && activeIndex < PLATFORM_DOCUMENTS.length - 1
      ? PLATFORM_DOCUMENTS[activeIndex + 1]
      : undefined;

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [activeSlug]);

  const handleLinkClick = (
    e: React.MouseEvent<HTMLAnchorElement>,
    slug?: string
  ) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    onSelectDocument(slug);
  };

  const handleReturnClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    onReturnToApp();
  };

  const handleExportMarkdown = (doc: PlatformDocument) => {
    const md = buildDocumentMarkdown(doc);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `SILACIA-${doc.number}-${doc.slug}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const returnHref = isAuthenticated ? '/command-centre' : '/';
  const returnLabel = isAuthenticated ? 'Return to Workspace' : 'Return to Sign In';

  return (
    <div className="min-h-screen w-full bg-[#FBF9F5] dark:bg-[#0B1220] text-[#1C1917] dark:text-slate-100">
      {/* Editorial Top Header */}
      <header className="sticky top-0 z-30 border-b border-stone-200 dark:border-slate-800/90 bg-[#FBF9F5]/95 dark:bg-[#0B1220]/95 backdrop-blur-sm print:hidden">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-6">
          <div className="flex items-center gap-4 min-w-0">
            <a
              href={returnHref}
              onClick={handleReturnClick}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-600 hover:text-[#101D32] dark:text-slate-400 dark:hover:text-white transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {returnLabel}
            </a>

            <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">
              /
            </span>

            <a
              href="/documents"
              onClick={(e) => handleLinkClick(e, undefined)}
              className="inline-flex items-center gap-2.5 min-w-0"
            >
              <img
                src="/brand/silacia-logo.png"
                alt="SILACIA"
                className="h-5 w-auto object-contain shrink-0 dark:hidden"
              />
              <img
                src="/brand/silacia-logo-light.png"
                alt="SILACIA"
                className="h-5 w-auto object-contain shrink-0 hidden dark:block"
              />
              <span className="hidden sm:inline text-xs font-medium tracking-[0.12em] uppercase text-stone-500 dark:text-slate-400 truncate">
                Platform Documents
              </span>
            </a>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            {activeDoc && (
              <a
                href="/documents"
                onClick={(e) => handleLinkClick(e, undefined)}
                className="text-xs font-medium text-[#1E3A8A] dark:text-[#D5B46B] hover:underline whitespace-nowrap"
              >
                All 17 Documents
              </a>
            )}
            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label="Toggle color theme"
              className="p-2 rounded-lg text-stone-600 hover:text-stone-900 dark:text-slate-400 dark:hover:text-slate-100 transition-colors"
            >
              {darkMode ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-[1440px] mx-auto px-4 sm:px-8 py-10 lg:py-14">
        {!activeDoc ? (
          /* Full 17-Document Public Governance Directory */
          <div className="space-y-10">
            <section className="max-w-3xl space-y-4">
              <p className="text-xs font-medium tracking-[0.16em] uppercase text-stone-500 dark:text-slate-400">
                SILACIA Governance Register · 17 Public Policy Instruments
              </p>
              <h1
                className="font-serif-editorial text-3xl sm:text-5xl font-semibold tracking-tight text-[#101D32] dark:text-white leading-[1.12]"
                style={{ textWrap: 'balance' }}
              >
                Platform Legal, Privacy &amp; Research Governance Documents
              </h1>
              <p className="text-base sm:text-lg text-stone-600 dark:text-slate-300 leading-relaxed max-w-2xl">
                Transparent public documentation covering personal data
                stewardship, AI transparency, academic research protections,
                institutional agreements, and South African statutory PAIA
                disclosures.
              </p>
            </section>

            {/* Operational Search & Filter Strip */}
            <div className="border-y border-stone-200 dark:border-slate-800 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="relative w-full lg:max-w-sm">
                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search documents, clauses, POPIA, DPA..."
                  aria-label="Search platform governance documents"
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-700 rounded-md text-stone-900 dark:text-slate-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/30 dark:focus:ring-[#D5B46B]/40"
                />
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
                {CATEGORY_OPTIONS.map((category) => {
                  const selected = selectedCategory === category;
                  return (
                    <button
                      key={category}
                      type="button"
                      onClick={() => setSelectedCategory(category)}
                      className={`pb-1 border-b-2 transition-colors whitespace-nowrap ${
                        selected
                          ? 'border-[#101D32] dark:border-[#D5B46B] text-[#101D32] dark:text-white font-semibold'
                          : 'border-transparent text-stone-500 dark:text-slate-400 hover:text-stone-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {category}
                    </button>
                  );
                })}
              </div>
            </div>

            {filteredDocuments.length === 0 ? (
              <div className="py-12 text-center space-y-3">
                <p className="font-serif-editorial text-lg text-stone-700 dark:text-slate-300">
                  No governance document matched &ldquo;{searchQuery}&rdquo;.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategory('All');
                  }}
                  className="text-xs font-semibold text-[#1E3A8A] dark:text-[#D5B46B] hover:underline"
                >
                  Reset directory filters
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-8 gap-y-1">
                {filteredDocuments.map((doc) => (
                  <a
                    key={doc.slug}
                    href={`/documents/${doc.slug}`}
                    onClick={(e) => handleLinkClick(e, doc.slug)}
                    className="group py-6 border-b border-stone-200 dark:border-slate-800/90 flex flex-col justify-between gap-4 hover:bg-stone-100/60 dark:hover:bg-slate-900/40 px-3 -mx-3 rounded-md transition-colors"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-mono-tabular text-xs font-semibold tracking-wider text-[#9A3412] dark:text-[#D5B46B]">
                          {doc.number}
                        </span>
                        <span className="text-[11px] tracking-wider uppercase text-stone-500 dark:text-slate-400">
                          {doc.category}
                        </span>
                      </div>

                      <h2 className="font-serif-editorial text-xl font-semibold text-[#101D32] dark:text-white group-hover:text-[#1E3A8A] dark:group-hover:text-[#D5B46B] transition-colors leading-snug">
                        {doc.title}
                      </h2>

                      <p className="text-sm text-stone-600 dark:text-slate-300 leading-relaxed">
                        {doc.summary}
                      </p>
                    </div>

                    <div className="flex items-center justify-between text-xs pt-1">
                      <span className="font-mono-tabular text-stone-500 dark:text-slate-400">
                        {doc.version} · Effective {doc.effectiveDate}
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium text-[#1E3A8A] dark:text-[#D5B46B] group-hover:translate-x-0.5 transition-transform">
                        Read document
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </a>
                ))}
              </div>
            )}
          </div>
        ) : (
          /* Single Document Reader Layout: Sticky Directory Rail + 65–75ch Editorial Column */
          <div className="grid grid-cols-1 lg:grid-cols-[270px_minmax(0,1fr)] gap-10 xl:gap-16 items-start">
            {/* Left Document Index Rail */}
            <aside
              aria-label="Governance document directory"
              className="lg:sticky lg:top-24 space-y-4 print:hidden"
            >
              <div className="flex items-center justify-between border-b border-stone-200 dark:border-slate-800 pb-2.5">
                <span className="text-xs font-medium tracking-[0.14em] uppercase text-stone-500 dark:text-slate-400">
                  Document Index (01–17)
                </span>
                <a
                  href="/documents"
                  onClick={(e) => handleLinkClick(e, undefined)}
                  className="text-xs font-medium text-[#1E3A8A] dark:text-[#D5B46B] hover:underline"
                >
                  Overview
                </a>
              </div>

              <nav className="max-h-[70vh] overflow-y-auto pr-1 space-y-0.5">
                {PLATFORM_DOCUMENTS.map((item) => {
                  const isCurrent = item.slug === activeDoc.slug;
                  return (
                    <a
                      key={item.slug}
                      href={`/documents/${item.slug}`}
                      onClick={(e) => handleLinkClick(e, item.slug)}
                      aria-current={isCurrent ? 'page' : undefined}
                      className={`flex items-baseline gap-2.5 py-1.5 px-2 -mx-2 rounded text-xs transition-colors ${
                        isCurrent
                          ? 'bg-stone-200/70 dark:bg-slate-800/90 text-[#101D32] dark:text-white font-semibold'
                          : 'text-stone-600 dark:text-slate-400 hover:text-[#101D32] dark:hover:text-slate-100 hover:bg-stone-100/70 dark:hover:bg-slate-900/50'
                      }`}
                    >
                      <span
                        className={`font-mono-tabular shrink-0 ${
                          isCurrent
                            ? 'text-[#9A3412] dark:text-[#D5B46B]'
                            : 'text-stone-400 dark:text-slate-500'
                        }`}
                      >
                        {item.number}
                      </span>
                      <span className="leading-snug">{item.title}</span>
                    </a>
                  );
                })}
              </nav>
            </aside>

            {/* Editorial Reading Canvas */}
            <article className="max-w-2xl space-y-8">
              <header className="space-y-4 pb-6 border-b border-stone-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs font-medium tracking-[0.14em] uppercase text-stone-500 dark:text-slate-400">
                    <span className="font-mono-tabular text-[#9A3412] dark:text-[#D5B46B] font-semibold">
                      DOCUMENT {activeDoc.number}
                    </span>
                    {' · '}
                    <span>{activeDoc.category}</span>
                    {' · '}
                    <span className="font-mono-tabular">
                      {activeDoc.version}
                    </span>
                  </p>

                  <div className="flex items-center gap-4 text-xs print:hidden">
                    <button
                      type="button"
                      onClick={() => handleExportMarkdown(activeDoc)}
                      className="inline-flex items-center gap-1.5 text-stone-600 dark:text-slate-300 hover:text-[#101D32] dark:hover:text-white transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export Markdown
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 text-stone-600 dark:text-slate-300 hover:text-[#101D32] dark:hover:text-white transition-colors"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print
                    </button>
                  </div>
                </div>

                <h1
                  className="font-serif-editorial text-3xl sm:text-4xl lg:text-[42px] font-semibold tracking-tight text-[#101D32] dark:text-white leading-[1.15]"
                  style={{ textWrap: 'balance' }}
                >
                  {activeDoc.title}
                </h1>

                <p className="font-serif-editorial italic text-lg text-stone-600 dark:text-slate-300 leading-relaxed">
                  {activeDoc.summary}
                </p>

                {/* Accession Metadata Definition List */}
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3 pt-4 border-t border-stone-200/80 dark:border-slate-800/80 text-xs">
                  <div>
                    <dt className="uppercase tracking-widest text-stone-400 dark:text-slate-500">
                      Effective Date
                    </dt>
                    <dd className="font-mono-tabular mt-0.5 text-stone-800 dark:text-slate-200">
                      {activeDoc.effectiveDate}
                    </dd>
                  </div>
                  <div>
                    <dt className="uppercase tracking-widest text-stone-400 dark:text-slate-500">
                      Applies To
                    </dt>
                    <dd className="mt-0.5 text-stone-800 dark:text-slate-200">
                      {activeDoc.appliesTo}
                    </dd>
                  </div>
                  <div>
                    <dt className="uppercase tracking-widest text-stone-400 dark:text-slate-500">
                      Governance Contact
                    </dt>
                    <dd className="font-mono-tabular mt-0.5 text-stone-800 dark:text-slate-200">
                      informationofficer@silacia.co.za
                    </dd>
                  </div>
                  <div>
                    <dt className="uppercase tracking-widest text-stone-400 dark:text-slate-500">
                      Instrument Reference
                    </dt>
                    <dd className="font-mono-tabular mt-0.5 text-stone-800 dark:text-slate-200">
                      SILACIA-{activeDoc.number}-{activeDoc.version.toUpperCase()}
                    </dd>
                  </div>
                </dl>
              </header>

              {/* Key Commitments Summary */}
              <section
                aria-label="Key commitments"
                className="p-5 border border-stone-200 dark:border-slate-800 bg-stone-100/50 dark:bg-slate-900/40 rounded-md space-y-2.5"
              >
                <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#101D32] dark:text-[#D5B46B]">
                  Key Commitments
                </h2>
                <ul className="space-y-2 text-sm text-stone-700 dark:text-slate-300 leading-relaxed list-disc pl-5">
                  {activeDoc.keyTakeaways.map((point, idx) => (
                    <li key={idx}>{point}</li>
                  ))}
                </ul>
              </section>

              {/* Long-form Policy Body */}
              <div className="space-y-8 font-serif-editorial text-[17px] text-[#292524] dark:text-slate-200 leading-[1.78]">
                {activeDoc.sections.map((section, sectionIdx) => (
                  <section key={section.heading} className="space-y-3.5">
                    <h2 className="font-sans text-base font-semibold tracking-tight text-[#101D32] dark:text-white pt-2">
                      {section.heading}
                    </h2>
                    {section.paragraphs.map((paragraph, pIdx) => (
                      <p
                        key={pIdx}
                        className={
                          sectionIdx === 0 && pIdx === 0
                            ? 'first-letter:text-5xl first-letter:font-serif-editorial first-letter:font-semibold first-letter:float-left first-letter:mr-3 first-letter:mt-1 first-letter:leading-[0.85] first-letter:text-[#101D32] dark:first-letter:text-[#D5B46B]'
                            : ''
                        }
                      >
                        {paragraph}
                      </p>
                    ))}
                    {section.bullets && section.bullets.length > 0 && (
                      <ul className="space-y-2 pl-5 list-disc text-[16px] text-stone-700 dark:text-slate-300">
                        {section.bullets.map((bullet, bIdx) => (
                          <li key={bIdx}>{bullet}</li>
                        ))}
                      </ul>
                    )}
                  </section>
                ))}
              </div>

              {/* Previous / Next Document Links */}
              <nav
                aria-label="Adjacent governance documents"
                className="pt-8 mt-10 border-t border-stone-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-6 print:hidden"
              >
                <div>
                  {previousDoc && (
                    <a
                      href={`/documents/${previousDoc.slug}`}
                      onClick={(e) => handleLinkClick(e, previousDoc.slug)}
                      className="group inline-flex flex-col gap-1 text-left"
                    >
                      <span className="inline-flex items-center gap-1 text-[11px] uppercase tracking-widest text-stone-500 dark:text-slate-400">
                        <ArrowLeft className="w-3 h-3" />
                        Previous Document ({previousDoc.number})
                      </span>
                      <span className="font-serif-editorial text-base font-semibold text-[#101D32] dark:text-white group-hover:text-[#1E3A8A] dark:group-hover:text-[#D5B46B] transition-colors">
                        {previousDoc.title}
                      </span>
                    </a>
                  )}
                </div>

                <div className="sm:text-right flex sm:justify-end">
                  {nextDoc && (
                    <a
                      href={`/documents/${nextDoc.slug}`}
                      onClick={(e) => handleLinkClick(e, nextDoc.slug)}
                      className="group inline-flex flex-col sm:items-end gap-1"
                    >
                      <span className="inline-flex items-center gap-1 text-[11px] uppercase tracking-widest text-stone-500 dark:text-slate-400">
                        Next Document ({nextDoc.number})
                        <ArrowRight className="w-3 h-3" />
                      </span>
                      <span className="font-serif-editorial text-base font-semibold text-[#101D32] dark:text-white group-hover:text-[#1E3A8A] dark:group-hover:text-[#D5B46B] transition-colors">
                        {nextDoc.title}
                      </span>
                    </a>
                  )}
                </div>
              </nav>
            </article>
          </div>
        )}
      </div>

      <footer className="border-t border-stone-200 dark:border-slate-800/90 mt-14 py-8">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8 flex flex-wrap items-center justify-between gap-4 text-xs text-stone-500 dark:text-slate-400">
          <span>
            SILACIA Legal &amp; Governance Repository (
            <a
              href="https://silacia.co.za"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-[#101D32] dark:hover:text-white"
            >
              silacia.co.za
            </a>
            ) · Inquiries:{' '}
            <a
              href="mailto:informationofficer@silacia.co.za"
              className="underline hover:text-[#101D32] dark:hover:text-white"
            >
              informationofficer@silacia.co.za
            </a>
          </span>
          <a
            href={returnHref}
            onClick={handleReturnClick}
            className="font-medium text-[#1E3A8A] dark:text-[#D5B46B] hover:underline"
          >
            {returnLabel}
          </a>
        </div>
      </footer>
    </div>
  );
};
