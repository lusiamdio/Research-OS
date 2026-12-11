import type {
  CitationFormat,
  EpistemicClassification,
  ResearchDossier,
  ResearchSource,
} from '../types/research';

export interface ScholarAttribution {
  fullName: string;
  organisation: string;
  orcidId?: string;
  orcidVerifiedName?: string;
}

export function formatCitation(
  source: ResearchSource,
  format: CitationFormat
): string {
  const authors =
    source.authors.length > 0 ? source.authors : ['Author unavailable'];
  const year = source.year ?? 'n.d.';
  const doiOrUrl = source.doi
    ? `https://doi.org/${source.doi}`
    : source.url;

  const firstAuthor = authors[0];
  const authorListApa =
    authors.length === 1
      ? firstAuthor
      : authors.length === 2
        ? `${authors[0]} & ${authors[1]}`
        : `${authors[0]} et al.`;

  switch (format) {
    case 'APA':
      return `${authorListApa} (${year}). ${source.title}. ${source.venue}. ${doiOrUrl}`;
    case 'Harvard':
      return `${authorListApa}, ${year}. '${source.title}', ${source.venue}. Available at: ${doiOrUrl} (Accessed: ${source.retrievedAt.slice(0, 10)}).`;
    case 'Chicago':
      return `${authorListApa}. "${source.title}." ${source.venue} (${year}). ${doiOrUrl}.`;
    case 'IEEE':
      return `${authorListApa}, "${source.title}," ${source.venue}, ${year}. [Online]. Available: ${doiOrUrl}`;
  }
}

export function epistemicLabel(c: EpistemicClassification): string {
  switch (c) {
    case 'established_fact':
      return 'Established Fact';
    case 'evidence_backed_conclusion':
      return 'Evidence-Backed Conclusion';
    case 'interpretation':
      return 'Interpretation';
    case 'hypothesis':
      return 'Hypothesis';
    case 'conflicting_evidence':
      return 'Conflicting Evidence';
  }
}

export function exportDossierMarkdown(
  dossier: ResearchDossier,
  citationFormat: CitationFormat,
  attribution?: ScholarAttribution
): string {
  const lines: string[] = [];
  lines.push(`# ${dossier.question}`);
  lines.push('');
  lines.push(
    `Methodology: ${dossier.methodology.replace(/_/g, ' ')} | Scope: ${dossier.africaFirst ? 'Africa-First & Global Comparative' : 'Global'} | Generated: ${dossier.completedAt || dossier.createdAt}`
  );
  if (attribution) {
    lines.push(
      `Investigator: ${attribution.fullName} (${attribution.organisation})${
        attribution.orcidId
          ? ` | ORCID: https://orcid.org/${attribution.orcidId}`
          : ''
      }`
    );
  }
  lines.push('');
  lines.push('## Executive Summary');
  lines.push(dossier.executiveSummary);
  lines.push('');

  if (dossier.plan) {
    lines.push('## Research Objectives & Methodology');
    lines.push(dossier.plan.methodologyRationale);
    lines.push('');
    for (const obj of dossier.plan.objectives) {
      lines.push(`- ${obj}`);
    }
    lines.push('');
  }

  for (const sec of dossier.sections) {
    lines.push(`## ${sec.heading}`);
    lines.push(sec.content);
    if (sec.citedSourceIds.length > 0) {
      lines.push('');
      lines.push(`Cited Sources: ${sec.citedSourceIds.join(', ')}`);
    }
    lines.push('');
  }

  if (dossier.claims.length > 0) {
    lines.push('## Epistemic Claim Verification Ledger');
    for (const claim of dossier.claims) {
      lines.push(
        `- **[${epistemicLabel(claim.classification)} · ${claim.confidence} confidence]** ${claim.statement} (Sources: ${claim.supportingSourceIds.join(', ') || 'None'})`
      );
      lines.push(`  - Audit note: ${claim.verificationNote}`);
    }
    lines.push('');
  }

  if (dossier.contradictionsAndGaps.length > 0) {
    lines.push('## Contradictions, Limitations & Research Gaps');
    for (const g of dossier.contradictionsAndGaps) {
      lines.push(`- **${g.title}** (${g.type.replace(/_/g, ' ')}): ${g.description}`);
    }
    lines.push('');
  }

  if (dossier.policyImplications.length > 0) {
    lines.push('## Policy & Strategic Implications');
    for (const imp of dossier.policyImplications) {
      lines.push(`- ${imp}`);
    }
    lines.push('');
  }

  lines.push(`## Bibliography (${citationFormat})`);
  for (const src of dossier.sources) {
    lines.push(`[${src.id}] ${formatCitation(src, citationFormat)}`);
  }

  lines.push('');
  lines.push('---');
  lines.push(dossier.qualityMetrics.reviewNotice);

  return lines.join('\n');
}

function escapeBibtexValue(value: string): string {
  return value
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_{}])/g, '\\$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildBibtexKey(source: ResearchSource, index: number): string {
  const firstAuthor = source.authors[0] || 'research';
  const lastToken =
    firstAuthor
      .split(',')[0]
      .trim()
      .split(/\s+/)
      .pop() || 'author';
  const cleanAuthor = lastToken.toLowerCase().replace(/[^a-z0-9]/g, '') || 'src';
  const year = source.year ? String(source.year) : 'nd';
  const suffix = source.id.toLowerCase().replace(/[^a-z0-9]/g, '');
  return `${cleanAuthor}${year}_${suffix || index + 1}`;
}

