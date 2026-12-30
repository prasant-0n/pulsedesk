# PulseDesk AI — Security, Testing, Observability & Deployment Spec

---

## 1. Identity, Token Rotation, CSRF & OWASP API Top 10 (2023)

- **Password & M2M Secrets:** Hashed with `Argon2id`.
- **RS256 Access Tokens (`10 min TTL`):** Verified statelessly with rotating public keys published at `/.well-known/jwks.json` (`30d` key rotation with active + previous `kid` overlap).
- **Refresh Token Family Rotation (`7d TTL`):** Opaque 256-bit CSPRNG token delivered via `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth` cookie; stored as SHA-256 hash. Reusing an already rotated token inside `SELECT ... FOR UPDATE` revokes the entire `family_id`, blacklists the active `sid` in Redis, logs a high-severity security audit entry, increments `pulsedesk_auth_refresh_reuse_detected_total`, and returns `401 TOKEN_REUSE_DETECTED`.
- **OIDC SSO, CSRF & Client Credentials:** Authorization Code + `PKCE (S256)` + `nonce` cookie for Google/GitHub/Microsoft Entra ID; strict `Origin`/`Referer` + double-submit CSRF token validation on cookie-authenticated mutations (`/auth/refresh`, `/auth/logout`); scoped `client_credentials` M2M JWTs for telemetry ingestion.
- **Pre-Parse Webhook DoS / Denial-of-Wallet Defense:** Webhook ingress (`apps/api` NestJS middleware) enforces `256kb` max byte limit, IP sliding-window rate limits, and raw-body `HMAC-SHA256` signature verification _before_ executing `JSON.parse`, MongoDB writes, or LLM calls.

