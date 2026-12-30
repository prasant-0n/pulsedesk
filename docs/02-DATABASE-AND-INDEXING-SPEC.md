# PulseDesk AI — Database & Indexing Specification

PulseDesk AI separates transactional multi-tenant state (**PostgreSQL 16 + Prisma + RLS**) from flexible document payloads, vector chunks, and audit streams (**MongoDB + Mongoose + Atlas Search**), with **Redis 7** handling queues, rate limits, idempotency, and presence.

---

## 1. PostgreSQL Relational Schema & Row-Level Security (RLS)

### 1.1 Tenant Isolation Mechanism (PgBouncer / RDS Proxy Safe)

Every tenant-owned table includes `tenant_id UUID NOT NULL`. A Prisma `$extends` transaction wrapper forces **every** tenant query inside an explicit `$transaction(...)` executing:

```sql
SELECT set_config('app.current_tenant_id', $1, true);
```

> **Pooling & PgBouncer Rule:** Because `is_local = true` binds strictly to the active SQL transaction, running any tenant query _outside_ `$transaction` under PgBouncer/RDS Proxy transaction pooling would lose tenant scope. Both `api` and `worker` enforce `connection_limit = floor((RDS_max_connections - 20) / max_autoscaled_pods)` in `DATABASE_URL`.
> Every tenant-scoped table enables PostgreSQL RLS:

```sql
ALTER TABLE tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE tickets FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_tickets ON tickets
  USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```

### 1.2 Core Tables & Composite Indexes

```sql
CREATE TABLE tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  plan TEXT NOT NULL CHECK (plan IN ('free', 'pro', 'enterprise')),
  rate_limit_rpm INT NOT NULL DEFAULT 300,
  ai_token_budget_daily INT NOT NULL DEFAULT 250000,
  auto_reply_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT, -- Argon2id (nullable for SSO-only accounts)
  full_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE tenant_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('OWNER', 'ADMIN', 'AGENT', 'VIEWER')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, user_id)
);
CREATE INDEX idx_memberships_tenant_role ON tenant_memberships (tenant_id, role);

CREATE TABLE refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL, -- SHA-256 of 256-bit opaque CSPRNG token
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_refresh_family ON refresh_tokens (family_id);
CREATE INDEX idx_refresh_tenant_user ON refresh_tokens (tenant_id, user_id);

CREATE TABLE oauth_clients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  client_id TEXT UNIQUE NOT NULL,
  client_secret_hash TEXT NOT NULL, -- Argon2id
  scopes TEXT[] NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  external_ref TEXT,
  thread_id TEXT, -- Conversation dedup key so follow-ups attach to existing ticket
  title TEXT NOT NULL,
  body_sanitized TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  category TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'AI_DRAFT_READY', 'ESCALATED_TO_HUMAN', 'AUTO_SEND_ELIGIBLE', 'RESOLVED')),
  ai_confidence DOUBLE PRECISION,
  assignee_id UUID REFERENCES users(id),
  version INT NOT NULL DEFAULT 1, -- Optimistic locking via If-Match
  sla_due_at TIMESTAMPTZ,
  first_responded_at TIMESTAMPTZ,
  sla_breached BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_tickets_t_status_sev_created ON tickets (tenant_id, status, severity, created_at DESC);
CREATE INDEX idx_tickets_t_sla_due ON tickets (tenant_id, sla_due_at) WHERE first_responded_at IS NULL;
CREATE INDEX idx_tickets_t_thread ON tickets (tenant_id, source, thread_id) WHERE thread_id IS NOT NULL;
CREATE UNIQUE INDEX uniq_tickets_t_source_ref ON tickets (tenant_id, source, external_ref) WHERE external_ref IS NOT NULL;

CREATE TABLE webhook_endpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  url TEXT NOT NULL, -- SSRF-validated HTTPS URL
  events TEXT[] NOT NULL,
  active_secret_enc TEXT NOT NULL,
  previous_secret_enc TEXT,
  secret_grace_until TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_webhooks_tenant_active ON webhook_endpoints (tenant_id, active);
```

---

## 2. MongoDB Collections, ESR Compound Indexes & TTL Policies

Every Mongoose schema uses a shared tenant-enforcement plugin requiring `tenantId` on all reads/writes, leading every compound index (`Equality -> Sort -> Range`).

### 2.1 `webhook_events` (Immutable Ingestion Ledger)

- **Fields:** `_id`, `tenantId (string)`, `source`, `idempotencyKey`, `signatureKeyId`, `payloadHash (sha256)`, `headers`, `rawPayload`, `status ('QUEUED' | 'PROCESSING' | 'PROCESSED' | 'FAILED_RETRYING' | 'DEAD_LETTERED')`, `attemptCount`, `lastError`, `traceId`, `receivedAt`, `processedAt`, `expiresAt (Date)`.
- **Indexes:**
  - `{ tenantId: 1, source: 1, idempotencyKey: 1 }` (`unique: true`)
  - `{ tenantId: 1, status: 1, receivedAt: -1 }`
  - `{ expiresAt: 1 }` (`expireAfterSeconds: 0` — automatic TTL expiry)