function inferBibtexType(source: ResearchSource): string {
  if (source.origin === 'openalex' || source.origin === 'crossref') {
    const v = source.venue.toLowerCase();
    if (v.includes('proceedings') || v.includes('conference') || v.includes('workshop')) {
      return 'inproceedings';
    }
    return 'article';
  }
  if (source.origin === 'arxiv') {
    return 'misc';
  }
  if (source.origin === 'library_document') {
    return 'techreport';
  }
  return 'misc';
}

export function formatBibtexEntry(
  source: ResearchSource,
  index = 0
): string {
  const entryType = inferBibtexType(source);
  const key = buildBibtexKey(source, index);
  const authors =
    source.authors.length > 0
      ? source.authors.map(escapeBibtexValue).join(' and ')
      : 'Unknown Author';

  const fields: Array<[string, string]> = [
    ['author', authors],
    ['title', `{${escapeBibtexValue(source.title)}}`],
  ];

  if (source.year) {
    fields.push(['year', String(source.year)]);
  }

  if (entryType === 'article') {
    fields.push(['journal', escapeBibtexValue(source.venue || 'Scholarly Journal')]);
  } else if (entryType === 'inproceedings') {
    fields.push(['booktitle', escapeBibtexValue(source.venue || 'Proceedings')]);
  } else if (entryType === 'techreport') {
    fields.push(['institution', escapeBibtexValue(source.venue || 'Institutional Repository')]);
  } else {
    fields.push(['howpublished', escapeBibtexValue(source.venue || source.url)]);
  }

  if (source.doi) {
    fields.push(['doi', escapeBibtexValue(source.doi)]);
  }
  if (source.url) {
    fields.push(['url', source.url.trim()]);
  }
  if (source.abstract) {
    fields.push(['abstract', escapeBibtexValue(source.abstract.slice(0, 1200))]);
  }
  fields.push([
    'note',
    escapeBibtexValue(
      `Source ID: ${source.id}; Origin: ${source.origin}; Retrieved: ${source.retrievedAt.slice(0, 10)}`
    ),
  ]);

  const body = fields
    .map(([k, v]) => `  ${k} = {${v}}`)
    .join(',\n');

  return `@${entryType}{${key},\n${body}\n}`;
}

export function exportDossierBibtex(
  dossier: ResearchDossier,
  attribution?: ScholarAttribution
): string {
  const header = [
    `% SILACIA — BibTeX Citation Bundle`,
    `% Investigation: ${dossier.question.replace(/\s+/g, ' ').trim()}`,
    `% Dossier ID: ${dossier.id}`,
    `% Methodology: ${dossier.methodology}`,
    `% Exported: ${new Date().toISOString()}`,
    ...(attribution
      ? [
          `% Investigator: ${attribution.fullName} (${attribution.organisation})${
            attribution.orcidId
              ? ` | ORCID: https://orcid.org/${attribution.orcidId}`
              : ''
          }`,
        ]
      : []),
    `% Sources: ${dossier.sources.length}`,
    '',
  ].join('\n');

  if (dossier.sources.length === 0) {
    return `${header}% No citations attached to this dossier.\n`;
  }

  const entries = dossier.sources.map((src, idx) =>
    formatBibtexEntry(src, idx)
  );
  return `${header}${entries.join('\n\n')}\n`;
}

export function exportDossierJsonBundle(
  dossier: ResearchDossier,
  citationFormat: CitationFormat,
  attribution?: ScholarAttribution
): string {
  const citations = dossier.sources.map((src, idx) => ({
    id: src.id,
    citeKey: buildBibtexKey(src, idx),
    formattedCitation: formatCitation(src, citationFormat),
    bibtex: formatBibtexEntry(src, idx),
    metadata: {
      title: src.title,
      originalTitle: src.originalTitle ?? null,
      language: src.language ?? 'en',
      authors: src.authors,
      year: src.year,
      venue: src.venue,
      doi: src.doi ?? null,
      url: src.url,
      origin: src.origin,
      citationCount: src.citationCount ?? null,
      openAccess: src.openAccess ?? null,
      isAfricanContext: src.isAfricanContext,
      relevanceScore: src.relevanceScore,
      retrievedAt: src.retrievedAt,
      abstract: src.abstract,
    },
  }));

  const bundle = {
    schemaVersion: '1.0.0',
    platform: 'SILACIA',
    exportedAt: new Date().toISOString(),
    citationFormat,
    scholarAttribution: attribution
      ? {
          fullName: attribution.fullName,
          organisation: attribution.organisation,
          orcidId: attribution.orcidId ?? null,
          orcidVerifiedName: attribution.orcidVerifiedName ?? null,
          orcidUrl: attribution.orcidId
            ? `https://orcid.org/${attribution.orcidId}`
            : null,
        }
      : null,
    dossier: {
      id: dossier.id,
      question: dossier.question,
      methodology: dossier.methodology,
      africaFirst: dossier.africaFirst,
      councilMode: Boolean(dossier.councilMode),
      multilingual: Boolean(dossier.multilingual),
      status: dossier.status,
      createdAt: dossier.createdAt,
      completedAt: dossier.completedAt ?? null,
      plan: dossier.plan ?? null,
      executiveSummary: dossier.executiveSummary,
      sections: dossier.sections,
      policyImplications: dossier.policyImplications,
      councilReports: dossier.councilReports ?? [],
      debatePoints: dossier.debatePoints ?? [],
      candidateGaps: dossier.candidateGaps ?? [],
      claims: dossier.claims,
      contradictionsAndGaps: dossier.contradictionsAndGaps,
      knowledgeGraph: dossier.knowledgeGraph,
      qualityMetrics: dossier.qualityMetrics,
    },
    citations,
    bibtexBundle: exportDossierBibtex(dossier, attribution),
  };

  return JSON.stringify(bundle, null, 2);
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'text/markdown;charset=utf-8'
) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
