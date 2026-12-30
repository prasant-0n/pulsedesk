# PulseDesk AI

**Multi-Tenant Real-Time AI Support, Knowledge Triage & Telemetry Operations Platform**

[![CI/CD Pipeline](https://github.com/prasant-0n/pulsedesk/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/prasant-0n/pulsedesk/actions/workflows/ci-cd.yml)
[![CodeQL](https://github.com/prasant-0n/pulsedesk/actions/workflows/codeql.yml/badge.svg)](https://github.com/prasant-0n/pulsedesk/actions/workflows/codeql.yml)
[![Release](https://github.com/prasant-0n/pulsedesk/actions/workflows/release.yml/badge.svg)](https://github.com/prasant-0n/pulsedesk/actions/workflows/release.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22_LTS-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Next.js](https://img.shields.io/badge/Next.js-App_Router-000000?style=flat-square&logo=next.js&logoColor=white)](https://nextjs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16_+_RLS-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Atlas_Vector_+_BM25-47A248?style=flat-square&logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Redis](https://img.shields.io/badge/Redis-BullMQ_+_PubSub-DC382D?style=flat-square&logo=redis&logoColor=white)](https://redis.io/)
[![Socket.io](https://img.shields.io/badge/Socket.io-Redis_Adapter-010101?style=flat-square&logo=socket.io&logoColor=white)](https://socket.io/)
[![Docker](https://img.shields.io/badge/Docker-Multi_Stage-2496ED?style=flat-square&logo=docker&logoColor=white)](https://www.docker.com/)

> **Status:** Live Full-Stack Production Implementation (Verified Unit, AI Golden Evals, OpenAPI Contract, Socket.io Isolation, PostgreSQL RLS Concurrency & Playwright E2E)  
> **Empirical Grounding:** Designed directly from a **10,320-job December 2026 Naukri market scan** (`1,839` strict Node.js Backend & Fullstack roles; `179` deep multi-paragraph JDs analyzed).

---

## Table of Contents

- **Detailed Engineering Specifications (`docs/`):**
  - [01-ARCHITECTURE-AND-ADRS.md](docs/01-ARCHITECTURE-AND-ADRS.md) — NestJS boundaries & ADRs 001–006 tied to the Dec 2026 scan
  - [02-DATABASE-AND-INDEXING-SPEC.md](docs/02-DATABASE-AND-INDEXING-SPEC.md) — PostgreSQL DDL + PgBouncer RLS, MongoDB ESR/Atlas indexes, TTL & GDPR erasure
  - [03-API-AND-REALTIME-CONTRACT.md](docs/03-API-AND-REALTIME-CONTRACT.md) — OpenAPI 3.1 + RFC 9457 errors, state machines, SSE frames & Socket.io reconnect sync
  - [04-AI-RAG-AND-GUARDRAILS.md](docs/04-AI-RAG-AND-GUARDRAILS.md) — Pure TS chunking, Luhn PII redaction, RRF RAG, Zod output control & AI Golden Evals
  - [05-SECURITY-TESTING-AND-DEPLOYMENT.md](docs/05-SECURITY-TESTING-AND-DEPLOYMENT.md) — OWASP Top 10, CSRF, `.env` matrix, Testcontainers pyramid, K8s/ECS & RPO/RTO
  - [06-RECRUITER-CONVERSION-SPEC.md](docs/06-RECRUITER-CONVERSION-SPEC.md) — Zero-auth Demo Sandbox, Naukri 1,000-char project copy & recruiter outreach hook

1. [Why PulseDesk AI Exists (Empirical December 2026 Market Research)](#1-why-pulsedesk-ai-exists-empirical-december-2026-market-research)
2. [System Architecture & Service Boundaries](#2-system-architecture--service-boundaries)
3. [Polyglot Data Model & Indexing Strategy](#3-polyglot-data-model--indexing-strategy)
4. [Pure TypeScript RAG Pipeline & LLM Output-Control Guardrails](#4-pure-typescript-rag-pipeline--llm-output-control-guardrails)
5. [Real-Time Layer: SSE Streaming & Socket.io Room Topology](#5-real-time-layer-sse-streaming--socketio-room-topology)
6. [Webhook Security, Idempotency & Backpressure Engineering](#6-webhook-security-idempotency--backpressure-engineering)
7. [Multi-Tenant Security, RBAC, OAuth2 & OWASP API Top 10](#7-multi-tenant-security-rbac-oauth2--owasp-api-top-10)
8. [Full-Stack Next.js Telemetry Console & OpenAPI 3.1 Contract](#8-full-stack-nextjs-telemetry-console--openapi-31-contract)
9. [Testing Pyramid, Observability & SLOs](#9-testing-pyramid-observability--slos)
10. [AWS Production Topology, Docker Compose & CI/CD Pipeline](#10-aws-production-topology-docker-compose--cicd-pipeline)
11. [Repository Blueprint & Quickstart](#11-repository-blueprint--quickstart)
12. [30-Second Hiring Manager Verification Matrix](#12-30-second-hiring-manager-verification-matrix)

---

## 1. Why PulseDesk AI Exists (Empirical December 2026 Market Research)

Rather than building a generic CRUD portfolio clone, **PulseDesk AI** was architected from a quantitative December 1–30, 2026 audit of **10,320 unique Indian engineering job postings** on Naukri (`1,839` strict Node.js / NestJS / Express / MERN roles; `839` in the `2–5 YOE` band; `179` enriched multi-paragraph full JDs split across `78` Node.js Backend and `101` Fullstack Node.js roles).

### Market Demand Signals Mapped to Product Capabilities

| Observed Market Signal (`dec30_10k_project_demand_stats.json`) |       Full JDs (`n=179`) |         Backend (`n=78`) |  Fullstack (`n=101`) | Strict Pool (`n=1,839`) | Real JD Anchors & Architectural Response                                                                                         |
| -------------------------------------------------------------- | -----------------------: | -----------------------: | -------------------: | ----------------------: | -------------------------------------------------------------------------------------------------------------------------------- |
| **Full-Stack Dashboards (React/Next.js + Node)**               |                **74.3%** |                    52.6% |            **91.1%** |                   57.2% | _Liquidity Services, Incorp Advisory, Infosys_ -> Next.js App Router SSR console + live telemetry islands                        |
| **Cloud-Native (AWS + Docker + K8s + CI/CD)**                  |                **67.0%** |                **61.5%** |            **71.3%** |                   47.4% | _First American, Docmachine, Incorp_ -> Non-root multi-stage Alpine Docker + ECS/RDS/ElastiCache + GitHub Actions                |
| **Scalable RESTful & Microservices APIs**                      |                **55.3%** |                **47.4%** |            **61.4%** |                   35.5% | _Infosys, Docmachine_ -> Decoupled API Gateway + Async BullMQ Worker Service + OpenAPI 3.1 (`zod-to-openapi`)                    |
| **Third-Party Integrations & Webhooks**                        |                **44.7%** |                **42.3%** |            **46.5%** |                   31.7% | _Hardee Software, Opsmaven_ -> Inbound HMAC-SHA256 webhook ingestion + SSRF-safe outbound dispatch & DLQ replay                  |
| **Multi-Tenant Auth, RBAC & Compliance**                       |                **40.8%** |                **37.2%** |            **43.6%** |                   25.8% | _Opsmaven, Incorp Advisory_ -> PostgreSQL Row-Level Security (RLS) + RS256 JWT rotation + OIDC PKCE + immutable audit log        |
| **MongoDB / Mongoose Storage**                                 |                **40.2%** |                **30.8%** |            **47.5%** |                   21.7% | _Verdantis, Docmachine, Ramxora.AI, Grazitti_ -> MongoDB for KB chunks/vector search, webhook payloads & AI run telemetry        |
| **PostgreSQL Transactional Core**                              |                **28.5%** |                **33.3%** |                24.8% |                   16.9% | _Infosys, Backend Core_ -> PostgreSQL ACID state for tenants, RBAC, refresh token families (`FOR UPDATE`) & tickets              |
| **Automated Testing & Monitoring**                             |                **25.1%** |                **28.2%** |                22.8% |                   15.8% | _First American, Opsmaven_ -> Vitest unit + Testcontainers concurrency/RLS + Socket.io isolation + Prometheus `/metrics`         |
| **B2B SaaS / Fintech / Analytics Domains**                     |           **21.2–24.6%** |           **21.8–25.6%** |       **20.8–26.7%** |              11.5–13.3% | Multi-tenant SaaS operations, SLA compliance, signed webhooks & real-time telemetry dashboards                                   |
| **AI / GenAI / LLM / RAG / Agent Workflows**                   | **20.1%** _(15.1% tech)_ | **30.8%** _(21.8% tech)_ | 11.9% _(10.9% tech)_ |                   12.8% | _Suzva Software ("LLM Output Control"), Hardee ("PII redaction + Claude"), Ramxora.AI, Grazitti_ -> Pure TS RAG + Zod guardrails |
| **Async Queues & Real-Time WebSockets**                        |        **19.6% / 11.2%** |         **24.4% / 7.7%** |    15.8% / **13.9%** |            13.8% / 4.6% | _Syntronix ("Socket.io"), Grazitti ("Redis/queues")_ -> BullMQ + DLQ + `@socket.io/redis-adapter` + SSE streaming                |

---

## 2. System Architecture & Service Boundaries

**PulseDesk AI** separates latency-sensitive HTTP/WebSocket traffic from CPU/IO-intensive webhook processing, vector indexing, and external LLM calls using three deployable units:

1. **`apps/web` (Next.js App Router + React + Tailwind):** Server-rendered authenticated views paired with Socket.io client islands for live triage, SLA countdowns, and telemetry charts.
2. **`apps/api` (Node.js 22 + NestJS + TypeScript + Socket.io):** Modular NestJS REST API (`AuthModule`, `TicketsModule`, `WebhooksModule`, `KnowledgeModule`, `AiTriageModule`, `TelemetryModule`), declarative RBAC Guards, Zod validation Pipes, `RFC 9457` error filter, pre-parse `256kb` HMAC webhook ingress (`202`), SSE streaming, and horizontal WebSocket server.
3. **`apps/worker` (Node.js 22 + BullMQ Workers):** Isolated consumers (`webhook-ingest` w/ `WebhookNormalizerAdapter` & `threadId` dedup, `kb-indexing` atomic version swap, `ai-triage`, `notification-dispatch`, `webhook-dispatch` + DLQ, `sla-monitor`, `tenant-erasure`) emitting live deltas via `@socket.io/redis-emitter`.

```mermaid
flowchart LR
    Client["Next.js Web Console & External Webhook Producers"] -->|"HTTPS / WSS / SSE"| Edge["ALB / Nginx TLS + Reverse Proxy"]
    Edge -->|"REST + SSE + Socket.io"| Api["apps/api (NestJS + TypeScript)"]
    Edge -->|"SSR"| Web["apps/web (Next.js App Router)"]

    Api -->|"ACID Tx + RLS (app.current_tenant_id)"| Pg[("PostgreSQL 16 + Prisma")]
    Api -->|"L1 Idempotency + Rate Limit + Cache"| Redis[("Redis 7 + BullMQ + Pub/Sub")]
    Api -->|"Hybrid Vector + BM25 Search"| Mongo[("MongoDB Atlas + Mongoose")]

    Redis -->|"webhook-ingest / ai-triage / sla-monitor"| Worker["apps/worker (BullMQ Consumers)"]
    Worker -->|"Ticket Upsert / SLA State"| Pg
    Worker -->|"Webhook Events / KB Chunks / Audits"| Mongo
    Worker -->|"PII-Scrubbed Grounded Prompts"| LLM["LLM & Embedding Providers (Circuit Breaker)"]
    Worker -->|"@socket.io/redis-emitter"| Redis
```

---

## 3. Polyglot Data Model & Indexing Strategy

PulseDesk AI uses **PostgreSQL** for strict ACID multi-tenant relational state and **MongoDB** for high-throughput flexible documents, vector embeddings, and TTL-bounded event/audit storage.

### A. PostgreSQL Core (`Prisma` + Row-Level Security)

Every tenant-scoped table includes `tenant_id UUID NOT NULL` with composite `(tenant_id, id)` and `(tenant_id, created_at DESC)` indexes. Inside every Prisma transaction, a client extension runs `SELECT set_config('app.current_tenant_id', $1, true)` so PostgreSQL RLS policies enforce kernel-level isolation even if an application `WHERE` clause is omitted.

| Table                          | Purpose & Concurrency Controls                                                                                           | Key Constraints & Indexes                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `tenants`                      | Organization slug, plan tier, encrypted HMAC key metadata, RPM & daily AI token budgets                                  | `UNIQUE(slug)`                                                                              |
| `users` & `tenant_memberships` | User identity (`Argon2id` hash) + tenant role (`OWNER`, `ADMIN`, `AGENT`, `VIEWER`)                                      | `UNIQUE(tenant_id, user_id)`                                                                |
| `refresh_tokens`               | Opaque 256-bit token SHA-256 hash + `family_id`, `used_at`, `revoked_at` (locked via `SELECT ... FOR UPDATE` on refresh) | `UNIQUE(token_hash)`, `(family_id)`                                                         |
| `oauth_clients`                | M2M `client_id` + Argon2id `client_secret_hash` + allowed scopes                                                         | `UNIQUE(client_id)`, `(tenant_id)`                                                          |
| `tickets`                      | Canonical operational ticket state, SLA deadline, optimistic concurrency `version` (`If-Match` header)                   | `(tenant_id, status, priority, created_at DESC)`, `UNIQUE(tenant_id, source, external_ref)` |
| `webhook_endpoints`            | Registered outbound HTTPS targets (SSRF-validated), subscribed event arrays, dual-secret rotation state                  | `(tenant_id, active)`                                                                       |

### B. MongoDB Collections (`Mongoose` + ESR Compound Indexes + Atlas Search)

All Mongoose schemas enforce a mandatory `tenantId` query-hook plugin with `tenantId` as the leading compound index key (Equality-Sort-Range rule):

| Collection       | Stored Document Shape                                                                                                           | Compound Indexes & TTL                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `webhook_events` | Immutable inbound payload (`payloadHash`, `headers`, `rawPayload`, `status`, `attemptCount`, `traceId`)                         | `UNIQUE(tenantId, source, idempotencyKey)`, `(tenantId, status, receivedAt DESC)`, TTL `expiresAt` (`expireAfterSeconds: 0`)         |
| `kb_chunks`      | Chunked KB Markdown (`sectionPath`, `category`, `visibility`, `chunkHash`, scrubbed `content`, `embedding: number[1536]`)       | Atlas Vector Index `kb_vector_idx` (`cosine`, pre-filtered on `tenantId`, `status`, `visibility`) + Atlas Lucene Index `kb_bm25_idx` |
| `ai_run_audits`  | Model, token counts, USD cost, latency, `effectiveConfidence`, `escalationReason`, `ruleViolations[]` (zero raw PII)            | `(tenantId, ticketId, createdAt DESC)`, `(tenantId, createdAt DESC)`                                                                 |
| `audit_logs`     | Append-only security/admin trail (`actorType`, `actorId`, `action`, `resourceType`, `beforeHash`, `afterDiff`, `correlationId`) | `(tenantId, resourceType, resourceId, createdAt DESC)`, TTL `expiresAt` (`expireAfterSeconds: 0`)                                    |

### C. Redis Keyspace & Queue Topology

| Key / Queue Pattern              | Redis Type               | Role & Guarantees                                                                                                            |
| -------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `bull:webhook-ingest:*`          | BullMQ (`ZSET` + `HASH`) | 5 attempts, exponential backoff (`2^n * 1000ms` + jitter), deterministic `jobId = "${tenantId}:${source}:${idempotencyKey}"` |
| `bull:ai-triage:*`               | BullMQ (`ZSET` + `HASH`) | Isolates variable LLM latency & timeouts from fast webhook persistence                                                       |
| `bull:webhook-dispatch:*`        | BullMQ (`ZSET` + `HASH`) | Outbound delivery with 5s/30s/2m/15m/1h backoff before Dead-Letter Queue (`webhook-dlq`)                                     |
| `bull:sla-monitor:*`             | BullMQ Delayed Jobs      | Deterministic IDs (`sla-warn:${ticketId}:v${ver}`, `sla-breach:${ticketId}:v${ver}`) cancelled on first human reply          |
| `pd:t:{tid}:idem:{src}:{key}`    | `STRING` (`SET NX PX`)   | L1 24h idempotency fast-path (`86,400,000 ms`) prior to MongoDB unique-index enforcement                                     |
| `pd:t:{tid}:rl:{src}`            | `ZSET` (Lua script)      | Atomic per-tenant sliding-window rate limiter returning `429` + `Retry-After`                                                |
| `pd:emb:v1:{model}:{sha256}`     | `STRING`                 | Deterministic embedding cache (7d TTL for KB chunks, 1h TTL for ticket queries)                                              |
| `pd:t:{tid}:presence:{ticketId}` | `HASH` (`45s` TTL)       | Ephemeral active agent viewers/drafters synced across Socket.io pods                                                         |

---

## 4. Pure TypeScript RAG Pipeline & LLM Output-Control Guardrails

Zero Python sidecar is used: document chunking, PII scrubbing, hybrid vector + keyword retrieval, structured JSON validation, and escalation policies run natively in **TypeScript + Node.js**.

### 4.1 Ingestion, Deterministic PII Redaction & Hybrid RRF Retrieval

```mermaid
sequenceDiagram
    participant T as "Ticket / KB Input"
    participant P as "PII Redactor (TS)"
    participant R as "Redis Embedding Cache"
    participant M as "MongoDB Atlas (Vector + BM25)"
    participant L as "LLM (Strict JSON Schema)"
    participant G as "Zod + Rule Engine + Escalation"

    T->>P: "Normalize NFKC + Scrub Cards (Luhn), Emails, Phones, Secrets, Gov IDs"
    P->>R: "Lookup sha256(sanitizedQuery)"
    R-->>P: "1536-dim Vector (Hit or Embed Batch)"
    par "Mandatory tenantId Pre-Filter Inside Both Branches"
        P->>M: "$vectorSearch (limit=20, numCandidates=120)"
        P->>M: "$search BM25 Keyword (limit=20)"
    end
    M-->>G: "Reciprocal Rank Fusion (k=60, w_vec=0.6, w_kw=0.4) -> Top 6 Chunks"
    G->>L: "Grounded Context (<kb_context> + randomized boundary nonce)"
    L-->>G: "JSON Decision -> Zod.safeParse() + Claim/Citation Verification"
```

1. **Heading-Aware Chunking (`src/ai/rag/chunker.ts`):** Normalizes Markdown/HTML, preserves `#`/`##`/`###` breadcrumbs (`450` target tokens, `60`-token overlap), hashes `sha256(tenantId + docId + normalizedText)` to skip unchanged chunks on updates.
2. **PII & Payment Redaction (`src/ai/security/piiRedactor.ts`):** Runs _before_ vector embedding, LLM prompting, and telemetry/audit logging:
   - Luhn-verified 13–19 digit card numbers -> `[REDACTED_CARD]` (irreversible)
   - JWTs, `sk-...`, `pk_live_...`, AWS `AKIA...` -> `[REDACTED_SECRET]` (irreversible)
   - Emails, phones, SSN/PAN/Aadhaar, IP addresses -> `[REDACTED_EMAIL]`, `[REDACTED_PHONE]`, `[REDACTED_GOV_ID]`, `[REDACTED_IP]`
3. **Hybrid Retrieval with Reciprocal Rank Fusion (`src/ai/rag/retriever.ts`):**
   - Executes `$vectorSearch` (`cosine`, `1536` dims) and Atlas `$search` (Lucene BM25 for exact error codes like `ERR_WEBHOOK_401` or SKUs) **in parallel** with `tenantId`, `status`, and `visibility` enforced inside the search pre-filter.
   - Fuses ranks using $\text{RRF}(d) = 0.6 \cdot \frac{1}{60 + r_{vec}(d)} + 0.4 \cdot \frac{1}{60 + r_{kw}(d)}$ and caps context at `2,400` tokens.
   - Includes a deterministic **in-memory cosine + BM25 fallback** (`MONGODB_ATLAS_SEARCH_ENABLED=false`) so Vitest CI runs without external Atlas dependencies.

### 4.2 LLM Output Control, AST/Rule Validation & AI-in-the-Loop Escalation

Directly implements real-world recruiter requirements for **LLM Output Control** and **AI-in-the-loop** workflows:

```ts
export const TriageDecisionSchema = z.object({
  category: z.enum([
    'billing',
    'technical_bug',
    'account_access',
    'feature_request',
    'security_incident',
    'other',
  ]),
  priority: z.enum(['low', 'medium', 'high', 'critical']),
  sentiment: z.enum(['positive', 'neutral', 'frustrated', 'angry']),
  confidence: z.number().min(0).max(1),
  summary: z.string().min(10).max(400),
  draftReply: z.string().min(1).max(3000),
  citations: z.array(
    z.object({
      chunkId: z.string().min(1),
      docId: z.string().min(1),
      quote: z.string().min(5).max(300),
    }),
  ),
  suggestedTags: z.array(z.string().max(32)).max(6),
  requiresHumanReview: z.boolean(),
  escalationReason: z.enum([
    'NONE',
    'LOW_CONFIDENCE',
    'INSUFFICIENT_KB_EVIDENCE',
    'CRITICAL_PRIORITY',
    'SECURITY_OR_COMPLIANCE',
    'PAYMENT_OR_REFUND_RISK',
    'PROMPT_INJECTION_DETECTED',
    'SCHEMA_OR_POLICY_VIOLATION',
  ]),
  policyFlags: z.array(z.string()),
});
```

- **Fail-Closed Validation & Repair (`outputValidator.ts`):** Enforces strict JSON Schema output, validates with `Zod`, permits at most 1 schema-repair retry on parse error, verifies every `chunkId`/`docId` exists in the exact retrieved set, cross-checks any currency amounts/SLA promises against grounded context, and strips unauthorized HTML/PII.
- **Deterministic Escalation Matrix (`escalationEngine.ts`):**
  - `effectiveConfidence = Math.min(llmConfidence, normalizedRetrievalScore)`
  - **Auto-Escalate (`ESCALATED_TO_HUMAN`, auto-send blocked):** `effectiveConfidence < 0.72`, `priority === "critical"`, `category === "security_incident"`, `hasSensitivePaymentData`, zero valid citations, any rule violation, or prompt-injection score `>= 0.70`.
  - **Human Draft Review (`AI_DRAFT_READY`):** `0.72 <= effectiveConfidence < 0.88`.
  - **Auto-Send Eligible (`AUTO_SEND_ELIGIBLE`):** `effectiveConfidence >= 0.88`, `citations.length >= 1`, `policyFlags.length === 0`, `requiresHumanReview === false`, AND tenant `autoReplyEnabled === true`.
- **Prompt Injection Defense (`injectionGuard.ts`):** Unicode `NFKC` + invisible-character stripping, jailbreak heuristic scoring, randomized XML boundary nonces (`<untrusted_ticket_data nonce="...">`), and strictly read-only retrieval scope (LLM has zero autonomous write/refund tools).

---

## 5. Real-Time Layer: SSE Streaming & Socket.io Room Topology

### 5.1 SSE AI Triage Stream (`POST /api/v1/tenants/:tenantId/tickets/:ticketId/ai-triage/stream`)

- **Headers:** `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`, `15s` heartbeat `: ping\n\n`.
- **Backpressure & Cost Control:** Subscribes to `req.on("close")` to trigger `AbortController.abort()`, immediately cancelling upstream LLM/embedding fetches on client disconnect.
- **Typed Event Frames:** `stage` (`pii_redaction | rag_retrieval | llm_streaming | guardrail_validation`) -> `retrieval` (matched chunk metadata) -> `token` (incremental `draftReply` deltas) -> `structured_result` (validated `TriageDecision`, `effectiveConfidence`, token/cost metrics) or `escalated` -> `done`.

### 5.2 Socket.io + `@socket.io/redis-adapter` Room Topology

- **Auth Handshake (`io.use`):** Extracts RS256 Bearer JWT from `socket.handshake.auth.token`, checks Redis revocation status, and derives all room joins strictly server-side from verified `socket.data.tenantId` and `socket.data.role` (clients cannot subscribe arbitrarily).
- **Isolated Room Hierarchy:**
  - `tenant:{tenantId}:triage` — Live ticket arrivals, AI triage results, status transitions (`ticket:created`, `ticket:triaged`, `ticket:updated`)
  - `tenant:{tenantId}:sla-alerts` — `sla:warning` (at 80% elapsed) & `sla:breached` (at 100% elapsed) pushed by BullMQ `sla-monitor` workers via `@socket.io/redis-emitter`
  - `tenant:{tenantId}:ticket:{ticketId}` — Real-time `agent:presence` viewer locks & live ticket updates (RBAC-checked in PostgreSQL on `ticket:subscribe`)
  - `tenant:{tenantId}:agent:{userId}` — Direct assignments, mentions, and escalation alerts

---

## 6. Webhook Security, Idempotency & Backpressure Engineering

### Inbound Provider Webhooks (`POST /api/v1/webhooks/inbound/:source`)

1. **Cryptographic Verification:** Captures raw bytes (`express.raw({ limit: '256kb' })`), verifies timestamp skew (`<= 300s`), computes `HMAC-SHA256("${timestamp}.${rawBody}")` using `crypto.timingSafeEqual` against active + rotated tenant keys.
2. **Dual-Layer Idempotency:**
   - **L1 (Redis):** `SET pd:t:{tid}:idem:{source}:{key} {traceId} NX PX 86400000` deduplicates retries immediately (`200 OK { deduplicated: true }`).
   - **L2 (MongoDB):** `UNIQUE(tenantId, source, idempotencyKey)` protects across Redis failover/TTL expiry (`409 Conflict` if identical key arrives with a mismatched `payloadHash`).
3. **Backpressure & DLQ Recovery:** Atomic Redis `ZSET` sliding-window limiter (`429 + Retry-After`), soft queue threshold defers non-critical AI enrichment (`AI_DEFERRED`) before shedding low-priority ingress (`503`), and exhausted retries move into `webhook-dlq` for operator inspection and audited replay.

### Outbound Tenant Webhooks (`POST /api/v1/webhooks`)

- **SSRF Prevention:** DNS-resolves host before connecting, rejects private/loopback/link-local/cloud-metadata CIDRs (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.0/8`, `169.254.169.254/32`, `::1`, `fc00::/7`), blocks HTTP redirects, enforces `5s` timeout and HTTPS-only in production.

---

## 7. Multi-Tenant Security, RBAC, OAuth2 & OWASP API Top 10

- **Asymmetric JWT Rotation & Reuse Detection:** Short-lived **10-min RS256** access tokens (`/.well-known/jwks.json` supporting 30-day `kid` overlap) paired with **7-day CSPRNG opaque refresh cookies** (`HttpOnly; Secure; SameSite=Lax`, SHA-256 hashed in PostgreSQL). Reusing a rotated refresh token inside `SELECT ... FOR UPDATE` immediately revokes the entire token `family_id`, blacklists the active `sid` in Redis, fires an `audit_logs` alert, and returns `401 TOKEN_REUSE_DETECTED`.
- **OAuth2 / OIDC Flows:** Authorization Code + `PKCE (S256)` + `nonce` SSO (Google, GitHub, Microsoft Entra ID) and OAuth2 `client_credentials` M2M tokens with subset scope checks.
- **Granular RBAC:** `OWNER`, `ADMIN`, `AGENT`, `VIEWER`, and `SERVICE_ACCOUNT` enforced via `requirePermission(...)` (60s Redis cache + instant Pub/Sub invalidation).
- **OWASP API Top 10 (2023) Coverage:** Full BOLA (PostgreSQL RLS + compound `(tenant_id, id)` checks), Broken Auth (`Argon2id` + reuse detection + rate limits), BOPLA (`Zod .strict()` DTOs + explicit projections), Resource Consumption (Lua token bucket + cursor pagination `limit <= 100` + AI daily budgets), BFLA (deny-by-default guards), SSRF, Helmet CSP/HSTS, OpenAPI single source of truth, and fail-closed LLM validation.

---

## 8. Full-Stack Next.js Telemetry Console & OpenAPI 3.1 Contract

### Dashboard Routes (`/t/[tenantSlug]/...`)

- `/overview` — SSR initial KPIs + Socket.io live P50/P95 latency, RPS, error budget burn, SLA breach risk, and AI deflection metrics.
- `/tickets` & `/tickets/[id]` — Split-pane cursor-paginated queue, live SLA countdowns, multi-agent presence locks, optimistic locking (`If-Match`), AI Copilot SSE drawer with inline KB citations, and correlated `correlationId` timeline.
- `/knowledge` — Upload Markdown/PDF/JSON runbooks, BullMQ chunking/embedding job status, and live hybrid RAG retrieval inspector.
- `/integrations` — SSRF-guarded webhook targets, `whsec_*` secret rotation, delivery attempt logs, DLQ one-click replay, and OAuth2 M2M client provisioning.
- `/security` & `/ops` — RBAC member matrix, active refresh family session revocation, OIDC config, filterable CSV/JSON audit explorer, and BullMQ/DB/Redis/circuit-breaker internals.

### Core API Surface (`/api/v1/openapi.json` & `/api/v1/docs`)

Auto-generated directly from runtime Zod schemas via `@asteasolutions/zod-to-openapi`:

| Domain                   | Endpoints                                                                                                                                                     | Key Protections                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **Auth & OAuth2**        | `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/oauth/:provider/start\|callback`, `POST /oauth/token`, `GET /.well-known/jwks.json` | 5 req/min/IP login limit, PKCE + `nonce`, refresh `family_id` reuse revocation                |
| **Tickets & AI**         | `GET /tickets`, `POST /tickets`, `PATCH /tickets/:id`, `POST /tenants/:tid/tickets/:id/ai-triage/stream`                                                      | PostgreSQL RLS, `Idempotency-Key` (24h), `If-Match` version lock (`409`), per-tenant AI quota |
| **Knowledge & RAG**      | `POST /kb/documents`, `GET /kb/documents`, `POST /kb/search-debug`                                                                                            | BullMQ async `kb-indexing`, mandatory pre-filtered `tenantId` vector + BM25 RRF               |
| **Webhooks & Telemetry** | `POST /webhooks/inbound/:source`, `GET\|POST /webhooks`, `POST /webhooks/deliveries/:id/replay`, `GET /telemetry/overview`, `POST /telemetry/events`          | Raw-body HMAC-SHA256 + `300s` replay guard, outbound SSRF DNS/CIDR block, Lua rate limit      |
| **Security & Ops**       | `GET /audit-logs`, `PATCH /members/:userId/role`, `GET /health/live`, `GET /health/ready`, `GET /metrics`                                                     | Append-only DB grants on `audit_logs`, Pub/Sub RBAC invalidation, VPC-scoped Prometheus       |

---

## 9. Testing Pyramid, Observability & SLOs

### Automated Verification Strategy (Vitest + Testcontainers + Supertest + Playwright)

- **Unit (`tests/unit`):** RBAC matrix, RS256 `kid` rotation & refresh reuse detection, HMAC-SHA256 verification, SSRF CIDR/DNS edge cases, Luhn PII redactor, Zod AI output validator & escalation threshold engine.
- **Integration & Concurrency (`tests/integration` via real PostgreSQL + Redis + MongoDB containers):**
  - Negative cross-tenant RLS isolation probes (Tenant A tokens against Tenant B UUIDs across every endpoint).
  - `Promise.all` race tests: 5 concurrent `PATCH /tickets/:id` (`If-Match: v1` -> `1x 200`, `4x 409`); 2 concurrent `/auth/refresh` (triggers `401 TOKEN_REUSE_DETECTED`); 5 concurrent duplicate `Idempotency-Key` creates (1 DB row + 1 BullMQ job).
- **Real-Time & Contract (`tests/realtime`, `tests/contract`, `tests/e2e`):** Socket.io JWT rejection & cross-tenant room leak assertions, `Supertest` OpenAPI schema conformance check, and Playwright critical-path E2E smoke suite.

### Structured Logging, Metrics & SLO Targets

- **Pino JSON Logs:** Propagates `X-Correlation-ID` across API -> BullMQ jobs -> outbound webhooks; strips secrets (`authorization`, `cookie`, `password`, `client_secret`, `signingSecret`) and raw PII.
- **Prometheus (`/metrics`):** `pulsedesk_http_request_duration_seconds`, `pulsedesk_ws_active_connections`, `pulsedesk_bullmq_jobs_total`, `pulsedesk_ai_tokens_total`, `pulsedesk_ai_latency_seconds`, `pulsedesk_auth_refresh_reuse_detected_total`.
- **Service Level Objectives:**
  - **Availability:** `99.9%` monthly (`< 43.2m` downtime/month)
  - **REST API Latency:** `P95 < 200 ms`, `P99 < 500 ms` (`< 15 ms` P99 target on webhook `202` enqueue)
  - **Socket.io Fan-out:** `P95 < 100 ms` across pods via Redis adapter
  - **Worker Dispatch & AI Stream:** BullMQ pickup `P95 < 2 s`; SSE first-token `P95 < 1.8 s`; webhook DLQ `< 0.5%`

---

## 10. AWS Production Topology, Docker Compose & CI/CD Pipeline

- **Local / Staging (`compose.yaml`):** Nginx reverse proxy (`/api` + `/socket.io` -> `api`, `/` -> `web`), multi-stage non-root `node:22-alpine` containers (`web`, `api`, `worker`), `postgres:16`, `mongo:7`, `redis:7-alpine`, `prometheus`, and `grafana`.
- **AWS Cloud Architecture:** Route53 + CloudFront + AWS WAF -> Application Load Balancer -> Private-subnet **ECS Fargate** (`pulsedesk-web`, `pulsedesk-api`, `pulsedesk-worker` autoscaled on BullMQ queue depth) -> **RDS PostgreSQL (Multi-AZ)** + **MongoDB Atlas** + **ElastiCache Redis (Multi-AZ, TLS)** + **S3 (SSE-KMS)** + **Secrets Manager** (OIDC IAM roles, zero static AWS keys).
- **GitHub Actions (`.github/workflows/`):**
  1. `quality-and-supply-chain`: Prettier format check, ESLint, `tsc --noEmit`, workspace build, runtime `npm audit` supply-chain gate, Gitleaks secret scan, Dockerfile Buildx `--check`, Terraform `fmt`/`validate`, and `kubeconform` strict K8s validation
  2. `test-pyramid`: PostgreSQL 16 + MongoDB 7 + Redis 7 service containers -> Prisma migrate & seed -> `npm run test:all` (unit, AI golden evals, OpenAPI contract, Socket.io isolation, PostgreSQL RLS concurrency)
  3. `e2e-playwright`: Full running stack (`api` + `worker` + `web` standalone) -> Playwright E2E smoke & RBAC verification with failure report artifacts
  4. `container-build-scan-push`: Matrix multi-stage Docker builds (`api`, `worker`, `web`), Trivy `HIGH,CRITICAL` gate + SARIF upload, SBOM/provenance generation, and GHCR push
  5. `deploy` + `codeql.yml` + `release.yml`: Environment-gated staging/production OIDC rollout, weekly CodeQL static security scans, and tag-driven GitHub Releases

---

## 11. Repository Blueprint & Quickstart

```text
PulseDesk-AI/
├── apps/
│   ├── api/                 # NestJS REST API, OAuth2/JWT, pre-parse HMAC ingress, SSE & Socket.io
│   ├── worker/              # BullMQ consumers (webhook-ingest, ai-triage, kb-indexing, sla-monitor, dlq)
│   └── web/                 # Next.js App Router SSR telemetry & live triage console
├── packages/
│   ├── shared/              # Zod schemas (TriageDecision, OpenAPI generators), RBAC matrix, PII redactor
│   └── db/                  # Prisma schema + RLS extensions + Mongoose schemas & Atlas indexes
├── infra/
│   ├── docker/              # Multi-stage Alpine Dockerfiles, Nginx, Prometheus & Grafana configs
│   ├── k8s/                 # Kubernetes Deployments, HPA (BullMQ queue depth), probes & PDBs
│   └── terraform/           # AWS VPC, ECS Fargate, RDS + RDS Proxy, ElastiCache, WAF & Secrets Manager
├── .github/workflows/       # CI/CD (lint, Testcontainers + AI Golden Eval suite, Trivy, OIDC ECR/ECS)
├── tests/                   # Unit, concurrency/RLS integration, Socket.io isolation, contract, AI evals & E2E
├── compose.yaml             # Full local stack
├── LICENSE                  # MIT License
└── README.md
```

### Local Quickstart

```bash
# 1. Configure environment secrets (JWT RSA keys, DB/Redis URIs, LLM provider key, HMAC master secret)
cp .env.example .env

# 2. Install dependencies & boot infrastructure + services
npm ci && docker compose up --build -d

# 3. Apply relational schema, PostgreSQL RLS policies, & MongoDB compound/TTL indexes
npm run db:generate && npm run db:migrate && npm run db:seed

# 4. Run full verification pyramid (unit + AI evals + concurrency/RLS + Socket.io + OpenAPI contract + E2E)
npm run test:all && npm run test:e2e
```

---

## 12. 30-Second Hiring Manager Verification Matrix

| Evaluation Window | Target Proof in Repository                                          | Verified Dec 2026 Naukri Demand Signal                                                              |
| ----------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **0–5s**          | Next.js App Router SSR telemetry + live triage console              | **74.3%** Full-Stack Dashboards (`91.1%` Fullstack, **89.1%** React, **82.3%** Node.js)             |
| **5–10s**         | PostgreSQL RLS + RS256 rotation/reuse detection + OIDC PKCE + RBAC  | **40.8%** Multi-Tenant Auth/RBAC/Security (`43.6%` Fullstack, **37.2%** Backend)                    |
| **10–15s**        | Auto-generated OpenAPI 3.1 Swagger docs + OWASP Top 10 table        | **55.3%** Scalable REST/Microservices (`44.7%` 3rd-party APIs & Webhooks)                           |
| **15–20s**        | MongoDB Hybrid RAG + Zod LLM Guardrails + BullMQ DLQ + Socket.io    | **40.2%** MongoDB, **30.8%** Backend GenAI/LLM, **24.4%** Backend Async Queues, **20.1%** Real-Time |
| **20–25s**        | Concurrency (`If-Match` / reuse / idempotency) & RLS negative tests | **25.1%** Automated Testing, Monitoring & Logging (**28.2%** Backend)                               |
| **25–30s**        | Non-root Alpine Dockerfiles, AWS ECS/RDS/ElastiCache & Trivy CI/CD  | **67.0%** Cloud-Native Deployment (**52.0%** AWS, **31.8%** CI/CD, **27.9%** Docker)                |
