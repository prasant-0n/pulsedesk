'use client';

import { useCallback, useEffect, useState } from 'react';
import { ConsoleShell } from '@/components/ConsoleShell';
import { API_BASE, apiFetch } from '@/lib/api';

interface QueueStat {
  name: string;
  counts: Record<string, number>;
}

export default function OpsPage() {
  const [queues, setQueues] = useState<QueueStat[]>([]);
  const [readyStatus, setReadyStatus] = useState<Record<string, unknown> | null>(null);

  const load = useCallback(async () => {
    try {
      const [qRes, rRes] = await Promise.all([
        apiFetch<{ queues: QueueStat[] }>('/api/v1/ops/queues'),
        fetch(`${API_BASE}/api/v1/health/ready`).then((r) => r.json()),
      ]);
      setQueues(qRes.queues);
      setReadyStatus(rRes);
    } catch {
      // ignore initial auth race
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <ConsoleShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-slate-50">
              Queue &amp; Dependency Internals
            </h1>
            <p className="text-xs text-slate-400">
              Live BullMQ queue depths, health probes, and Prometheus metrics
            </p>
          </div>
          <a
            href={`${API_BASE}/metrics`}
            target="_blank"
            rel="noreferrer"
            className="rounded-lg border border-slate-700 px-3 py-2 font-mono text-xs text-slate-200 hover:border-slate-500"
          >
            Open /metrics
          </a>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0d1320] p-5">
          <h2 className="text-sm font-semibold text-slate-100">
            Readiness Probe (/api/v1/health/ready)
          </h2>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-emerald-300">
            {JSON.stringify(readyStatus, null, 2)}
          </pre>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {queues.map((q) => (
            <div key={q.name} className="rounded-xl border border-slate-800 bg-[#0d1320] p-4">
              <div className="font-mono text-xs font-semibold text-sky-300">{q.name}</div>
              <div className="mt-2 grid grid-cols-2 gap-1 font-mono text-[11px] text-slate-300">
                <span>waiting: {q.counts.waiting ?? 0}</span>
                <span>active: {q.counts.active ?? 0}</span>
                <span>delayed: {q.counts.delayed ?? 0}</span>
                <span>failed: {q.counts.failed ?? 0}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </ConsoleShell>
  );
}
