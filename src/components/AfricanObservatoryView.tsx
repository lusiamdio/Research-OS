import React, { useEffect, useState } from 'react';
import {
  Building2,
  ExternalLink,
  Globe,
  Loader2,
  Play,
  Search,
} from 'lucide-react';
import { AFRICAN_COUNTRIES } from '../data/africanCountries';
import type {
  AfricanRegion,
  CountryObservatoryProfile,
  ResearchMethodology,
} from '../types/research';
import { apiFetch } from '../utils/api';

interface AfricanObservatoryViewProps {
  initialIso3?: string;
  initialMode?: 'profile' | 'compare';
  initialCompareIso3?: string[];
  onRouteChange?: (opts: {
    iso3?: string;
    mode?: 'profile' | 'compare';
    compareIso3List?: string[];
  }) => void;
  onDiscoverInstitution?: (instName: string) => void;
  onLaunchResearch: (params: {
    question: string;
    methodology: ResearchMethodology;
    africaFirst: boolean;
    multilingual: boolean;
  }) => void;
  onBalanceUpdated?: (nextBalance: number) => void;
}

const REGIONS: Array<AfricanRegion | 'All'> = [
  'All',
  'North Africa',
  'West Africa',
  'East Africa',
  'Central Africa',
  'Southern Africa',
];

