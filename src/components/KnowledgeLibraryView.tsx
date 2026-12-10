import React, { useState } from 'react';
import {
  FileText,
  FolderOpen,
  Loader2,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  LibraryDocument,
  ResearchDossier,
  WorkspaceView,
} from '../types/research';

interface KnowledgeLibraryViewProps {
  documents: LibraryDocument[];
  dossiers: ResearchDossier[];
  onAddDocument: (doc: LibraryDocument) => void;
  onRemoveDocument: (id: string) => void;
  onOpenDossier: (dossier: ResearchDossier) => void;
  onDeleteDossier: (id: string) => void;
  onNavigate: (view: WorkspaceView) => void;
}

export const KnowledgeLibraryView: React.FC<KnowledgeLibraryViewProps> = ({
  documents,
  dossiers,
  onAddDocument,
  onRemoveDocument,
  onOpenDossier,
  onDeleteDossier,
  onNavigate,
}) => {
  const [collection, setCollection] = useState('Institutional Repository');
  const [searchQuery, setSearchQuery] = useState('');
  const [ingesting, setIngesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIngesting(true);
    setError(null);

    try {
      const isPdf =
        file.type === 'application/pdf' ||
        file.name.toLowerCase().endsWith('.pdf');

      const payload: Record<string, string> = {
        title: file.name,
        fileName: file.name,
        mimeType: file.type || 'text/plain',
        collection,
      };

      if (isPdf) {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        payload.base64Content = btoa(binary);
        payload.mimeType = 'application/pdf';
      } else {
        payload.textContent = await file.text();
      }

      const res = await fetch('/api/library/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Document ingestion failed');
      onAddDocument(data.document);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ingestion failed');
    } finally {
      setIngesting(false);
      e.target.value = '';
    }
  };

  const filteredDocs = documents.filter((d) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      d.title.toLowerCase().includes(q) ||
      d.collection.toLowerCase().includes(q) ||
      d.rawText.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-10">
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Knowledge Library & Saved Projects
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Ingest institutional documents (PDF, TXT, MD, CSV, JSON) for RAG retrieval and manage saved dossiers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <input
            type="text"
            value={collection}
            onChange={(e) => setCollection(e.target.value)}
            placeholder="Collection name"
            className="rounded-lg bg-slate-100/70 dark:bg-slate-900/60 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
          />
          <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer whitespace-nowrap">
            {ingesting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Ingesting
              </>
            ) : (
              <>
                <Upload className="w-3.5 h-3.5" />
                Ingest Document
              </>
            )}
            <input
              type="file"
              accept=".txt,.md,.csv,.json,.xml,.html,.pdf"
              onChange={handleUpload}
              disabled={ingesting}
              className="hidden"
            />
          </label>
        </div>
      </section>

      {error && <div className="text-sm text-red-700 dark:text-red-400">{error}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-10 items-start">
        <section className="xl:col-span-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Saved Research Dossiers ({dossiers.length})
          </h2>

          {dossiers.length === 0 ? (
            <div className="py-8 text-xs text-slate-400 space-y-2">
              <FolderOpen className="w-6 h-6 text-slate-300 dark:text-slate-700" />
              <p>Completed research dossiers will appear here for instant retrieval.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {dossiers.map((dos) => (
                <div key={dos.id} className="flex items-start justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        onOpenDossier(dos);
                        onNavigate('command_centre');
                      }}
                      className="text-sm font-semibold text-left text-slate-900 dark:text-slate-100 hover:text-blue-700 dark:hover:text-blue-400 line-clamp-2"
                    >
                      {dos.question}
                    </button>
                    <div className="text-xs font-mono-tabular text-slate-400">
                      {dos.sources.length} sources · {dos.claims.length} claims ·{' '}
                      {dos.createdAt.slice(0, 10)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteDossier(dos.id)}
                    aria-label="Delete research dossier"
                    className="p-1.5 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="xl:col-span-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
              Indexed RAG Documents ({documents.length})
            </h2>
            <div className="relative w-48">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search repository..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-slate-100/70 dark:bg-slate-900/60 focus:outline-none"
              />
            </div>
          </div>

          {filteredDocs.length === 0 ? (
            <div className="py-8 text-xs text-slate-400 space-y-2">
              <FileText className="w-6 h-6 text-slate-300 dark:text-slate-700" />
              <p>
                Upload policy PDFs, field reports, or institutional notes to index them for autonomous research runs.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredDocs.map((doc) => (
                <div key={doc.id} className="flex items-start justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {doc.title}
                    </div>
                    <div className="text-xs font-mono-tabular text-slate-400">
                      {doc.collection} · {doc.wordCount} words · {doc.chunkCount} RAG chunks
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                      {doc.rawText.slice(0, 180)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveDocument(doc.id)}
                    aria-label="Remove document"
                    className="p-1.5 text-slate-400 hover:text-red-600 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
