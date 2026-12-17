import { Type, ThinkingLevel } from '@google/genai';
import type { ResearchSource } from '../src/types/research.ts';
import { getGeminiClient, withRetry } from './gemini.ts';

const AFRICAN_COUNTRY_CODES = new Set([
  'DZ', 'AO', 'BJ', 'BW', 'BF', 'BI', 'CV', 'CM', 'CF', 'TD', 'KM', 'CG', 'CD',
  'CI', 'DJ', 'EG', 'GQ', 'ER', 'SZ', 'ET', 'GA', 'GM', 'GH', 'GN', 'GW', 'KE',
  'LS', 'LR', 'LY', 'MG', 'MW', 'ML', 'MR', 'MU', 'MA', 'MZ', 'NA', 'NE', 'NG',
  'RW', 'ST', 'SN', 'SC', 'SL', 'SO', 'ZA', 'SS', 'SD', 'TZ', 'TG', 'TN', 'UG',
  'ZM', 'ZW',
]);

const AFRICA_KEYWORDS = [
  'africa',
  'african',
  'afrique',
  'africain',
  'sub-saharan',
  'nigeria',
  'kenya',
  'south africa',
  'ghana',
  'ethiopia',
  'egypt',
  'morocco',
  'maroc',
  'rwanda',
  'senegal',
  'tanzania',
  'uganda',
  'zambia',
  'zimbabwe',
  'botswana',
  'namibia',
  'angola',
  'mozambique',
  'afdb',
  'uneca',
  'afcfta',
  'ecowas',
  'sadc',
  'african union',
  'nairobi',
  'lagos',
  'cape town',
  'johannesburg',
  'addis ababa',
  'cairo',
  'kigali',
  'accra',
  'dakar',
];

function reconstructOpenAlexAbstract(
  invertedIndex: Record<string, number[]> | null | undefined
): string {
  if (!invertedIndex) return '';
  const words: [number, string][] = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    for (const pos of positions) {
      words.push([pos, word]);
    }
  }
  words.sort((a, b) => a[0] - b[0]);
  return words.map(([, w]) => w).join(' ').slice(0, 1400);
}

function detectAfricanText(text: string): boolean {
  const lower = text.toLowerCase();
  return AFRICA_KEYWORDS.some((kw) => lower.includes(kw));
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2)
  );
}

function computeRelevance(
  query: string,
  title: string,
  abstract: string,
  citationCount: number,
  year: number | null,
  isAfricanContext: boolean,
  africaFirst: boolean
): number {
  const qTokens = tokenize(query);
  const tTokens = tokenize(`${title} ${abstract}`);
  let overlap = 0;
  for (const tok of qTokens) {
    if (tTokens.has(tok)) overlap += 1;
  }
  const lexicalScore = qTokens.size > 0 ? (overlap / qTokens.size) * 55 : 25;
  const citationBoost = Math.min(20, Math.log10((citationCount || 0) + 1) * 7);
  const recencyBoost = year ? Math.max(0, Math.min(15, (year - 2012) * 1.1)) : 4;
  const africaBoost = africaFirst && isAfricanContext ? 15 : 0;
  return Math.min(99, Math.round(lexicalScore + citationBoost + recencyBoost + africaBoost));
}

