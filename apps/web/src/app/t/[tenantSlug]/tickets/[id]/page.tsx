'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { ConsoleShell } from '@/components/ConsoleShell';
import { ApiError, apiFetch } from '@/lib/api';

interface TicketDetail {
  id: string;
  title: string;
  bodySanitized: string;
  status: string;
  severity: string;
  category: string;
  source: string;
  version: number;
  aiConfidence: number | null;
  createdAt: string;
  updatedAt: string;
}

export default function TicketDetailPage() {
  const params = useParams<{ tenantSlug: string; id: string }>();
  const tenantSlug = params.tenantSlug ?? 'fintech-ops-demo';
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await apiFetch<{ ticket: TicketDetail }>(`/api/v1/tickets/${params.id}`);
        setTicket(res.ticket);
      } catch (err) {
        setError(err instanceof ApiError ? err.detail : 'Failed to load ticket');
      }
    };
    if (params.id) void load();
  }, [params.id]);

  return (
    <ConsoleShell>
      <div className="space-y-4">
        <Link
          href={`/t/${tenantSlug}/tickets`}
          className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Triage Queue
        </Link>

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {ticket && (
          <div className="space-y-4 rounded-xl border border-slate-800 bg-[#0d1320] p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h1 className="text-xl font-semibold text-slate-50">{ticket.title}</h1>
              <span className="rounded-full bg-slate-800 px-3 py-1 font-mono text-xs text-slate-200">
                {ticket.status} • v{ticket.version}
              </span>
            </div>
            <div className="font-mono text-xs text-slate-400">
              id={ticket.id} • source={ticket.source} • category={ticket.category} • severity=
              {ticket.severity}
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-4 text-sm text-slate-200">
              {ticket.bodySanitized}
            </div>
          </div>
        )}
      </div>
    </ConsoleShell>
  );
}