function MiniSparkline({ series }: { series: Array<{ year: number; value: number }> }) {
  if (series.length < 2) {
    return <span className="text-[11px] text-slate-400">No series</span>;
  }
  const vals = series.map((s) => s.value);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const range = max - min || 1;
  const W = 96;
  const H = 26;
  const pts = series
    .map((s, idx) => {
      const x = (idx / (series.length - 1)) * (W - 4) + 2;
      const y = H - 3 - ((s.value - min) / range) * (H - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg width={W} height={H} className="overflow-visible" aria-hidden="true">
      <polyline fill="none" stroke="#2563EB" strokeWidth="1.6" points={pts} />
    </svg>
  );
}

export const AfricanObservatoryView: React.FC<AfricanObservatoryViewProps> = ({
  initialIso3 = 'KEN',
  initialMode = 'profile',
  initialCompareIso3,
  onRouteChange,
  onDiscoverInstitution,
  onLaunchResearch,
  onBalanceUpdated,
}) => {
  const [regionFilter, setRegionFilter] = useState<AfricanRegion | 'All'>('All');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedIso3, setSelectedIso3] = useState<string>(initialIso3 || 'KEN');
  const [compareIso3List, setCompareIso3List] = useState<string[]>(
    initialCompareIso3 && initialCompareIso3.length > 0
      ? initialCompareIso3
      : ['ZAF', 'KEN', 'NGA']
  );
  const [mode, setMode] = useState<'profile' | 'compare'>(initialMode);

  const [profile, setProfile] = useState<CountryObservatoryProfile | null>(null);
  const [compareProfiles, setCompareProfiles] = useState<
    CountryObservatoryProfile[]
  >([]);
  const [loading, setLoading] = useState(false);
  const [briefLoading, setBriefLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialIso3) setSelectedIso3(initialIso3);
  }, [initialIso3]);

  useEffect(() => {
    if (initialMode) setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (initialCompareIso3 && initialCompareIso3.length > 0) {
      setCompareIso3List(initialCompareIso3);
    }
  }, [initialCompareIso3]);

  const filteredCountries = AFRICAN_COUNTRIES.filter((c) => {
    const matchesRegion = regionFilter === 'All' || c.region === regionFilter;
    const matchesSearch =
      !searchTerm.trim() ||
      c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      c.capital.toLowerCase().includes(searchTerm.toLowerCase());
    return matchesRegion && matchesSearch;
  });

  const loadCountryProfile = async (iso3: string, includeBrief = false) => {
    if (includeBrief) {
      setBriefLoading(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await apiFetch('/api/observatory/country', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ iso3, includeBrief }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load country data');
      setProfile(data);
      if (typeof data.tokenBalance === 'number') {
        onBalanceUpdated?.(data.tokenBalance);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Country fetch failed');
    } finally {
      setLoading(false);
      setBriefLoading(false);
    }
  };

  const loadComparison = async (isoList: string[]) => {
    if (isoList.length === 0) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/observatory/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ iso3List: isoList }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Comparison fetch failed');
      setCompareProfiles(data.profiles || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Comparison failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (mode === 'profile') {
      loadCountryProfile(selectedIso3, false);
    } else {
      loadComparison(compareIso3List);
    }
  }, [selectedIso3, mode]);

  const toggleCompareCountry = (iso3: string) => {
    setCompareIso3List((prev) => {
      const next = prev.includes(iso3)
        ? prev.length > 1
          ? prev.filter((c) => c !== iso3)
          : prev
        : [...prev.slice(-2), iso3];
      onRouteChange?.({ mode: 'compare', compareIso3List: next });
      return next;
    });
  };

  return (
    <div className="space-y-10">
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            African Intelligence Observatory
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Live World Bank Open Data indicators and OpenAlex national research output across all 54 African Union states.
          </p>
        </div>

        <div className="flex items-center gap-5 text-xs shrink-0">
          <button
            type="button"
            onClick={() => {
              setMode('profile');
              onRouteChange?.({ mode: 'profile', iso3: selectedIso3 });
            }}
            className={`font-medium transition-colors ${
              mode === 'profile'
                ? 'text-blue-700 dark:text-blue-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            Country Profile
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('compare');
              onRouteChange?.({
                mode: 'compare',
                compareIso3List,
              });
            }}
            className={`font-medium transition-colors ${
              mode === 'compare'
                ? 'text-blue-700 dark:text-blue-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            Compare Countries ({compareIso3List.length})
          </button>
        </div>
      </section>

      {error && <div className="text-sm text-red-700 dark:text-red-400">{error}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-10 items-start">
        {/* Left 4 Cols: Borderless 54-Country Directory */}
        <aside className="xl:col-span-4 space-y-4">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search 54 African countries..."
              className="w-full pl-8 pr-3 py-2 text-xs rounded-lg bg-slate-100/70 dark:bg-slate-900/60 text-slate-900 dark:text-slate-100 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-3 text-[11px]">
            {REGIONS.map((reg) => (
              <button
                key={reg}
                type="button"
                onClick={() => setRegionFilter(reg)}
                className={`font-medium transition-colors ${
                  regionFilter === reg
                    ? 'text-blue-700 dark:text-blue-400 font-semibold'
                    : 'text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {reg === 'All' ? 'All (54)' : reg.replace(' Africa', '')}
              </button>
            ))}
          </div>

          <div className="space-y-1 max-h-[600px] overflow-y-auto pr-2">
            {filteredCountries.map((c) => {
              const active =
                mode === 'profile'
                  ? selectedIso3 === c.iso3
                  : compareIso3List.includes(c.iso3);
              return (
                <button
                  key={c.iso3}
                  type="button"
                  onClick={() => {
                    if (mode === 'profile') {
                      setSelectedIso3(c.iso3);
                      onRouteChange?.({ mode: 'profile', iso3: c.iso3 });
                    } else {
                      toggleCompareCountry(c.iso3);
                    }
                  }}
                  className="w-full text-left py-2 flex items-center justify-between gap-2 group"
                >
                  <div>
                    <div
                      className={`text-xs transition-colors ${
                        active
                          ? 'font-semibold text-blue-700 dark:text-blue-400'
                          : 'font-medium text-slate-800 dark:text-slate-200 group-hover:text-blue-700 dark:group-hover:text-blue-400'
                      }`}
                    >
                      {c.name}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {c.region} · {c.capital}
                    </div>
                  </div>
                  <span className="font-mono-tabular text-[11px] text-slate-400">
                    {c.iso3}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right 8 Cols: Live Profile or Comparison */}
        <div className="xl:col-span-8 space-y-10">
          {loading ? (
            <div className="py-12 text-center space-y-3">
              <Loader2 className="w-6 h-6 animate-spin text-blue-700 dark:text-blue-400 mx-auto" />
              <p className="text-xs text-slate-500">
                Retrieving live World Bank Open Data and OpenAlex national research records...
              </p>
            </div>
          ) : mode === 'compare' ? (
            <section className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Comparative African Country Matrix (Select up to 3 nations)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Selected: {compareIso3List.join(' · ')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => loadComparison(compareIso3List)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  Refresh Comparison
                </button>
              </div>

              {compareProfiles.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="text-left py-2.5 pr-4 font-semibold">Indicator</th>
                        {compareProfiles.map((p) => (
                          <th key={p.country.iso3} className="text-right py-2.5 px-3 font-semibold">
                            {p.country.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="font-mono-tabular">
                      <tr className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40">
                        <td className="py-2.5 pr-4 font-sans font-medium">
                          Total OpenAlex Publications
                        </td>
                        {compareProfiles.map((p) => (
                          <td key={p.country.iso3} className="py-2.5 px-3 text-right">
                            {p.researchMetrics.totalIndexedWorks.toLocaleString()}
                          </td>
                        ))}
                      </tr>
                      <tr className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40">
                        <td className="py-2.5 pr-4 font-sans font-medium">
                          Recent Works (Since 2021)
                        </td>
                        {compareProfiles.map((p) => (
                          <td key={p.country.iso3} className="py-2.5 px-3 text-right">
                            {p.researchMetrics.recentWorksCount.toLocaleString()}
                          </td>
                        ))}
                      </tr>
                      {compareProfiles[0].indicators.map((ind, idx) => (
                        <tr
                          key={ind.code}
                          className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40"
                        >
                          <td className="py-2.5 pr-4 font-sans font-medium">
                            {ind.label} ({ind.unit})
                          </td>
                          {compareProfiles.map((p) => {
                            const match = p.indicators[idx];
                            return (
                              <td key={p.country.iso3} className="py-2.5 px-3 text-right">
                                {match?.latestValue !== null
                                  ? `${match.latestValue} (${match.latestYear})`
                                  : 'N/A'}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : profile ? (
            <>
              <section className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div>
                    <div className="text-xs text-slate-400">
                      {profile.country.region} · Capital: {profile.country.capital} ·{' '}
                      {profile.country.languages.join(', ')}
                    </div>
                    <h2 className="text-2xl font-semibold text-slate-900 dark:text-slate-100 mt-1">
                      {profile.country.name}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => loadCountryProfile(profile.country.iso3, true)}
                      disabled={briefLoading}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                    >
                      {briefLoading ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Synthesizing Brief
                        </>
                      ) : (
                        <>
                          <Globe className="w-3.5 h-3.5" />
                          Generate Intelligence Brief (10 tokens)
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onLaunchResearch({
                          question: `Analyze economic growth, digital infrastructure, R&D capacity, and policy priorities in ${profile.country.name} (${profile.country.region}).`,
                          methodology: 'policy_analysis',
                          africaFirst: true,
                          multilingual: profile.country.languages.some((l) =>
                            ['French', 'Portuguese', 'Arabic'].includes(l)
                          ),
                        })
                      }
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Investigate in Council
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                  {profile.indicators.map((ind) => (
                    <div key={ind.code} className="space-y-1.5">
                      <div className="text-[11px] font-medium text-slate-400">
                        {ind.category} · {ind.label}
                      </div>
                      <div className="flex items-end justify-between gap-2">
                        <div className="font-mono-tabular">
                          <div className="text-base font-semibold text-slate-900 dark:text-slate-100">
                            {ind.latestValue !== null
                              ? `${ind.latestValue.toLocaleString()} ${ind.unit}`
                              : 'No recent series'}
                          </div>
                          {ind.latestYear && (
                            <div className="text-[11px] text-slate-400">
                              Year {ind.latestYear}
                            </div>
                          )}
                        </div>
                        <MiniSparkline series={ind.series} />
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {profile.intelligenceBrief && (
                <section className="space-y-5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Country Intelligence Brief — {profile.country.name}
                  </h3>
                  <p className="text-base leading-7 text-slate-700 dark:text-slate-300 font-serif-editorial">
                    {profile.intelligenceBrief.summary}
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
                    {profile.intelligenceBrief.categories.map((cat) => (
                      <div key={cat.category} className="space-y-1">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {cat.category}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {cat.assessment}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      National Research Capacity (OpenAlex)
                    </h3>
                  </div>
                  <div className="text-xs font-mono-tabular text-slate-400">
                    {profile.researchMetrics.totalIndexedWorks.toLocaleString()} works ·{' '}
                    {profile.researchMetrics.recentWorksCount.toLocaleString()} since 2021
                  </div>
                </div>

                {profile.researchMetrics.topInstitutions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Leading Institutions:
                    </span>
                    {profile.researchMetrics.topInstitutions.map((inst) => (
                      <button
                        key={inst.name}
                        type="button"
                        onClick={() => {
                          if (onDiscoverInstitution) {
                            onDiscoverInstitution(inst.name);
                          } else {
                            onLaunchResearch({
                              question: `Analyze research output, thematic strengths, and policy collaborations of ${inst.name} in ${profile.country.name}.`,
                              methodology: 'scoping_review',
                              africaFirst: true,
                              multilingual: false,
                            });
                          }
                        }}
                        className="text-blue-700 dark:text-blue-400 hover:underline text-left"
                      >
                        {inst.name} ({inst.worksCount.toLocaleString()})
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-3">
                  {profile.researchMetrics.recentPublications.map((pub, idx) => (
                    <div key={idx} className="flex items-start justify-between gap-4">
                      <div className="space-y-0.5">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {pub.title}
                        </div>
                        <div className="text-[11px] font-mono-tabular text-slate-400">
                          {pub.venue} · {pub.year ?? 'n.d.'} · {pub.citations} citations
                        </div>
                      </div>
                      <a
                        href={pub.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-blue-700 dark:text-blue-400 hover:underline shrink-0 inline-flex items-center gap-1"
                      >
                        Record
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  ))}
                </div>
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
