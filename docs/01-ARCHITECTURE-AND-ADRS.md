# PulseDesk AI — System Architecture & Architecture Decision Records (ADRs)

**Context:** Grounded in a December 2026 Naukri market scan of **10,320 unique postings** (`1,839` strict Node.js Backend/Fullstack roles; `839` at 2–5 YOE; `179` deep full multi-paragraph JDs: `78` Backend + `101` Fullstack).

---

## 1. Service Topology & Responsibility Matrix

| Deployable Unit   | Runtime & Framework                                                             | Owns                                                                                                                                                                                                                     | Must Never Do                                                                               |
| ----------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| **`apps/web`**    | Next.js App Router, React, TypeScript, Tailwind CSS, `socket.io-client`         | SSR authenticated views (`/overview`, `/tickets`, `/knowledge`, `/integrations`, `/security`, `/ops`), optimistic UI + `409` conflict diff UX, CSRF header enforcement, reconnect cursor sync, Demo Sandbox launcher     | Direct DB queries bypassing API RBAC or trusting unverified client tenant params            |
| **`apps/api`**    | Node.js 22 LTS, **NestJS**, TypeScript, `socket.io`, `@socket.io/redis-adapter` | Auth (RS256 JWT + OIDC PKCE + M2M), NestJS RBAC `Guards` & Zod validation `Pipes`, pre-parse `256kb` raw-body `HMAC-SHA256` ingress (`202` fast path), `RFC 9457` error interceptor, SSE AI streaming, Socket.io gateway | Execute slow embedding/LLM work or outbound webhook/email retries inline on request threads |
| **`apps/worker`** | Node.js 22 LTS, TypeScript, BullMQ workers, `@socket.io/redis-emitter`          | `webhook-ingest` (via `WebhookNormalizerAdapter` & `threadId` matching), `kb-indexing` (atomic versioned swap), `ai-triage`, `notification-dispatch`, `webhook-dispatch` + DLQ, `sla-monitor`, `tenant-erasure`          | Expose public HTTP ingress endpoints                                                        |

```mermaid
flowchart TB
    Web["apps/web (Next.js App Router)"] -->|"HTTPS REST + SSE + WSS"| Edge["ALB / Nginx TLS Termination"]
    Ext["Stripe / Razorpay / CRM Producers"] -->|"POST + HMAC-SHA256 (<=256kb)"| Edge
    Edge --> Api["apps/api (NestJS + TypeScript)"]

    Api -->|"PgBouncer Transaction Pool + RLS"| Pg[("PostgreSQL 16 + Prisma")]
    Api -->|"Rate Limit + L1 Idempotency + Token Quota"| Redis[("Redis 7 + BullMQ + Pub/Sub")]
    Api -->|"Hybrid Vector + BM25 Search"| Mongo[("MongoDB Atlas + Mongoose")]

    Redis -->|"Isolated Queue Pools"| Worker["apps/worker (BullMQ Workers)"]
    Worker -->|"Ticket, Thread & SLA State"| Pg
    Worker -->|"Payloads, KB Chunks, AI & Security Audits"| Mongo
    Worker -->|"Customer Reply / Alerts"| Notify["SES / SMTP / Slack Adapter"]
    Worker -->|"@socket.io/redis-emitter"| Redis
```

---

## 2. Architecture Decision Records (ADRs)

### ADR-001: Polyglot Storage — PostgreSQL (ACID + RLS) + MongoDB (KB Vectors + Event Logs)

- **Market Trigger:** In 179 Dec 2026 full JDs, **MongoDB** appears in **40.2%** (`47.5%` Fullstack, `30.8%` Backend) and **PostgreSQL** in **28.5%** (`33.3%` Backend); enterprise AI roles (_Verdantis_, _Opsmaven_, _Docmachine_) look for SQL + MongoDB + vector search fluency.
- **Decision:** Keep strict ACID state (`tenants`, `users`, `tenant_memberships`, `refresh_tokens`, `tickets`, `webhook_endpoints`) in PostgreSQL behind **PgBouncer / RDS Proxy transaction pooling** (`SELECT set_config('app.current_tenant_id', $1, true)` inside mandatory `$transaction` blocks), while routing schema-flexible payloads (`webhook_events`), versioned `1536`-dim KB chunks (`kb_chunks` with Atlas Vector Search + BM25), `ai_run_audits`, and TTL-bounded `audit_logs` to MongoDB.
- **Trade-off:** Dual backup & local container footprint (`postgres` + `mongo`) in exchange for clean workload isolation and zero schema-migration friction on dynamic webhook/RAG documents.