| OWASP API Risk                  | Concrete PulseDesk AI Engineering Control                                                                                                                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **API1: BOLA (IDOR)**           | PostgreSQL RLS (`app.current_tenant_id` inside mandatory `$transaction`) + compound `(tenant_id, id)` queries + server-derived Socket.io room joins                                                                                   |
| **API2: Broken Authentication** | Argon2id, 10-min RS256 JWT, refresh reuse family revocation, 5 req/min/IP login rate limit, OIDC PKCE + `nonce`                                                                                                                       |
| **API3: BOPLA**                 | NestJS `Zod .strict()` DTOs rejecting unknown fields (`role`, `tenantId`) + explicit Prisma `select` projections                                                                                                                      |
| **API4: Resource Consumption**  | Redis Lua sliding-window limiter per tenant/source, `256kb` webhook / `1MB` JSON cap, cursor `limit <= 100`, atomic daily AI token budget                                                                                             |
| **API5: BFLA**                  | Deny-by-default `@RequirePermissions(...)` NestJS Guards on every route & Socket.io event (`60s` Redis cache + Pub/Sub invalidation)                                                                                                  |
| **API6: Business Flow Abuse**   | Required `Idempotency-Key` (Redis 24h + MongoDB unique key) on ticket create, AI triage & webhook replay                                                                                                                              |
| **API7: SSRF**                  | Outbound webhook DNS resolution check blocking private/loopback/link-local/metadata CIDRs (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.0/8`, `169.254.169.254/32`, `::1`, `fc00::/7`), redirects disabled, `5s` timeout |
| **API8: Misconfiguration**      | Helmet (`CSP`, `HSTS`, `nosniff`), strict CORS origin allowlist, non-root `node:22-alpine` containers, gated `/api/v1/docs` in prod                                                                                                   |
| **API9: Inventory Mgmt**        | Versioned `/api/v1/*` routes; single OpenAPI 3.1 contract generated directly from Zod schemas                                                                                                                                         |
| **API10: Unsafe APIs**          | Raw-body HMAC-SHA256 + `300s` replay guard on inbound webhooks; Zod validation + circuit breaker (`opossum`) on LLM responses                                                                                                         |

---

## 2. Testing Pyramid (Vitest + Testcontainers + Supertest + Playwright)

| Test Layer                                          | Tooling & Isolation Scope                                  | Required Critical Assertions                                                                                                                                                                                                                                                              |
| --------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Unit (`tests/unit`)**                             | Pure TS (mocked external I/O, `>85%` core branch coverage) | RBAC deny-by-default, RS256 `kid` overlap, refresh-token reuse state machine, SSRF CIDR/decimal-IP bypass checks, Luhn PII redactor, Zod AI output validator                                                                                                                              |
| **Integration & Concurrency (`tests/integration`)** | Real PostgreSQL, MongoDB & Redis via **Testcontainers**    | Negative cross-tenant RLS probes (`Tenant A` JWT vs `Tenant B` IDs); `Promise.all` 5x concurrent `PATCH /tickets/:id` (`If-Match: v1` -> `1x 200`, `4x 409`); 2x parallel refresh (`1x 200`, `1x 401 TOKEN_REUSE_DETECTED`); 5x duplicate `Idempotency-Key` (`1` DB row + `1` BullMQ job) |
| **AI Golden Evals (`tests/ai-evals`)**              | Prompt/guardrail suite (30+ benchmark tickets)             | `False Auto-Send Rate == 0%`, PII scrub recall `== 100%`, Citation integrity `== 100%`, Retrieval `Recall@6 >= 0.85`                                                                                                                                                                      |
| **Real-Time (`tests/realtime`)**                    | Live API + Redis + `socket.io-client`                      | Unauthenticated/tampered JWT rejected on handshake; cross-tenant isolation (`Tenant B` socket receives `0` events from `Tenant A` mutations); reconnect `updatedAfter` catch-up                                                                                                           |
| **Contract & E2E (`tests/contract`, `tests/e2e`)**  | `Supertest` + Ajv/OpenAPI, Playwright                      | Every `/api/v1/*` response validated against `openapi.json`; E2E smoke (Demo Sandbox -> Simulate Webhook -> SSE AI Stream -> Verify Live Tick -> Audit Log)                                                                                                                               |

---

## 3. Observability, Prometheus Metrics & SLOs

- **Structured Logging (`pino`):** JSON fields `{ timestamp, level, service, version, correlationId, tenantId, userId, method, route, statusCode, durationMs, errorCode, msg }` with `X-Correlation-ID` propagated through BullMQ payloads and outbound webhooks, and sensitive header/secret redaction enabled.
- **Prometheus Metrics (`/metrics`, VPC-restricted):**
  - `pulsedesk_http_request_duration_seconds` (Histogram) & `pulsedesk_http_requests_total` (Counter)
  - `pulsedesk_ws_active_connections` (Gauge) & `pulsedesk_db_pool_connections` (Gauge)
  - `pulsedesk_bullmq_jobs_total` & `pulsedesk_bullmq_job_duration_seconds` (`queue`, `status`)
  - `pulsedesk_ai_requests_total`, `pulsedesk_ai_tokens_total`, `pulsedesk_ai_latency_seconds` (`provider`, `model`, `outcome`)
  - `pulsedesk_auth_refresh_reuse_detected_total` (Security alert trigger)
- **Service Level Objectives:**
  - Availability: **99.9%** monthly (`43.2 min` error budget)
  - REST API: **P95 < 200 ms**, **P99 < 500 ms** (`< 15 ms` P99 on inbound webhook `202`)
  - Socket.io Fan-out: **P95 < 100 ms**
  - Async Workers & AI Stream: BullMQ pickup **P95 < 2 s**, SSE first token **P95 < 1.8 s**, DLQ rate **< 0.5%**

---

## 4. Infrastructure, Kubernetes / AWS & CI/CD (`.github/workflows/ci-cd.yml`)

- **Local (`compose.yaml`):** Nginx reverse proxy -> `web` (Next.js standalone), `api` (**NestJS**), `worker`, `postgres:16` + **PgBouncer**, `mongo:7`, `redis:7-alpine`, `prometheus`, `grafana` (non-root `USER node`, `dumb-init`, healthchecks).
- **AWS Production:** Route53 + CloudFront + AWS WAF -> ALB -> Private-subnet **ECS Fargate** (`web`, `api`, `worker` autoscaled on BullMQ queue depth) -> **RDS PostgreSQL (Multi-AZ)** + **RDS Proxy** + **MongoDB Atlas** + **ElastiCache Redis (Multi-AZ, TLS)** + **S3 (SSE-KMS)** + **Secrets Manager** (OIDC IAM Task Roles).
- **Kubernetes Ready (`infra/k8s/`, `23.1%` Backend Signal):** Deployment manifests with `livenessProbe` (`/api/v1/health/live`), `readinessProbe` (`/api/v1/health/ready`), `PodDisruptionBudget` (`minAvailable: 1`), and HorizontalPodAutoscaler (`HPA` scaling `worker` pods on external Redis/BullMQ queue depth via KEDA/Prometheus Adapter).
- **Disaster Recovery & Migrations:** **RPO `<= 5 min`** (RDS automated WAL PITR + Atlas continuous backup), **RTO `<= 30 min`**; zero-downtime Prisma expand-and-contract migrations (`pre-flight` ECS task).
- **CI/CD Gates:**
  1. `quality-and-security`: ESLint, `tsc --noEmit`, `gitleaks`, `npm audit --audit-level=high`
  2. `test-pyramid`: Vitest unit + Testcontainers integration/concurrency/RLS + AI Golden Evals + Socket.io isolation + OpenAPI contract + Playwright smoke
  3. `build-scan-push`: Multi-stage Docker build + Trivy (`HIGH,CRITICAL` fail gate) -> Amazon ECR push via AWS OIDC
  4. `deploy`: Staging `/api/v1/health/ready` check -> `prisma migrate deploy` ECS pre-flight -> rolling ECS Fargate production deploy
- **Governance:** MIT License, Semantic Versioning (`MAJOR.MINOR.PATCH`), and Conventional Commits (`feat:`, `fix:`, `docs:`).

---

## 5. Required Environment Contract (`.env.example` Spec)

| Variable Group         | Required Keys                                                               | Purpose / Constraint                                                                                       |
| ---------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **Core & API**         | `NODE_ENV`, `PORT`, `APP_URL`, `API_URL`, `CORS_ORIGINS`                    | Explicit allowlist (no `*` with credentials)                                                               |
| **PostgreSQL + Pool**  | `DATABASE_URL`, `DIRECT_DATABASE_URL`                                       | `DATABASE_URL` includes `pgbouncer=true&connection_limit=...`; `DIRECT_DATABASE_URL` for Prisma migrations |
| **MongoDB & Search**   | `MONGODB_URI`, `MONGODB_ATLAS_SEARCH_ENABLED`                               | Set `false` in CI for deterministic in-memory cosine/BM25 fallback                                         |
| **Redis**              | `REDIS_URL`, `REDIS_TLS_ENABLED`                                            | Drives BullMQ, Lua rate limits, L1 idempotency, presence & Socket.io adapter                               |
| **JWT & Auth**         | `JWT_PRIVATE_KEY_PEM`, `JWT_JWKS_PUBLIC_KEYS_JSON`, `JWT_KEY_ID`, `OIDC_*`  | Asymmetric RS256 rotation keys + Entra/Google/GitHub PKCE creds                                            |
| **AI & Notifications** | `LLM_PROVIDER`, `LLM_API_KEY`, `EMBEDDING_MODEL`, `SMTP_URL` / `SES_REGION` | Model adapters + `notification-dispatch` outbound mailer                                                   |
