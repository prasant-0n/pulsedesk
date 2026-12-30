'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ArrowRight, ExternalLink, Play, ShieldCheck, Sparkles, Webhook } from 'lucide-react';
import { API_BASE, ApiError, loginWithPassword, startDemoSession } from '@/lib/api';

export default function HomePage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tenantSlug, setTenantSlug] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleDemo = async () => {
    setError(null);
    setLoading(true);
    try {
      const session = await startDemoSession();
      router.push(`/t/${session.tenant.slug}/overview`);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.detail
          : `Unable to reach PulseDesk API at ${API_BASE}. Ensure the API server is running (npm run dev).`,
      );
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const session = await loginWithPassword({
        email,
        password,
        tenantSlug: tenantSlug.trim() || undefined,
      });
      router.push(`/t/${session.tenant.slug}/overview`);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.detail}` : 'Login failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col justify-center gap-12 px-6 py-12 lg:flex-row lg:items-center">
      <section className="flex-1 space-y-6">
        <div className="inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-900/70 px-3 py-1 text-xs font-medium text-emerald-300">
          <span>PulseDesk AI</span>
          <span className="text-slate-500">•</span>
          <span>PostgreSQL RLS + MongoDB RAG + BullMQ + Socket.io</span>
        </div>

        <h1 className="text-4xl font-semibold tracking-tight text-slate-50 sm:text-5xl">
          Multi-Tenant AI Support, RAG Triage &amp; Telemetry Console
        </h1>

        <p className="max-w-xl text-base leading-relaxed text-slate-300">
          Ingest HMAC-signed Stripe &amp; telemetry webhooks in under 15ms, scrub Luhn card PII
          before embedding, stream citation-grounded Zod triage drafts over SSE, and monitor SLAs
          live across pods.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={handleDemo}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            Launch Live Demo Sandbox (fintech-ops-demo)
            <ArrowRight className="h-4 w-4" />
          </button>

          <a
            href={`${API_BASE}/api/v1/docs`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-medium text-slate-200 hover:border-slate-600 hover:text-white"
          >
            OpenAPI 3.1 Swagger
            <ExternalLink className="h-4 w-4" />
          </a>
        </div>

        <div className="grid gap-3 pt-2 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <Webhook className="h-4 w-4 text-sky-400" />
            <div className="mt-2 text-xs font-medium text-slate-200">HMAC + Dual Idempotency</div>
            <div className="mt-1 text-xs text-slate-400">256kb pre-parse cap &amp; DLQ replay</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <Sparkles className="h-4 w-4 text-emerald-400" />
            <div className="mt-2 text-xs font-medium text-slate-200">
              Pure-TS RRF &amp; Guardrails
            </div>
            <div className="mt-1 text-xs text-slate-400">Luhn PII redaction + Zod control</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <ShieldCheck className="h-4 w-4 text-amber-400" />
            <div className="mt-2 text-xs font-medium text-slate-200">PostgreSQL RLS + RS256</div>
            <div className="mt-1 text-xs text-slate-400">Refresh reuse family revocation</div>
          </div>
        </div>
      </section>

      <section className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0d1320] p-6 shadow-2xl">
        <h2 className="text-lg font-semibold text-slate-100">Operator Sign-In</h2>
        <p className="mt-1 text-xs text-slate-400">
          Authenticate with Argon2id credentials or use the 1-click Demo Sandbox on the left.
        </p>

        {error && (
          <div className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        <form onSubmit={handleLogin} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ops@company.com"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300">
              Tenant Slug <span className="text-slate-500">(optional)</span>
            </label>
            <input
              type="text"
              value={tenantSlug}
              onChange={(e) => setTenantSlug(e.target.value)}
              placeholder="fintech-ops-demo"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
          >
            Sign In
          </button>
        </form>
      </section>
    </main>
  );
}
