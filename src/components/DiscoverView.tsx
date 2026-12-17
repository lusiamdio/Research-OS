import React, { useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Compass,
  ExternalLink,
  Globe,
  Languages,
  Loader2,
  Play,
  Search,
} from 'lucide-react';
import type {
  CandidateResearchGap,
  LibraryDocument,
  ResearchMethodology,
  ResearchSource,
} from '../types/research';
import { apiFetch } from '../utils/api';

interface DiscoverViewProps {
  initialQuery?: string;
  onQuerySync?: (query: string) => void;
  onAddSourceToLibrary: (doc: LibraryDocument) => void;
  onLaunchResearch: (params: {
    question: string;
    methodology: ResearchMethodology;
    africaFirst: boolean;
    multilingual: boolean;
  }) => void;
  onBalanceUpdated?: (nextBalance: number) => void;
}

export const DiscoverView: React.FC<DiscoverViewProps> = ({
  initialQuery = '',
  onQuerySync,
  onAddSourceToLibrary,
  onLaunchResearch,
  onBalanceUpdated,
}) => {
  const [query, setQuery] = useState(initialQuery);
  const [africaFirst, setAfricaFirst] = useState(true);
  const [multilingual, setMultilingual] = useState(false);
  const [selectedLangs, setSelectedLangs] = useState<Array<'en' | 'fr' | 'pt' | 'ar'>>([
    'en',
    'fr',
    'pt',
    'ar',
  ]);
  const [includeOpenAlex, setIncludeOpenAlex] = useState(true);
  const [includeCrossref, setIncludeCrossref] = useState(true);
  const [includeArxiv, setIncludeArxiv] = useState(true);
  const [includeWebGrounding, setIncludeWebGrounding] = useState(true);
  const [sortBy, setSortBy] = useState<'relevance' | 'citations' | 'year'>('relevance');
  const [loading, setLoading] = useState(false);
  const [gapLoading, setGapLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ResearchSource[]>([]);
  const [candidateGaps, setCandidateGaps] = useState<CandidateResearchGap[]>([]);
  const [translatedQueries, setTranslatedQueries] = useState<Record<string, string>>({});
  const [briefingNotes, setBriefingNotes] = useState('');
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());

  const lastAutoQueryRef = useRef<string>('');

  const executeSearch = async (targetQuery: string, syncRoute = true) => {
    const trimmed = targetQuery.trim();
    if (!trimmed) return;
    if (syncRoute) {
      onQuerySync?.(trimmed);
    }
    lastAutoQueryRef.current = trimmed;
    setLoading(true);
    setError(null);
    setCandidateGaps([]);
    try {
      const res = await apiFetch('/api/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          africaFirst,
          multilingual,
          languages: multilingual ? selectedLangs : ['en'],
          includeOpenAlex,
          includeCrossref,
          includeArxiv,
          includeWebGrounding,
          maxResults: 22,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Discovery request failed');
      setResults(data.sources || []);
      setBriefingNotes(data.briefingNotes || '');
      setTranslatedQueries(data.translatedQueries || {});
      if (typeof data.tokenBalance === 'number') {
        onBalanceUpdated?.(data.tokenBalance);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Discovery failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const trimmed = (initialQuery || '').trim();
    if (trimmed) {
      setQuery(trimmed);
      if (trimmed !== lastAutoQueryRef.current) {
        executeSearch(trimmed, false);
      }
    }
  }, [initialQuery]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSearch(query, true);
  };

  const handleDiscoverGaps = async () => {
    if (!query.trim()) return;
    setGapLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/gaps/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: query.trim(), africaFirst }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gap discovery failed');
      setCandidateGaps(data.candidateGaps || []);
      if (results.length === 0 && data.sources) {
        setResults(data.sources);
      }
      if (typeof data.tokenBalance === 'number') {
        onBalanceUpdated?.(data.tokenBalance);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gap discovery failed');
    } finally {
      setGapLoading(false);
    }
  };

  const toggleLang = (lang: 'fr' | 'pt' | 'ar') => {
    setSelectedLangs((prev) =>
      prev.includes(lang) ? prev.filter((l) => l !== lang) : [...prev, lang]
    );
  };

  const sortedResults = [...results].sort((a, b) => {
    if (sortBy === 'citations') return (b.citationCount || 0) - (a.citationCount || 0);
    if (sortBy === 'year') return (b.year || 0) - (a.year || 0);
    return b.relevanceScore - a.relevanceScore;
  });

  const handleSaveToLibrary = (src: ResearchSource) => {
    const rawText = `${src.title}\nAuthors: ${src.authors.length > 0 ? src.authors.join(', ') : 'Not listed'}\nVenue: ${src.venue} (${src.year ?? 'n.d.'})\nDOI: ${src.doi || 'N/A'}\nURL: ${src.url}\n\n${src.abstract}`;
    onAddSourceToLibrary({
      id: `lib_${Date.now()}_${src.id}`,
      title: src.title,
      fileName: `${src.origin}_${src.id}.txt`,
      mimeType: 'text/plain',
      uploadedAt: new Date().toISOString(),
      collection: src.isAfricanContext
        ? 'African Research Intelligence'
        : 'Discovered Literature',
      wordCount: rawText.split(/\s+/).length,
      chunkCount: 1,
      chunks: [{ id: 'chunk_1', index: 1, text: rawText }],
      rawText,
    });
    setSavedIds((prev) => new Set(prev).add(src.id));
  };

  return (
    <div className="w-full space-y-10">
      <section className="space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Multilingual Discovery & Research Gap Engine
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Federated scholarly retrieval across English, French, Portuguese, and Arabic indexes with candidate research gap detection.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs shrink-0">
            <button
              type="button"
              onClick={() => setAfricaFirst((v) => !v)}
              className={`inline-flex items-center gap-1.5 font-medium transition-colors whitespace-nowrap ${
                africaFirst
                  ? 'text-blue-700 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              {africaFirst ? 'Africa-First Boost: On' : 'Global Ranking'}
            </button>

            <button
              type="button"
              onClick={() => setMultilingual((v) => !v)}
              className={`inline-flex items-center gap-1.5 font-medium transition-colors whitespace-nowrap ${
                multilingual
                  ? 'text-blue-700 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Languages className="w-3.5 h-3.5" />
              {multilingual ? 'Cross-Language: On' : 'English Only'}
            </button>
          </div>
        </div>

        <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search academic literature, DOIs, or African policy intersections..."
              className="w-full rounded-xl bg-slate-100/70 dark:bg-slate-900/60 pl-10 pr-4 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
            />
          </div>
          <button
            type="submit"
            disabled={!query.trim() || loading}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Searching
              </>
            ) : (
              'Search Sources'
            )}
          </button>
          <button
            type="button"
            onClick={handleDiscoverGaps}
            disabled={!query.trim() || gapLoading}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100/80 dark:bg-slate-900/80 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {gapLoading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Scanning Gaps
              </>
            ) : (
              <>
                <Compass className="w-3.5 h-3.5" />
                Detect Candidate Gaps
              </>
            )}
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-5 text-slate-600 dark:text-slate-300">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeOpenAlex}
                onChange={(e) => setIncludeOpenAlex(e.target.checked)}
                className="text-blue-700"
              />
              OpenAlex
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeCrossref}
                onChange={(e) => setIncludeCrossref(e.target.checked)}
                className="text-blue-700"
              />
              Crossref
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeArxiv}
                onChange={(e) => setIncludeArxiv(e.target.checked)}
                className="text-blue-700"
              />
              arXiv
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeWebGrounding}
                onChange={(e) => setIncludeWebGrounding(e.target.checked)}
                className="text-blue-700"
              />
              Policy Grounding
            </label>
            {multilingual && (
              <span className="flex items-center gap-3 text-slate-500">
                {(['fr', 'pt', 'ar'] as const).map((l) => (
                  <label key={l} className="inline-flex items-center gap-1 cursor-pointer uppercase">
                    <input
                      type="checkbox"
                      checked={selectedLangs.includes(l)}
                      onChange={() => toggleLang(l)}
                      className="text-blue-700"
                    />
                    {l}
                  </label>
                ))}
              </span>
            )}
          </div>

          <div className="flex items-center gap-4">
            {(['relevance', 'citations', 'year'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setSortBy(mode)}
                className={`text-xs font-medium capitalize transition-colors ${
                  sortBy === mode
                    ? 'text-blue-700 dark:text-blue-400 font-semibold'
                    : 'text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        {Object.keys(translatedQueries).length > 0 && (
          <div className="text-xs text-slate-400 font-mono-tabular">
            Cross-language queries:{' '}
            {Object.entries(translatedQueries)
              .map(([k, v]) => `${k.toUpperCase()}: "${v}"`)
              .join(' · ')}
          </div>
        )}
      </section>

      {error && <div className="text-sm text-red-700 dark:text-red-400">{error}</div>}

      {candidateGaps.length > 0 && (
        <section className="space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Candidate Research Gaps & Opportunities
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Inferred from retrieved federated coverage; verify against specialized archives before claiming absolute novelty.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-8">
            {candidateGaps.map((gap) => (
              <div key={gap.id} className="space-y-2">
                <div className="flex items-center justify-between text-xs font-mono-tabular">
                  <span className="font-semibold text-blue-700 dark:text-blue-400">
                    {gap.id} · Candidate Gap
                  </span>
                  <span className="text-slate-400">Novelty: {gap.noveltySignal}</span>
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {gap.title}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {gap.rationale}
                </p>
                <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
                  {gap.proposedQuestions.map((pq, i) => (
                    <div key={i}>• {pq}</div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onLaunchResearch({
                      question: gap.proposedQuestions[0] || gap.title,
                      methodology: 'deep_research',
                      africaFirst,
                      multilingual,
                    })
                  }
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline pt-1"
                >
                  <Play className="w-3 h-3" />
                  Investigate in Research Council
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {briefingNotes && (
        <section className="space-y-2">
          <h2 className="text-xs font-semibold text-slate-400">
            Institutional Web Grounding Briefing
          </h2>
          <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed font-serif-editorial whitespace-pre-line">
            {briefingNotes}
          </p>
        </section>
      )}

      {sortedResults.length > 0 && (
        <section className="grid grid-cols-1 xl:grid-cols-2 gap-x-12 gap-y-8">
          {sortedResults.map((src) => {
            const isSaved = savedIds.has(src.id);
            return (
              <article key={src.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 font-mono-tabular">
                  <span>
                    {src.origin} · {(src.language || 'en').toUpperCase()} · {src.year ?? 'n.d.'} ·{' '}
                    {typeof src.citationCount === 'number'
                      ? `${src.citationCount} citations`
                      : 'Preprint / Report'}
                    {src.openAccess ? ' · Open Access' : ''}
                    {src.isAfricanContext ? ' · Africa Context' : ''}
                  </span>
                  <span>Relevance {src.relevanceScore}%</span>
                </div>

                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {src.title}
                </h3>
                {src.originalTitle && (
                  <div className="text-xs italic text-slate-500">
                    Original ({src.language?.toUpperCase()}): {src.originalTitle}
                  </div>
                )}

                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {src.authors.length > 0 ? `${src.authors.join(', ')} — ` : ''}
                  {src.venue}
                  {src.doi ? ` · DOI: ${src.doi}` : ''}
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed font-serif-editorial line-clamp-3">
                  {src.abstract}
                </p>

                <div className="flex flex-wrap items-center gap-5 pt-1 text-xs">
                  <button
                    type="button"
                    onClick={() => handleSaveToLibrary(src)}
                    disabled={isSaved}
                    className="inline-flex items-center gap-1.5 font-medium text-blue-700 dark:text-blue-400 hover:underline disabled:text-emerald-700 dark:disabled:text-emerald-400"
                  >
                    {isSaved ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Added to Library
                      </>
                    ) : (
                      <>
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        Add to Library
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onLaunchResearch({
                        question: `Investigate the evidence, methodology, and policy implications surrounding: ${src.title}`,
                        methodology: 'deep_research',
                        africaFirst,
                        multilingual,
                      })
                    }
                    className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Convene Council
                  </button>

                  {src.url.startsWith('http') && (
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                    >
                      Source URL
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
};
