export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-6 px-6 py-16">
      <div className="inline-flex w-fit items-center gap-2 rounded-full border border-slate-700 bg-slate-900/70 px-3 py-1 text-xs font-medium text-emerald-400">
        <span>PulseDesk AI</span>
        <span className="text-slate-500">•</span>
        <span>Workspace Initialized</span>
      </div>

      <h1 className="text-4xl font-semibold tracking-tight text-slate-50 sm:text-5xl">
        Multi-Tenant AI Support, RAG Triage &amp; Telemetry Platform
      </h1>

      <p className="max-w-2xl text-base leading-relaxed text-slate-300">
        Monorepo scaffold active with NestJS API, BullMQ workers, PostgreSQL RLS + Prisma, MongoDB
        Vector/BM25 schemas, Redis Pub/Sub &amp; Socket.io adapter, and Next.js App Router console.
      </p>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="text-xs font-medium text-slate-400">API Gateway</div>
          <div className="mt-1 font-mono text-sm text-slate-100">/api/v1/health/ready</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="text-xs font-medium text-slate-400">Async Workers</div>
          <div className="mt-1 font-mono text-sm text-slate-100">BullMQ + Redis Emitter</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="text-xs font-medium text-slate-400">Polyglot Storage</div>
          <div className="mt-1 font-mono text-sm text-slate-100">Postgres RLS + MongoDB</div>
        </div>
      </div>
    </main>
  );
}
