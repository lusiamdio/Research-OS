import type {
  CitationFormat,
  EpistemicClassification,
  ResearchDossier,
  ResearchSource,
} from '../types/research';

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
  citationFormat: CitationFormat
): string {
  const lines: string[] = [];
  lines.push(`# ${dossier.question}`);
  lines.push('');
  lines.push(
    `Methodology: ${dossier.methodology.replace(/_/g, ' ')} | Scope: ${dossier.africaFirst ? 'Africa-First & Global Comparative' : 'Global'} | Generated: ${dossier.completedAt || dossier.createdAt}`
  );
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
