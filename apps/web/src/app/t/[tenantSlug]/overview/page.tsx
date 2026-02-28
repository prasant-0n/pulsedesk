'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Zap } from 'lucide-react';
import { ConsoleShell } from '@/components/ConsoleShell';
import { ApiError, apiFetch } from '@/lib/api';

interface OverviewResponse {
  window: string;
  kpis: {
    totalEvents: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
    errorRate: number;
  };
  slaRisk: {
    openTickets: number;
    breachedTickets: number;
  };
  aiDeflection: {
    totalRuns: number;
    autoSendEligible: number;
    escalated: number;
  };
  series: Array<{ timestamp: string; service: string; latencyMs: number; level: string }>;
}

export default function OverviewPage() {
  const params = useParams<{ tenantSlug: string }>();
  const tenantSlug = params.tenantSlug ?? 'fintech-ops-demo';

  const [windowRange, setWindowRange] = useState<'1h' | '24h' | '7d'>('24h');
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [liveFeed, setLiveFeed] = useState<Array<{ id: string; event: string; at: string }>>([]);
  const [simStatus, setSimStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const res = await apiFetch<OverviewResponse>(
        `/api/v1/telemetry/overview?window=${windowRange}`,
      );
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Failed to load telemetry overview');
    }
  }, [windowRange]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleSocketEvent = useCallback(
    (event: string) => {
      setLiveFeed((prev) => [
        { id: `${Date.now()}-${Math.random()}`, event, at: new Date().toLocaleTimeString() },
        ...prev.slice(0, 9),
      ]);
      void loadOverview();
    },
    [loadOverview],
  );

  const simulateWebhookBurst = async () => {
    setSimStatus('Dispatching signed Stripe dispute webhook...');
    try {
      const res = await apiFetch<{ traceId: string; eventId: string }>(
        '/api/v1/demo/simulate-webhook',
        { method: 'POST' },
      );
      setSimStatus(`Accepted (202): traceId=${res.traceId}. Watch live tickets update.`);
      void loadOverview();
    } catch (err) {
      setSimStatus(err instanceof ApiError ? err.detail : 'Simulation failed');
    }
  };

  return (
    <ConsoleShell onSocketEvent={handleSocketEvent} onReconnectSync={loadOverview}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-slate-50">Telemetry &amp; SLA Overview</h1>
            <p className="text-xs text-slate-400">
              Live operational KPIs and Socket.io incident stream for {tenantSlug}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(['1h', '24h', '7d'] as const).map((w) => (
              <button
                key={w}
                onClick={() => setWindowRange(w)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                  windowRange === w
                    ? 'bg-sky-500 text-slate-950'
                    : 'border border-slate-800 bg-slate-900 text-slate-300 hover:text-white'
                }`}
              >
                {w}
              </button>
            ))}

            <button
              onClick={simulateWebhookBurst}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Zap className="h-3.5 w-3.5" />
              Simulate Payment Webhook Burst
            </button>

            <button
              onClick={() => void loadOverview()}
              className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-300 hover:text-white"
              title="Refresh"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {simStatus && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
            {simStatus}{' '}
            <Link href={`/t/${tenantSlug}/tickets`} className="font-semibold underline">
              Open Tickets &amp; AI Copilot →
            </Link>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-[#0d1320] p-4">
            <div className="text-xs text-slate-400">Open Tickets</div>
            <div className="mt-1 text-2xl font-semibold text-slate-50">
              {data?.slaRisk.openTickets ?? '—'}
            </div>
            <div className="mt-1 text-xs text-amber-300">
              {data?.slaRisk.breachedTickets ?? 0} SLA breached
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0d1320] p-4">
            <div className="text-xs text-slate-400">API P50 / P95 Latency</div>
            <div className="mt-1 text-2xl font-semibold text-slate-50">
              {data ? `${data.kpis.p50LatencyMs} / ${data.kpis.p95LatencyMs} ms` : '—'}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              {data?.kpis.totalEvents ?? 0} events in {windowRange}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0d1320] p-4">
            <div className="text-xs text-slate-400">Error Rate</div>
            <div className="mt-1 text-2xl font-semibold text-slate-50">
              {data ? `${(data.kpis.errorRate * 100).toFixed(2)}%` : '—'}
            </div>
            <div className="mt-1 text-xs text-emerald-300">SLO Target: &lt; 0.5%</div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0d1320] p-4">
            <div className="text-xs text-slate-400">AI Triage Runs</div>
            <div className="mt-1 text-2xl font-semibold text-slate-50">
              {data?.aiDeflection.totalRuns ?? '—'}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              {data?.aiDeflection.escalated ?? 0} escalated •{' '}
              {data?.aiDeflection.autoSendEligible ?? 0} auto-send
            </div>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-[#0d1320] p-4">
            <h2 className="text-sm font-semibold text-slate-100">Live Socket.io Event Stream</h2>
            <div className="mt-3 space-y-2">
              {liveFeed.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Listening on tenant rooms. Trigger &ldquo;Simulate Payment Webhook Burst&rdquo; or
                  run AI triage to observe live events.
                </p>
              ) : (
                liveFeed.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2 font-mono text-xs"
                  >
                    <span className="text-emerald-300">{item.event}</span>
                    <span className="text-slate-500">{item.at}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0d1320] p-4">
            <h2 className="text-sm font-semibold text-slate-100">Recent Telemetry Events</h2>
            <div className="mt-3 space-y-2">
              {!data?.series.length ? (
                <p className="text-xs text-slate-500">
                  No telemetry events ingested in the {windowRange} window yet.
                </p>
              ) : (
                data.series.slice(-8).map((row, idx) => (
                  <div
                    key={`${row.timestamp}-${idx}`}
                    className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2 font-mono text-xs"
                  >
                    <span className="text-slate-200">{row.service}</span>
                    <span className="text-slate-400">
                      {row.level} • {row.latencyMs}ms
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </ConsoleShell>
  );
}