export async function searchOpenAlex(
  query: string,
  limit = 10,
  africaFirst = false,
  languageCode?: 'en' | 'fr' | 'pt' | 'ar'
): Promise<Omit<ResearchSource, 'id'>[]> {
  const retrievedAt = new Date().toISOString();
  const params = new URLSearchParams({
    search: query,
    'per-page': String(limit),
    sort: 'relevance_score:desc',
    mailto: 'research@silacia.org',
  });
  if (languageCode) {
    params.set('filter', `language:${languageCode}`);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(`https://api.openalex.org/works?${params.toString()}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: Array<{
        id?: string;
        doi?: string;
        title?: string;
        language?: string;
        publication_year?: number;
        cited_by_count?: number;
        open_access?: { is_oa?: boolean; oa_url?: string };
        primary_location?: {
          landing_page_url?: string;
          source?: { display_name?: string };
          license?: string;
        };
        authorships?: Array<{
          author?: { display_name?: string };
          institutions?: Array<{ display_name?: string; country_code?: string }>;
        }>;
        abstract_inverted_index?: Record<string, number[]>;
      }>;
    };

    const items: Omit<ResearchSource, 'id'>[] = [];
    for (const w of data.results || []) {
      if (!w.title) continue;
      const authors = (w.authorships || [])
        .slice(0, 5)
        .map((a) => a.author?.display_name)
        .filter((n): n is string => Boolean(n));
      const institutions = Array.from(
        new Set(
          (w.authorships || [])
            .flatMap((a) => a.institutions || [])
            .map((inst) => inst.display_name)
            .filter((n): n is string => Boolean(n))
        )
      ).slice(0, 4);
      const hasAfricanCountry = (w.authorships || []).some((a) =>
        (a.institutions || []).some(
          (inst) => inst.country_code && AFRICAN_COUNTRY_CODES.has(inst.country_code)
        )
      );
      const abstract = reconstructOpenAlexAbstract(w.abstract_inverted_index);
      const isAfricanContext =
        hasAfricanCountry || detectAfricanText(`${w.title} ${abstract}`);
      const doiClean = w.doi ? w.doi.replace(/^https?:\/\/doi\.org\//i, '') : undefined;
      const url =
        w.open_access?.oa_url ||
        w.primary_location?.landing_page_url ||
        w.doi ||
        w.id ||
        'https://openalex.org';
      const venue = w.primary_location?.source?.display_name || 'OpenAlex Indexed Publication';
      const citationCount = w.cited_by_count ?? 0;
      const year = w.publication_year ?? null;

      items.push({
        title: w.title.trim(),
        language: w.language || languageCode || 'en',
        authors: authors.length > 0 ? authors : ['Author metadata unavailable'],
        year,
        venue,
        doi: doiClean,
        url,
        abstract:
          abstract ||
          'Abstract unavailable from OpenAlex metadata record. Refer to source URL for full manuscript.',
        citationCount,
        openAccess: Boolean(w.open_access?.is_oa),
        origin: 'openalex',
        retrievedAt,
        relevanceScore: computeRelevance(
          query,
          w.title,
          abstract,
          citationCount,
          year,
          isAfricanContext,
          africaFirst
        ),
        isAfricanContext,
        institutions,
        license: w.primary_location?.license || undefined,
      });
    }
    return items;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

export async function searchCrossref(
  query: string,
  limit = 6,
  africaFirst = false
): Promise<Omit<ResearchSource, 'id'>[]> {
  const retrievedAt = new Date().toISOString();
  const params = new URLSearchParams({
    query,
    rows: String(limit),
    select: 'DOI,title,author,published,container-title,is-referenced-by-count,abstract,URL,license,language',
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(`https://api.crossref.org/works?${params.toString()}`, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'SILACIA/1.0 (mailto:research@silacia.org)',
      },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      message?: {
        items?: Array<{
          DOI?: string;
          title?: string[];
          language?: string;
          author?: Array<{ given?: string; family?: string; name?: string }>;
          published?: { 'date-parts'?: number[][] };
          'container-title'?: string[];
          'is-referenced-by-count'?: number;
          abstract?: string;
          URL?: string;
          license?: Array<{ URL?: string }>;
        }>;
      };
    };

    const items: Omit<ResearchSource, 'id'>[] = [];
    for (const m of data.message?.items || []) {
      const title = m.title?.[0]?.trim();
      if (!title) continue;
      const authors = (m.author || [])
        .slice(0, 5)
        .map((a) => (a.name ? a.name : [a.given, a.family].filter(Boolean).join(' ')))
        .filter(Boolean);
      const year = m.published?.['date-parts']?.[0]?.[0] ?? null;
      const cleanAbstract = (m.abstract || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1200);
      const isAfricanContext = detectAfricanText(`${title} ${cleanAbstract}`);
      const citationCount = m['is-referenced-by-count'] ?? 0;

      items.push({
        title,
        language: m.language || 'en',
        authors: authors.length > 0 ? authors : ['Author metadata unavailable'],
        year,
        venue: m['container-title']?.[0] || 'Crossref Registered Record',
        doi: m.DOI,
        url: m.URL || (m.DOI ? `https://doi.org/${m.DOI}` : 'https://www.crossref.org'),
        abstract:
          cleanAbstract ||
          'Abstract not deposited in Crossref metadata. Refer to DOI URL for full publication.',
        citationCount,
        openAccess: Boolean(m.license?.length),
        origin: 'crossref',
        retrievedAt,
        relevanceScore: computeRelevance(
          query,
          title,
          cleanAbstract,
          citationCount,
          year,
          isAfricanContext,
          africaFirst
        ),
        isAfricanContext,
        license: m.license?.[0]?.URL,
      });
    }
    return items;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export async function searchArxiv(
  query: string,
  limit = 5,
  africaFirst = false
): Promise<Omit<ResearchSource, 'id'>[]> {
  const retrievedAt = new Date().toISOString();
  const params = new URLSearchParams({
    search_query: `all:${query}`,
    start: '0',
    max_results: String(limit),
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(`https://export.arxiv.org/api/query?${params.toString()}`, {
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
    const items: Omit<ResearchSource, 'id'>[] = [];

    for (const entry of entries) {
      const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
      const summaryMatch = entry.match(/<summary>([\s\S]*?)<\/summary>/);
      const idMatch = entry.match(/<id>([\s\S]*?)<\/id>/);
      const publishedMatch = entry.match(/<published>(\d{4})-/);
      const authorMatches = Array.from(
        entry.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)
      );
      const title = titleMatch
        ? decodeXmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim()
        : '';
      if (!title) continue;
      const abstract = summaryMatch
        ? decodeXmlEntities(summaryMatch[1]).replace(/\s+/g, ' ').trim().slice(0, 1200)
        : '';
      const url = idMatch ? idMatch[1].trim() : 'https://arxiv.org';
      const year = publishedMatch ? Number(publishedMatch[1]) : null;
      const authors = authorMatches.slice(0, 5).map((m) => decodeXmlEntities(m[1].trim()));
      const isAfricanContext = detectAfricanText(`${title} ${abstract}`);

      items.push({
        title,
        language: 'en',
        authors: authors.length > 0 ? authors : ['arXiv Author'],
        year,
        venue: 'arXiv Preprint Repository',
        url,
        abstract,
        openAccess: true,
        origin: 'arxiv',
        retrievedAt,
        relevanceScore: computeRelevance(
          query,
          title,
          abstract,
          0,
          year,
          isAfricanContext,
          africaFirst
        ),
        isAfricanContext,
      });
    }
    return items;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

export async function searchPolicyWebGrounding(
  query: string,
  africaFirst = false,
  onModelCall?: () => void
): Promise<{ sources: Omit<ResearchSource, 'id'>[]; briefingNotes: string }> {
  const retrievedAt = new Date().toISOString();
  try {
    const ai = getGeminiClient();
    const scopeHint = africaFirst
      ? 'Prioritise authoritative African institutional sources (African Union, AfDB, UNECA, World Bank Africa, national statistical offices, peer-reviewed regional studies) alongside global benchmarks.'
      : 'Prioritise authoritative institutional reports, policy publications, World Bank, UN, OECD, and verified peer-reviewed summaries.';
    onModelCall?.();
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Find authoritative institutional policy reports, datasets, and regulatory publications relevant to: "${query}". ${scopeHint} Summarize the verified institutional findings concisely.`,
        config: {
          tools: [{ googleSearch: {} }],
        },
      })
    );

    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const sources: Omit<ResearchSource, 'id'>[] = [];
    const seenUris = new Set<string>();

    for (const chunk of chunks) {
      const web = (chunk as { web?: { uri?: string; title?: string } }).web;
      if (!web?.uri || seenUris.has(web.uri)) continue;
      seenUris.add(web.uri);
      const title = web.title?.trim() || web.uri;
      const isAfricanContext = detectAfricanText(`${title} ${web.uri}`);
      sources.push({
        title,
        language: 'en',
        authors: [],
        year: null,
        venue: 'Web Search Result (Grounding)',
        url: web.uri,
        abstract:
          'Retrieved via live Google Search Grounding during autonomous discovery. Inspect the source URL for publication metadata.',
        openAccess: undefined,
        origin: 'web_grounding',
        retrievedAt,
        relevanceScore: africaFirst && isAfricanContext ? 86 : 74,
        isAfricanContext,
      });
    }

    return {
      sources: sources.slice(0, 6),
      briefingNotes: response.text || '',
    };
  } catch {
    return { sources: [], briefingNotes: '' };
  }
}

export async function translateMultilingualBatch(
  sources: Omit<ResearchSource, 'id'>[],
  onModelCall?: () => void
): Promise<Omit<ResearchSource, 'id'>[]> {
  const nonEnglish = sources.filter(
    (s) => s.language && s.language !== 'en'
  );
  if (nonEnglish.length === 0) return sources;

  try {
    const ai = getGeminiClient();
    const payload = nonEnglish.slice(0, 10).map((s, idx) => ({
      idx,
      language: s.language,
      title: s.title,
      abstract: s.abstract.slice(0, 500),
    }));

    onModelCall?.();
    const resp = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Translate the following non-English academic paper titles and abstracts accurately into English for cross-language research synthesis. Preserve technical terminology.\n${JSON.stringify(payload)}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                idx: { type: Type.INTEGER },
                translatedTitle: { type: Type.STRING },
                translatedAbstract: { type: Type.STRING },
              },
              required: ['idx', 'translatedTitle', 'translatedAbstract'],
            },
          },
        },
      })
    );

    const translations = JSON.parse(resp.text || '[]') as Array<{
      idx: number;
      translatedTitle: string;
      translatedAbstract: string;
    }>;

    const map = new Map<number, { title: string; abstract: string }>();
    for (const t of translations) {
      map.set(t.idx, {
        title: t.translatedTitle,
        abstract: t.translatedAbstract,
      });
    }

    let nonEnIndex = 0;
    return sources.map((s) => {
      if (s.language && s.language !== 'en') {
        const tr = map.get(nonEnIndex);
        nonEnIndex += 1;
        if (tr) {
          return {
            ...s,
            originalTitle: s.title,
            title: tr.title,
            abstract: tr.abstract || s.abstract,
            relevanceScore: Math.min(98, s.relevanceScore + 8),
          };
        }
      }
      return s;
    });
  } catch {
    return sources;
  }
}

export async function generateMultilingualQueries(
  query: string,
  languages: Array<'fr' | 'pt' | 'ar'>,
  onModelCall?: () => void
): Promise<Record<string, string>> {
  if (languages.length === 0) return {};
  try {
    const ai = getGeminiClient();
    onModelCall?.();
    const resp = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Translate this research search query into concise academic search keywords (3-6 words each, no boolean operators) for OpenAlex search in the requested languages (${languages.join(', ')}): "${query}"`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              fr: { type: Type.STRING },
              pt: { type: Type.STRING },
              ar: { type: Type.STRING },
            },
          },
        },
      })
    );
    return JSON.parse(resp.text || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

export function deduplicateAndRankSources(
  rawSources: Omit<ResearchSource, 'id'>[],
  maxTotal = 18
): ResearchSource[] {
  const seenDois = new Set<string>();
  const seenTitles = new Set<string>();
  const deduped: Omit<ResearchSource, 'id'>[] = [];

  const sorted = [...rawSources].sort((a, b) => b.relevanceScore - a.relevanceScore);

  for (const s of sorted) {
    const normTitle = (s.originalTitle || s.title)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 75);
    const normDoi = s.doi?.toLowerCase().trim();
    if (normDoi && seenDois.has(normDoi)) continue;
    if (normTitle && seenTitles.has(normTitle)) continue;
    if (normDoi) seenDois.add(normDoi);
    if (normTitle) seenTitles.add(normTitle);
    deduped.push(s);
    if (deduped.length >= maxTotal) break;
  }

  return deduped.map((s, idx) => ({
    ...s,
    id: `S${idx + 1}`,
  }));
}

export async function federatedDiscover(options: {
  queries: string[];
  africaFirst?: boolean;
  includeOpenAlex?: boolean;
  includeCrossref?: boolean;
  includeArxiv?: boolean;
  includeWebGrounding?: boolean;
  multilingual?: boolean;
  languages?: Array<'en' | 'fr' | 'pt' | 'ar'>;
  maxResults?: number;
  onModelCall?: () => void;
}): Promise<{
  sources: ResearchSource[];
  briefingNotes: string;
  translatedQueries?: Record<string, string>;
  modelCalls: number;
  webGroundingUsed: boolean;
  multilingualUsed: boolean;
}> {
  const {
    queries,
    africaFirst = false,
    includeOpenAlex = true,
    includeCrossref = true,
    includeArxiv = true,
    includeWebGrounding = true,
    multilingual = false,
    languages = ['en', 'fr', 'pt', 'ar'],
    maxResults = 18,
    onModelCall,
  } = options;

  let modelCalls = 0;
  let webGroundingUsed = false;
  let multilingualUsed = false;
  const recordCall = (kind?: 'web' | 'ml') => {
    modelCalls += 1;
    if (kind === 'web') webGroundingUsed = true;
    if (kind === 'ml') multilingualUsed = true;
    onModelCall?.();
  };

  const primaryQuery = queries[0] || '';
  const secondaryQuery = queries[1] || primaryQuery;

  const nonEnLangs = multilingual
    ? (languages.filter((l) => l !== 'en') as Array<'fr' | 'pt' | 'ar'>)
    : [];

  const translatedQueries =
    nonEnLangs.length > 0
      ? await generateMultilingualQueries(primaryQuery, nonEnLangs, () =>
          recordCall('ml')
        )
      : {};

  const tasks: Promise<Omit<ResearchSource, 'id'>[]>[] = [];
  if (includeOpenAlex) {
    tasks.push(searchOpenAlex(primaryQuery, 8, africaFirst, 'en'));
    if (secondaryQuery !== primaryQuery) {
      tasks.push(searchOpenAlex(secondaryQuery, 5, africaFirst, 'en'));
    }
    for (const lang of nonEnLangs) {
      const lq = translatedQueries[lang];
      if (lq) {
        tasks.push(searchOpenAlex(lq, 4, africaFirst, lang));
      }
    }
  }
  if (includeCrossref) {
    tasks.push(searchCrossref(primaryQuery, 6, africaFirst));
  }
  if (includeArxiv) {
    tasks.push(searchArxiv(primaryQuery, 5, africaFirst));
  }

  const webPromise = includeWebGrounding
    ? searchPolicyWebGrounding(primaryQuery, africaFirst, () => recordCall('web'))
    : Promise.resolve({ sources: [], briefingNotes: '' });

  const [academicBatches, webResult] = await Promise.all([
    Promise.all(tasks),
    webPromise,
  ]);

  let combined = [...academicBatches.flat(), ...webResult.sources];
  if (nonEnLangs.length > 0) {
    combined = await translateMultilingualBatch(combined, () => recordCall('ml'));
  }

  const ranked = deduplicateAndRankSources(combined, maxResults);
  return {
    sources: ranked,
    briefingNotes: webResult.briefingNotes,
    translatedQueries,
    modelCalls,
    webGroundingUsed,
    multilingualUsed,
  };
}
