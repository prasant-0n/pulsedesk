'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConsoleShell } from '@/components/ConsoleShell';
import { ApiError, apiFetch } from '@/lib/api';

interface KbDoc {
  docId: string;
  title: string;
  category: string;
  visibility: string;
  version: number;
  chunkCount: number;
}

interface SearchHit {
  chunkId: string;
  docId: string;
  title: string;
  sectionPath: string;
  vectorScore: number;
  bm25Score: number;
  rrfScore: number;
  content: string;
}

export default function KnowledgePage() {
  const [docs, setDocs] = useState<KbDoc[]>([]);
  const [query, setQuery] = useState('ERR_WEBHOOK_401 signature duplicate dispute SLA credit');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadDocs = useCallback(async () => {
    try {
      const res = await apiFetch<{ items: KbDoc[] }>('/api/v1/kb/documents');
      setDocs(res.items);
    } catch {
      // ignore initial auth race
    }
  }, []);

  useEffect(() => {
    void loadDocs();
  }, [loadDocs]);

  const runSearch = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ chunks: SearchHit[] }>('/api/v1/kb/search-debug', {
        method: 'POST',
        body: JSON.stringify({ query, limit: 6 }),
      });
      setHits(res.chunks);
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.detail : 'Search failed');
    }
  };

  const uploadDoc = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ documentId: string; status: string }>('/api/v1/kb/documents', {
        method: 'POST',
        body: JSON.stringify({ title, category: 'billing', visibility: 'internal', content }),
      });
      setStatusMsg(`Queued ${res.documentId} (${res.status})`);
      setTitle('');
      setContent('');
      setTimeout(() => void loadDocs(), 800);
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? `${err.code}: ${err.detail}` : 'Upload failed');
    }
  };

  return (
    <ConsoleShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-slate-50">
            Knowledge Base &amp; Hybrid RAG Inspector
          </h1>
          <p className="text-xs text-slate-400">
            Atomic staging-to-published chunking + Reciprocal Rank Fusion (Vector + BM25)
          </p>
        </div>

        {statusMsg && (
          <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs text-sky-200">
            {statusMsg}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={runSearch}
            className="space-y-3 rounded-xl border border-slate-800 bg-[#0d1320] p-5"
          >
            <h2 className="text-sm font-semibold text-slate-100">Hybrid RRF Search Inspector</h2>
            <div className="flex gap-2">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              />
              <button
                type="submit"
                className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
              >
                Inspect RRF
              </button>
            </div>
            <div className="space-y-2">
              {hits.map((h) => (
                <div
                  key={h.chunkId}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs"
                >
                  <div className="flex flex-wrap justify-between gap-2 font-mono text-[11px] text-emerald-300">
                    <span>
                      {h.docId} • {h.sectionPath}
                    </span>
                    <span>
                      vec={h.vectorScore} bm25={h.bm25Score} rrf={h.rrfScore}
                    </span>
                  </div>
                  <p className="mt-1.5 text-slate-300">{h.content}</p>
                </div>
              ))}
            </div>
          </form>

          <div className="space-y-4">
            <div className="rounded-xl border border-slate-800 bg-[#0d1320] p-5">
              <h2 className="text-sm font-semibold text-slate-100">Published KB Documents</h2>
              <div className="mt-3 space-y-2">
                {docs.map((d) => (
                  <div
                    key={d.docId}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-medium text-slate-100">{d.title}</div>
                      <div className="font-mono text-[11px] text-slate-400">
                        {d.docId} • {d.category} • {d.visibility}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-emerald-300">
                      v{d.version} ({d.chunkCount} chunks)
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <form
              onSubmit={uploadDoc}
              className="space-y-3 rounded-xl border border-slate-800 bg-[#0d1320] p-5"
            >
              <h2 className="text-sm font-semibold text-slate-100">
                Index Markdown Runbook (kb:write)
              </h2>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="Runbook Title"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              />
              <textarea
                rows={4}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                required
                placeholder="# Policy Heading&#10;Markdown runbook content..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              />
              <button
                type="submit"
                className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Enqueue Indexing
              </button>
            </form>
          </div>
        </div>
      </div>
    </ConsoleShell>
  );
}
