'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConsoleShell } from '@/components/ConsoleShell';
import { ApiError, apiFetch } from '@/lib/api';

interface EndpointItem {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  signingSecretMasked: string;
}

interface DeliveryItem {
  _id: string;
  eventType: string;
  status: string;
  attemptCount: number;
  lastError?: string;
}

export default function IntegrationsPage() {
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryItem[]>([]);
  const [url, setUrl] = useState('https://hooks.example.com/pulsedesk');
  const [msg, setMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [epRes, delRes] = await Promise.all([
        apiFetch<{ items: EndpointItem[] }>('/api/v1/webhooks'),
        apiFetch<{ items: DeliveryItem[] }>('/api/v1/webhooks/deliveries'),
      ]);
      setEndpoints(epRes.items);
      setDeliveries(delRes.items);
    } catch {
      // ignore initial auth race
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const registerWebhook = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      const res = await apiFetch<{ signingSecretOnce: string }>('/api/v1/webhooks', {
        method: 'POST',
        body: JSON.stringify({ url, events: ['ticket:created', 'ticket:triaged'] }),
      });
      setMsg(`Registered endpoint. One-time secret: ${res.signingSecretOnce}`);
      void loadData();
    } catch (err) {
      setMsg(err instanceof ApiError ? `${err.code}: ${err.detail}` : 'Failed');
    }
  };

  const replay = async (id: string) => {
    try {
      const res = await apiFetch<{ jobId: string }>(`/api/v1/webhooks/deliveries/${id}/replay`, {
        method: 'POST',
      });
      setMsg(`Replayed delivery ${id} (jobId=${res.jobId})`);
      void loadData();
    } catch (err) {
      setMsg(err instanceof ApiError ? `${err.code}: ${err.detail}` : 'Replay failed');
    }
  };

  return (
    <ConsoleShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-slate-50">
            Webhook Integrations &amp; DLQ Replay
          </h1>
          <p className="text-xs text-slate-400">
            Outbound HTTPS targets guarded by DNS/CIDR SSRF validation and dual-secret rotation
          </p>
        </div>

        {msg && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 font-mono text-xs text-amber-200">
            {msg}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={registerWebhook}
            className="space-y-3 rounded-xl border border-slate-800 bg-[#0d1320] p-5"
          >
            <h2 className="text-sm font-semibold text-slate-100">
              Register Outbound Webhook (webhooks:write)
            </h2>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
            />
            <button
              type="submit"
              className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              Register Endpoint
            </button>
            <div className="space-y-2 pt-2">
              {endpoints.map((ep) => (
                <div
                  key={ep.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs"
                >
                  <div className="font-mono text-slate-100">{ep.url}</div>
                  <div className="mt-1 font-mono text-[11px] text-slate-400">
                    {ep.events.join(', ')} • {ep.signingSecretMasked}
                  </div>
                </div>
              ))}
            </div>
          </form>

          <div className="rounded-xl border border-slate-800 bg-[#0d1320] p-5">
            <h2 className="text-sm font-semibold text-slate-100">
              Recent Outbound Deliveries &amp; DLQ
            </h2>
            <div className="mt-3 space-y-2">
              {deliveries.length === 0 ? (
                <p className="text-xs text-slate-500">No outbound deliveries recorded yet.</p>
              ) : (
                deliveries.map((d) => (
                  <div
                    key={d._id}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs"
                  >
                    <div>
                      <div className="font-mono text-slate-200">
                        {d.eventType} • {d.status}
                      </div>
                      {d.lastError && (
                        <div className="text-[11px] text-rose-300">{d.lastError}</div>
                      )}
                    </div>
                    {(d.status === 'DEAD_LETTERED' || d.status === 'FAILED_RETRYING') && (
                      <button
                        onClick={() => void replay(d._id)}
                        className="rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950"
                      >
                        Replay
                      </button>
                    )}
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
