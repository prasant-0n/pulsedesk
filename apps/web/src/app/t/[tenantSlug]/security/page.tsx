'use client';

import { useEffect, useState } from 'react';
import { ConsoleShell } from '@/components/ConsoleShell';
import { ApiError, apiFetch } from '@/lib/api';

interface AuditItem {
  _id: string;
  actorType: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  correlationId: string;
  createdAt: string;
}

export default function SecurityPage() {
  const [logs, setLogs] = useState<AuditItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await apiFetch<{ items: AuditItem[] }>('/api/v1/audit-logs');
        setLogs(res.items);
      } catch (err) {
        setNotice(
          err instanceof ApiError
            ? `${err.code}: ${err.detail} (Demo AGENT sessions intentionally cannot read admin audit logs.)`
            : 'Unable to fetch audit logs.',
        );
      }
    };
    void load();
  }, []);

  return (
    <ConsoleShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-slate-50">Security, RBAC &amp; Audit Logs</h1>
          <p className="text-xs text-slate-400">
            RS256 JWKS rotation, PostgreSQL RLS, and append-only MongoDB audit trail
          </p>
        </div>

        {notice && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            {notice}
          </div>
        )}

        <div className="rounded-xl border border-slate-800 bg-[#0d1320] p-5">
          <h2 className="text-sm font-semibold text-slate-100">Immutable Audit Trail</h2>
          <div className="mt-3 space-y-2">
            {logs.map((l) => (
              <div
                key={l._id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 font-mono text-xs"
              >
                <span className="text-sky-300">{l.action}</span>
                <span className="text-slate-400">
                  {l.actorType}:{l.actorId.slice(0, 12)} → {l.resourceType}:
                  {l.resourceId.slice(0, 12)}
                </span>
                <span className="text-slate-500">{l.correlationId}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </ConsoleShell>
  );
}