### ADR-002: NestJS Modular API (`apps/api`) over Ad-Hoc Express Routing

- **Market Trigger:** **Scalable RESTful & Microservices APIs** appears in **55.3%** of full JDs (`47.4%` Backend), alongside explicit **NestJS** (`12.8%` Backend) and structured DI/middleware/validation asks (_Infosys_, _Docmachine_, _Opsmaven_).
- **Decision:** Standardize `apps/api` exclusively on **NestJS + TypeScript** using dedicated feature modules (`AuthModule`, `TicketsModule`, `WebhooksModule`, `KnowledgeModule`, `AiTriageModule`, `TelemetryModule`), declarative `@RequirePermissions(...)` Guards, Zod DTO validation Pipes, and a global `RFC 9457` Problem Details Exception Filter.
- **Trade-off:** Slightly higher module boilerplate than plain Express, delivering uniform dependency injection, deterministic test mocking, and zero drift across RBAC/validation layers.

### ADR-003: Pure TypeScript RAG & Output Control (Zero Python Sidecar)

- **Market Trigger:** **AI / GenAI / LLM / Automation Workflows** is the **#1 domain inside Backend full JDs (30.8%)** alongside explicit Node.js + AI asks (_Suzva Software_ "LLM Output Control", _Hardee Software_ "Node.js + Claude + GDPR PII redaction", _Ramxora.AI_, _Grazitti Interactive_).
- **Decision:** Implement heading-aware chunking, Luhn/regex PII scrubbing, OpenAI/Gemini embedding batching, RRF fusion (`vector + BM25`), Zod structured JSON validation, deterministic escalation rules, and an offline AI Golden Eval harness directly in TypeScript.
- **Trade-off:** Heavy ML fine-tuning stays external via provider APIs, keeping runtime deployment uniform (`node:22-alpine`) and free of cross-runtime serialization latency.

### ADR-004: Asynchronous BullMQ Decoupling, Payment-Dispute Adapter & Outbound Dispatch

- **Market Trigger:** **Fintech / Payments (`24.6%`)**, **B2B SaaS (`23.5%`)**, **E-Commerce (`22.9%`)**, **Third-Party Integrations & Webhooks (`44.7%`)**, and **Async Queues (`24.4%` Backend)**.
- **Decision:** Route inbound Stripe/Razorpay payment-dispute, CRM, and telemetry webhooks through a `WebhookNormalizerAdapter` into `webhook-ingest` (with `threadId` conversation deduplication), separate `ai-triage`, fulfill approved auto-replies via `notification-dispatch`, and isolate exhausted failures in `webhook-dlq`.
- **Trade-off:** Eventual consistency (`< 2s` P95 worker pickup) instead of synchronous completion, keeping webhook ingress `< 15 ms` P99 and insulating core ticketing SLAs from LLM or SMTP outages.

### ADR-005: Dual-Layer Webhook Idempotency & Pre-Parse DoS Defense

- **Decision:** Enforce `256kb` byte limits, IP rate limits, and raw-body `HMAC-SHA256` verification _before_ `JSON.parse`, backed by L1 Redis `SET NX PX` (24h) and L2 MongoDB unique index `{ tenantId, source, idempotencyKey }` with `payloadHash` conflict guard (`409`).
- **Trade-off:** Minimal extra Redis RTT (`< 1 ms`) eliminates duplicate ticket creation across Redis restarts or retries and prevents JSON-bomb CPU exhaustion.

### ADR-006: Server-Derived Real-Time Isolation (`@socket.io/redis-adapter` + Reconnect Delta Sync)

- **Market Trigger:** **Real-Time Collaboration / Streaming / Notifications (`20.1%` full JDs)** & **Cloud-Native (`67.0%`, Kubernetes `23.1%` Backend)**.
- **Decision:** Compute Socket.io rooms (`tenant:{tid}:*`) strictly server-side from verified RS256 JWT claims, broadcast worker updates via `@socket.io/redis-emitter`, pair `socket.on('connect')` with cursor catch-up (`updatedAfter`) to close sleep/disconnect gaps, and ship both AWS ECS Fargate + Kubernetes (`HPA`/probes) deployment specs.
- **Trade-off:** Multi-pod WebSocket deployments require `@socket.io/redis-adapter`, guaranteeing zero missed transitions and clean horizontal scaling.