### 2.2 `kb_chunks` (Versioned RAG Chunks & Embeddings)

- **Fields:** `_id`, `tenantId`, `docId`, `title`, `sectionPath`, `category`, `visibility ('internal' | 'public')`, `status ('staging' | 'published' | 'archived')`, `version (int)`, `chunkIndex`, `chunkHash (sha256)`, `content (PII-scrubbed)`, `embedding (number[1536])`, `updatedAt`.
- **Atomic Re-Indexing Swap:** Document updates write new chunks as `status: 'staging'` (`version = V+1`), atomically flip `V+1 -> 'published'` and `V -> 'archived'` inside a MongoDB transaction, and enqueue cleanup of archived chunks — preventing partial/empty RAG answers during re-indexing.
- **Atlas Vector Search Index (`kb_vector_idx`):**

```json
{
  "fields": [
    { "type": "vector", "path": "embedding", "numDimensions": 1536, "similarity": "cosine" },
    { "type": "filter", "path": "tenantId" },
    { "type": "filter", "path": "status" },
    { "type": "filter", "path": "visibility" },
    { "type": "filter", "path": "category" }
  ]
}
```

- **Atlas Search BM25 Index (`kb_bm25_idx`):**
  - Dynamic mappings off; Lucene `standard` analyzer on `title`, `sectionPath`, `content`; `token` filter fields on `tenantId`, `status`, `visibility`, `category`.

### 2.3 `ai_run_audits` & `audit_logs`

- **`ai_run_audits`:** `{ tenantId, ticketId, model, promptTokens, completionTokens, costUsd, latencyMs, effectiveConfidence, escalationReason, ruleViolations[], createdAt }` (zero raw PII; indexed `(tenantId, ticketId, createdAt DESC)` and `(tenantId, createdAt DESC)`).
- **`audit_logs`:** Append-only (`INSERT` only DB role) `{ tenantId, actorType ('USER'|'SYSTEM'|'M2M'|'AI_WORKER'), actorId, action, resourceType, resourceId, beforeHash, afterDiff, ipAddress, userAgent, correlationId, createdAt, expiresAt }`. Indexes: `{ tenantId: 1, resourceType: 1, resourceId: 1, createdAt: -1 }`, `{ expiresAt: 1 }` (`expireAfterSeconds: 0`).

---

## 3. Redis Keyspace Design

| Key / Prefix                      | Structure                     | Purpose & Expiration                                                                                                                      |
| --------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `pd:t:{tid}:idem:{src}:{key}`     | `STRING` (`SET NX PX`)        | 24h L1 webhook deduplication (`86,400,000 ms`)                                                                                            |
| `pd:t:{tid}:rl:{src}`             | `ZSET` (Lua script)           | Atomic sliding-window rate limiter (`PEXPIRE` = window)                                                                                   |
| `pd:t:{tid}:cfg`                  | `STRING` (JSON)               | Cached tenant limits/flags (`300s` TTL; Pub/Sub `tenant:config:invalidated`)                                                              |
| `pd:t:{tid}:rbac:{uid}`           | `STRING` (JSON)               | Resolved RBAC permission set (`60s` TTL; instant Pub/Sub invalidation)                                                                    |
| `pd:t:{tid}:presence:{ticketId}`  | `HASH`                        | Active viewing/drafting agents (`45s` TTL heartbeat)                                                                                      |
| `pd:t:{tid}:ai_tokens:{YYYYMMDD}` | `STRING` (`INCRBY`)           | Atomic daily LLM token counter checked pre-stream (`86,400s` TTL)                                                                         |
| `pd:emb:v1:{model}:{sha256}`      | `STRING` (float array)        | Embedding cache (`7d` KB chunks, `1h` ticket queries)                                                                                     |
| `bull:{queueName}:*`              | BullMQ (`ZSET`/`HASH`/`LIST`) | `webhook-ingest`, `ai-triage`, `kb-indexing`, `notification-dispatch`, `webhook-dispatch`, `sla-monitor`, `tenant-erasure`, `webhook-dlq` |

---

## 4. Zero-Downtime Migrations & GDPR Tenant Offboarding

- **PostgreSQL Migrations (`Prisma`):** Expand-and-contract discipline — add nullable columns/new indexes (`CONCURRENTLY`) first, deploy dual-read/write app code, then backfill and drop legacy columns in a later release.
- **GDPR Right-to-Erasure (`DELETE /api/v1/tenants/self`):** Revokes all tenant refresh families and OAuth clients, executes **crypto-shredding** (destroys tenant KMS data-encryption key), purges `kb_chunks` / `webhook_events` / S3 objects, cascades relational tables, and preserves only PII-scrubbed cryptographic `audit_logs` proofs (`traceId` + timestamp + actor hash).
