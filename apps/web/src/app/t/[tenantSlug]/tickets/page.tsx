'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Play, Sparkles, Zap } from 'lucide-react';
import { ConsoleShell } from '@/components/ConsoleShell';
import { ApiError, apiFetch, getSession, streamAiTriage } from '@/lib/api';

interface TicketItem {
  id: string;
  source: string;
  title: string;
  bodySanitized: string;
  severity: string;
  category: string;
  status: string;
  aiConfidence: number | null;
  version: number;
  slaDueAt: string | null;
  slaBreached: boolean;
  updatedAt: string;
}

export default function TicketsPage() {
  const params = useParams<{ tenantSlug: string }>();
  const tenantSlug = params.tenantSlug ?? 'fintech-ops-demo';

  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftReply, setDraftReply] = useState('');
  const [stage, setStage] = useState<string | null>(null);
  const [citations, setCitations] = useState<
    Array<{ chunkId: string; docId: string; title: string; rrfScore: number }>
  >([]);
  const [escalationInfo, setEscalationInfo] = useState<string | null>(null);
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lastSeenRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadTickets = useCallback(async (updatedAfter?: string) => {
    try {
      const qs = updatedAfter ? `?updatedAfter=${encodeURIComponent(updatedAfter)}` : '';
      const res = await apiFetch<{ items: TicketItem[] }>(`/api/v1/tickets${qs}`);
      if (updatedAfter) {
        setTickets((prev) => {
          const map = new Map(prev.map((t) => [t.id, t]));
          for (const item of res.items) map.set(item.id, item);
          return Array.from(map.values()).sort(
            (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
          );
        });
      } else {
        setTickets(res.items);
        setSelectedId((cur) => cur ?? res.items[0]?.id ?? null);
      }
      if (res.items[0]) {
        lastSeenRef.current = res.items[0].updatedAt;
      }
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Failed to load tickets');
    }
  }, []);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  const handleSocketEvent = useCallback(
    (event: string) => {
      if (event.startsWith('ticket:')) {
        void loadTickets();
      }
    },
    [loadTickets],
  );

  const handleReconnectSync = useCallback(() => {
    if (lastSeenRef.current) {
      void loadTickets(lastSeenRef.current);
    } else {
      void loadTickets();
    }
  }, [loadTickets]);

  const selected = tickets.find((t) => t.id === selectedId) ?? null;

  const runCopilot = async () => {
    const session = getSession();
    if (!selected || !session) return;

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    setStreaming(true);
    setDraftReply('');
    setCitations([]);
    setEscalationInfo(null);
    setStage('starting');

    try {
      await streamAiTriage(
        session.tenant.id,
        selected.id,
        {
          onStage: (d) => setStage(d.stage),
          onRetrieval: (d) => setCitations(d.chunks),
          onToken: (d) => setDraftReply((prev) => prev + d.delta),
          onResult: (d) => {
            setStage(`completed (${d.status}, confidence=${d.effectiveConfidence})`);
            void loadTickets();
          },
          onEscalated: (d) => {
            setEscalationInfo(
              `Escalated to ${d.assignedQueue} (${d.escalationReason}, confidence=${d.effectiveConfidence})`,
            );
            setStage('escalated');
            void loadTickets();
          },
          onError: (msg) => setError(msg),
          onDone: () => setStreaming(false),
        },
        ac.signal,
      );
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'AI stream failed');
      }
    } finally {
      setStreaming(false);
    }
  };

  const resolveTicket = async () => {
    if (!selected) return;
    setConflictBanner(null);
    try {
      await apiFetch(`/api/v1/tickets/${selected.id}`, {
        method: 'PATCH',
        headers: { 'If-Match': String(selected.version) },
        body: JSON.stringify({ status: 'RESOLVED' }),
      });
      await loadTickets();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflictBanner(
          `409 VERSION_CONFLICT: ${err.detail} Your unsaved draft text was preserved—refresh and retry.`,
        );
        await loadTickets();
      } else {
        setError(err instanceof ApiError ? err.detail : 'Update failed');
      }
    }
  };

  const simulateWebhook = async () => {
    try {
      await apiFetch('/api/v1/demo/simulate-webhook', { method: 'POST' });
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Simulation failed');
    }
  };

  return (
    <ConsoleShell onSocketEvent={handleSocketEvent} onReconnectSync={handleReconnectSync}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-slate-50">
              Live Triage Queue &amp; AI Copilot
            </h1>
            <p className="text-xs text-slate-400">
              Optimistic locking (`If-Match`), PII-scrubbed bodies, and SSE grounded RAG drafts
            </p>
          </div>
          <button
            onClick={simulateWebhook}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            <Zap className="h-3.5 w-3.5" />
            Simulate Payment Webhook Burst
          </button>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-12">
          <div className="space-y-2 lg:col-span-5">
            {tickets.map((t) => (
              <button
                key={t.id}
                onClick={() => setSelectedId(t.id)}
                className={`w-full rounded-xl border p-3.5 text-left transition ${
                  t.id === selectedId
                    ? 'border-sky-500 bg-sky-500/10'
                    : 'border-slate-800 bg-[#0d1320] hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] uppercase text-slate-400">
                    {t.source} • {t.severity} • v{t.version}
                  </span>
                  <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-200">
                    {t.status}
                  </span>
                </div>
                <div className="mt-1.5 text-sm font-medium text-slate-100">{t.title}</div>
                <div className="mt-1 line-clamp-2 text-xs text-slate-400">{t.bodySanitized}</div>
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0d1320] p-5 lg:col-span-7">
            {!selected ? (
              <p className="text-xs text-slate-500">Select a ticket to inspect or run AI Triage.</p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
                  <div>
                    <div className="flex items-center gap-2 font-mono text-xs text-slate-400">
                      <span>{selected.status}</span>
                      <span>•</span>
                      <span>v{selected.version}</span>
                      <span>•</span>
                      <Link
                        href={`/t/${tenantSlug}/tickets/${selected.id}`}
                        className="text-sky-400 hover:underline"
                      >
                        Permalink
                      </Link>
                    </div>
                    <h2 className="mt-1 text-lg font-semibold text-slate-50">{selected.title}</h2>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={runCopilot}
                      disabled={streaming}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {streaming ? 'Streaming...' : 'Run AI Triage Copilot'}
                    </button>
                    <button
                      onClick={resolveTicket}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-500"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      Resolve (If-Match v{selected.version})
                    </button>
                  </div>
                </div>

                {conflictBanner && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                    {conflictBanner}
                  </div>
                )}

                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs leading-relaxed text-slate-300">
                  <div className="mb-1 font-mono text-[11px] uppercase text-slate-500">
                    Sanitized Body (PII Redacted)
                  </div>
                  {selected.bodySanitized}
                </div>

                {(stage || escalationInfo || citations.length > 0 || draftReply) && (
                  <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/50 p-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-sky-300">
                        <Play className="h-3 w-3" />
                        SSE Stage: <span className="font-mono">{stage}</span>
                      </span>
                      {selected.aiConfidence !== null && (
                        <span className="font-mono text-slate-400">
                          confidence: {selected.aiConfidence}
                        </span>
                      )}
                    </div>

                    {escalationInfo && (
                      <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        {escalationInfo}
                      </div>
                    )}

                    {citations.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-medium uppercase text-slate-400">
                          Grounded KB Citations
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {citations.map((c) => (
                            <span
                              key={c.chunkId}
                              className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-emerald-300"
                            >
                              [{c.docId}] {c.title} (RRF {c.rrfScore})
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-[11px] font-medium uppercase text-slate-400">
                        AI Draft Reply (Editable)
                      </label>
                      <textarea
                        rows={5}
                        value={draftReply}
                        onChange={(e) => setDraftReply(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs leading-relaxed text-slate-100 focus:border-sky-500 focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </ConsoleShell>
  );
}
