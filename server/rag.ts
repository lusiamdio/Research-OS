import type { DocumentChunk, LibraryDocument, ResearchSource } from '../src/types/research.ts';

export function chunkDocumentText(
  text: string,
  chunkSize = 900,
  overlap = 150
): DocumentChunk[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  const chunks: DocumentChunk[] = [];
  let start = 0;
  let index = 0;
  while (start < clean.length) {
    const end = Math.min(clean.length, start + chunkSize);
    const slice = clean.slice(start, end).trim();
    if (slice.length > 0) {
      chunks.push({
        id: `chunk_${index + 1}`,
        index: index + 1,
        text: slice,
      });
      index += 1;
    }
    if (end >= clean.length) break;
    start = end - overlap;
  }
  return chunks;
}

function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2);
}

export function retrieveRelevantLibrarySources(
  query: string,
  documents: LibraryDocument[],
  topK = 4
): Omit<ResearchSource, 'id'>[] {
  if (!documents || documents.length === 0) return [];
  const qWords = new Set(tokenizeWords(query));
  if (qWords.size === 0) return [];

  const scoredDocs: Array<{ doc: LibraryDocument; score: number; bestExcerpt: string }> = [];

  for (const doc of documents) {
    let bestChunkScore = 0;
    let bestExcerpt = doc.rawText.slice(0, 700);
    for (const chunk of doc.chunks) {
      const cWords = tokenizeWords(chunk.text);
      let hits = 0;
      for (const w of cWords) {
        if (qWords.has(w)) hits += 1;
      }
      const normalized = hits / Math.sqrt(Math.max(10, cWords.length));
      if (normalized > bestChunkScore) {
        bestChunkScore = normalized;
        bestExcerpt = chunk.text;
      }
    }
    if (bestChunkScore > 0.08) {
      scoredDocs.push({
        doc,
        score: Math.min(98, Math.round(55 + bestChunkScore * 45)),
        bestExcerpt,
      });
    }
  }

  scoredDocs.sort((a, b) => b.score - a.score);
  return scoredDocs.slice(0, topK).map(({ doc, score, bestExcerpt }) => ({
    title: doc.title,
    authors: [`Institutional Library (${doc.collection})`],
    year: new Date(doc.uploadedAt).getFullYear(),
    venue: `Local Repository · ${doc.fileName}`,
    url: `#library/${doc.id}`,
    abstract: bestExcerpt,
    openAccess: true,
    origin: 'library_document',
    retrievedAt: new Date().toISOString(),
    relevanceScore: score,
    isAfricanContext:
      bestExcerpt.toLowerCase().includes('africa') ||
      doc.title.toLowerCase().includes('africa'),
  }));
}
