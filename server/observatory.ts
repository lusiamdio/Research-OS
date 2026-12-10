import { Type, ThinkingLevel } from '@google/genai';
import type {
  AfricanCountryMeta,
  CountryIndicatorPoint,
  CountryObservatoryProfile,
} from '../src/types/research.ts';
import { getGeminiClient, withRetry } from './gemini.ts';

const WB_INDICATORS: Array<{
  code: string;
  label: string;
  category: CountryIndicatorPoint['category'];
  unit: string;
}> = [
  {
    code: 'NY.GDP.MKTP.KD.ZG',
    label: 'GDP Growth (Annual)',
    category: 'Economy',
    unit: '%',
  },
  {
    code: 'NY.GDP.PCAP.CD',
    label: 'GDP Per Capita',
    category: 'Economy',
    unit: 'USD',
  },
  {
    code: 'FP.CPI.TOTL.ZG',
    label: 'Inflation (Consumer Prices)',
    category: 'Economy',
    unit: '%',
  },
  {
    code: 'SL.UEM.TOTL.ZS',
    label: 'Unemployment Rate',
    category: 'Economy',
    unit: '%',
  },
  {
    code: 'SE.TER.ENRR',
    label: 'Tertiary School Enrollment',
    category: 'Education',
    unit: '% gross',
  },
  {
    code: 'IT.NET.USER.ZS',
    label: 'Internet Penetration',
    category: 'Technology',
    unit: '% pop',
  },
  {
    code: 'BX.KLT.DINV.WD.GD.ZS',
    label: 'FDI Net Inflows',
    category: 'Investment',
    unit: '% GDP',
  },
  {
    code: 'GB.XPD.RSDV.GD.ZS',
    label: 'R&D Expenditure',
    category: 'Development',
    unit: '% GDP',
  },
];

async function fetchWorldBankIndicator(
  iso3: string,
  meta: (typeof WB_INDICATORS)[number]
): Promise<CountryIndicatorPoint> {
  const url = `https://api.worldbank.org/v2/country/${iso3}/indicator/${meta.code}?format=json&per_page=10`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      return { ...meta, latestYear: null, latestValue: null, series: [] };
    }
    const json = (await res.json()) as [
      unknown,
      Array<{ date?: string; value?: number | null }> | undefined,
    ];
    const rows = Array.isArray(json?.[1]) ? json[1] : [];
    const series = rows
      .filter((r) => typeof r.value === 'number' && r.date)
      .map((r) => ({
        year: Number(r.date),
        value: Number((r.value as number).toFixed(2)),
      }))
      .sort((a, b) => a.year - b.year);

    const latest = series.length > 0 ? series[series.length - 1] : null;
    return {
      ...meta,
      latestYear: latest?.year ?? null,
      latestValue: latest?.value ?? null,
      series,
    };
  } catch {
    return { ...meta, latestYear: null, latestValue: null, series: [] };
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchOpenAlexCountryResearch(iso2: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const [worksRes, recentRes, instRes] = await Promise.all([
      fetch(
        `https://api.openalex.org/works?filter=authorships.institutions.country_code:${iso2}&sort=cited_by_count:desc&per-page=6&mailto=research@meridian-os.org`,
        { signal: controller.signal }
      ),
      fetch(
        `https://api.openalex.org/works?filter=authorships.institutions.country_code:${iso2},publication_year:>2020&per-page=1&mailto=research@meridian-os.org`,
        { signal: controller.signal }
      ),
      fetch(
        `https://api.openalex.org/institutions?filter=country_code:${iso2}&sort=works_count:desc&per-page=5&mailto=research@meridian-os.org`,
        { signal: controller.signal }
      ),
    ]);

    const worksJson = worksRes.ok
      ? ((await worksRes.json()) as {
          meta?: { count?: number };
          results?: Array<{
            title?: string;
            publication_year?: number;
            doi?: string;
            id?: string;
            cited_by_count?: number;
            primary_location?: { source?: { display_name?: string } };
          }>;
        })
      : { meta: { count: 0 }, results: [] };

    const recentJson = recentRes.ok
      ? ((await recentRes.json()) as { meta?: { count?: number } })
      : { meta: { count: 0 } };

    const instJson = instRes.ok
      ? ((await instRes.json()) as {
          results?: Array<{ display_name?: string; works_count?: number }>;
        })
      : { results: [] };

    return {
      totalIndexedWorks: worksJson.meta?.count ?? 0,
      recentWorksCount: recentJson.meta?.count ?? 0,
      topInstitutions: (instJson.results || [])
        .filter((i) => i.display_name)
        .map((i) => ({
          name: i.display_name as string,
          worksCount: i.works_count ?? 0,
        })),
      recentPublications: (worksJson.results || [])
        .filter((w) => w.title)
        .map((w) => ({
          title: w.title as string,
          year: w.publication_year ?? null,
          doi: w.doi ? w.doi.replace(/^https?:\/\/doi\.org\//i, '') : undefined,
          url: w.doi || w.id || 'https://openalex.org',
          citations: w.cited_by_count ?? 0,
          venue: w.primary_location?.source?.display_name || 'OpenAlex Record',
        })),
    };
  } catch {
    return {
      totalIndexedWorks: 0,
      recentWorksCount: 0,
      topInstitutions: [],
      recentPublications: [],
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function getCountryObservatoryProfile(
  country: AfricanCountryMeta,
  includeBrief = false
): Promise<CountryObservatoryProfile> {
  const retrievedAt = new Date().toISOString();

  const [indicators, researchMetrics] = await Promise.all([
    Promise.all(
      WB_INDICATORS.map((ind) => fetchWorldBankIndicator(country.iso3, ind))
    ),
    fetchOpenAlexCountryResearch(country.iso2),
  ]);

  let intelligenceBrief: CountryObservatoryProfile['intelligenceBrief'];

  if (includeBrief) {
    try {
      const ai = getGeminiClient();
      const indicatorSummary = indicators
        .map(
          (i) =>
            `${i.category} - ${i.label}: ${i.latestValue !== null ? `${i.latestValue} ${i.unit} (${i.latestYear})` : 'No recent World Bank series'}`
        )
        .join('\n');

      const resp = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Generate an objective, evidence-based Country Intelligence Brief for ${country.name} (${country.region}, Capital: ${country.capital}).
Use the live World Bank & OpenAlex data provided below plus verified institutional context via Google Search if helpful, without fabricating numbers where data is missing.

Live World Bank Indicators:
${indicatorSummary}

Live OpenAlex Research Output:
Total Indexed Works: ${researchMetrics.totalIndexedWorks}
Works Since 2021: ${researchMetrics.recentWorksCount}
Top Institutions: ${researchMetrics.topInstitutions.map((t) => `${t.name} (${t.worksCount})`).join(', ')}

Provide a concise executive summary and 8 category assessments: Economy, Education, Governance, Technology, Development, Investment, Research, Policy Outlook.`,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                summary: { type: Type.STRING },
                categories: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      category: { type: Type.STRING },
                      assessment: { type: Type.STRING },
                    },
                    required: ['category', 'assessment'],
                  },
                },
              },
              required: ['summary', 'categories'],
            },
          },
        })
      );

      intelligenceBrief = JSON.parse(resp.text || '{}');
    } catch {
      // Leave brief undefined if AI fails; raw indicators still return cleanly
    }
  }

  return {
    country,
    retrievedAt,
    indicators,
    researchMetrics,
    intelligenceBrief,
  };
}
