# PulseDesk AI — REST API, SSE & Socket.io Contract

All endpoints live under `/api/v1/*`. Runtime **NestJS DTO Zod** schemas auto-generate `/api/v1/openapi.json` via `@asteasolutions/zod-to-openapi`, keeping Swagger documentation (`/api/v1/docs`) and DTO validation locked together.

### Standard Error Envelope (`RFC 9457 / application/problem+json`) & Keyset Cursors

- **Error Payload:** Every `4xx`/`5xx` returns `Content-Type: application/problem+json`:
  ```json
  {
    "type": "https://pulsedesk.dev/errors/version-conflict",
    "title": "Optimistic Lock Conflict",
    "status": 409,
    "detail": "Ticket version 3 is stale; current version is 4.",
    "code": "VERSION_CONFLICT",
    "correlationId": "cor_9a81f2...",
    "retryAfterSec": null,
    "validationErrors": []
  }
  ```
- **Keyset Pagination:** `nextCursor` encodes `base64url(JSON.stringify({ ts: createdAt.toISOString(), id }))` for stable O(1) indexed scanning (`(created_at, id) < (ts, id)`).

---

## 1. REST API Specification

| Method   | Endpoint                                 | Permission / Auth  | Key Request Contracts & Protections                                                                                                               | Responses                                                                             |
| -------- | ---------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/auth/oauth/:provider/start`     | Public             | `query: { redirect_to? }`; Google/GitHub/Microsoft Entra ID + PKCE (`S256`) state cookie                                                          | `302` Redirect                                                                        |
| `GET`    | `/api/v1/auth/oauth/:provider/callback`  | Public             | `query: { code, state }`; verifies PKCE `code_verifier` & OIDC `nonce`                                                                            | `302` Sets `HttpOnly; Secure; SameSite=Lax` cookie; `401` invalid state               |
| `POST`   | `/api/v1/auth/login`                     | Public             | `{ email, password, tenantSlug? }`; 5 req/min/IP sliding limiter                                                                                  | `200 { accessToken, user, tenant }`; `401`, `429`                                     |
| `POST`   | `/api/v1/auth/demo-login`                | Public             | One-click sandbox (`fintech-ops-demo`, restricted `15m` token)                                                                                    | `200 { accessToken, tenant }`                                                         |
| `POST`   | `/api/v1/auth/refresh`                   | Refresh Cookie     | `SELECT ... FOR UPDATE` rotation + Origin CSRF check; detects reuse on `family_id`                                                                | `200 { accessToken }`; `401 TOKEN_REUSE_DETECTED`                                     |
| `POST`   | `/api/v1/auth/logout`                    | Bearer JWT         | `{ allSessions?: boolean }`                                                                                                                       | `204`                                                                                 |
| `POST`   | `/api/v1/oauth/token`                    | Client Creds       | `grant_type=client_credentials`, `client_id`, `client_secret`, subset `scope`                                                                     | `200 { access_token, expires_in, scope }`; `401`, `403`                               |
| `GET`    | `/.well-known/jwks.json`                 | Public             | RS256 public keys with active + previous `kid`                                                                                                    | `200 { keys }`                                                                        |
| `GET`    | `/api/v1/telemetry/overview`             | `telemetry:read`   | `query: { window: '1h' \| '24h' \| '7d' }`                                                                                                        | `200 { kpis, series, slaRisk, aiDeflection }`                                         |
| `POST`   | `/api/v1/telemetry/events`               | `telemetry:ingest` | `{ source, service, level, latencyMs, attributes }` (`<= 1MB` batch)                                                                              | `202 { accepted, batchId }`; `429`                                                    |
| `GET`    | `/api/v1/tickets`                        | `tickets:read`     | `query: { status?, priority?, updatedAfter?, cursor?, limit<=100 }` (`updatedAfter` powers Socket.io reconnect delta sync)                        | `200 { items, nextCursor }`                                                           |
| `POST`   | `/api/v1/tickets`                        | `tickets:write`    | `{ title, description, priority, source, threadId? }`, required `Idempotency-Key`                                                                 | `201 { ticket }`; `409` duplicate key                                                 |
| `PATCH`  | `/api/v1/tickets/:id`                    | `tickets:write`    | `If-Match: <version>`, `{ status?, assigneeId?, priority? }` (validates state machine)                                                            | `200 { ticket }`; `409 VERSION_CONFLICT`                                              |
| `DELETE` | `/api/v1/tenants/self`                   | `OWNER`            | GDPR cascade erasure + crypto-shredding (`tenant-erasure` queue)                                                                                  | `202 { erasureJobId }`                                                                |
| `POST`   | `/api/v1/kb/documents`                   | `kb:write`         | `{ title, category, visibility, content }` (enqueues atomic `kb-indexing`)                                                                        | `202 { documentId, status: 'INDEXING' }`                                              |
| `POST`   | `/api/v1/kb/search-debug`                | `kb:read`          | `{ query, category?, limit<=10 }` (inspector showing RRF scores)                                                                                  | `200 { chunks }`                                                                      |
| `POST`   | `/api/v1/webhooks/inbound/:source`       | HMAC Sig           | Pre-parse `256kb` cap + `x-pulsedesk-signature` + `300s` replay guard + `WebhookNormalizerAdapter` (`stripe`, `razorpay`, `zendesk`, `telemetry`) | `202 { eventId, traceId }` / `200 { deduplicated: true }`; `401`, `409`, `429`, `503` |
| `GET`    | `/api/v1/webhooks`                       | `webhooks:read`    | Cursor pagination; signing secrets masked                                                                                                         | `200 { items, nextCursor }`                                                           |
| `POST`   | `/api/v1/webhooks`                       | `webhooks:write`   | `{ url, events[] }` (SSRF DNS/CIDR validated, HTTPS required in prod)                                                                             | `201 { endpoint, signingSecretOnce }`; `422 SSRF_BLOCKED`                             |
| `POST`   | `/api/v1/webhooks/deliveries/:id/replay` | `webhooks:write`   | Re-enqueues `DEAD_LETTERED` delivery + records `audit_logs`                                                                                       | `202 { deliveryId, jobId }`                                                           |
| `GET`    | `/api/v1/audit-logs`                     | `audit:read`       | `query: { actorId?, action?, from?, to?, cursor? }`                                                                                               | `200 { items, nextCursor }`                                                           |
| `PATCH`  | `/api/v1/members/:userId/role`           | `users:write`      | `{ role }`; invalidates Redis RBAC cache via Pub/Sub                                                                                              | `200 { membership }`                                                                  |
| `GET`    | `/api/v1/health/live`                    | Public             | Liveness probe                                                                                                                                    | `200 { status: 'ok' }`                                                                |
| `GET`    | `/api/v1/health/ready`                   | Public / VPC       | Checks PostgreSQL, MongoDB, Redis & BullMQ                                                                                                        | `200` / `503`                                                                         |
| `GET`    | `/metrics`                               | VPC Internal       | Prometheus exposition (`prom-client`)                                                                                                             | `200 text/plain`                                                                      |

---

## 2. SSE AI Triage Streaming Contract

- **Endpoint:** `POST /api/v1/tenants/:tenantId/tickets/:ticketId/ai-triage/stream`
- **Authorization:** RS256 JWT (`req.user.tenantId === params.tenantId` and role in `ADMIN | OWNER | AGENT`). Rate limited per tenant via Redis Lua sliding window.
- **Response Headers:** `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`.
- **Lifecycle Controls:** Emits `: ping\n\n` every `15,000 ms`; wires `req.on("close")` to `AbortController.abort()` so client disconnect halts upstream LLM calls immediately.

| Event Name          | JSON Payload                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `stage`             | `{ ticketId, stage: "pii_redaction" \| "rag_retrieval" \| "llm_streaming" \| "guardrail_validation", timestamp }`                    |
| `retrieval`         | `{ ticketId, chunks: Array<{ chunkId, docId, title, rrfScore }> }`                                                                   |
| `token`             | `{ ticketId, delta: string, field: "draftReply" }`                                                                                   |
| `structured_result` | `{ ticketId, decision: TriageDecision, effectiveConfidence, status, usage: { promptTokens, completionTokens, costUsd, latencyMs } }` |
| `escalated`         | `{ ticketId, escalationReason, effectiveConfidence, assignedQueue }`                                                                 |
| `error`             | `{ code: "LLM_TIMEOUT" \| "RATE_LIMITED" \| "INTERNAL_ERROR", message, retryable }`                                                  |
| `done`              | `{ ticketId, status: "completed" \| "aborted" }`                                                                                     |

---

## 3. Socket.io Real-Time Topology & Gap Recovery

- **Multi-Pod Adapter:** `@socket.io/redis-adapter` (`pubClient` / `subClient` via `ioredis`); background `apps/worker` emits via `@socket.io/redis-emitter`.
- **Handshake Guard (`io.use`):** Verifies `socket.handshake.auth.token` (RS256 JWT + Redis revocation check), binds `socket.data = { userId, tenantId, role }`, and joins rooms strictly server-side (`ticket:subscribe` re-checks `ticket.tenantId === socket.data.tenantId` in PostgreSQL).

| Room Pattern                     | Subscribers                    | Emitted Server Events                                                                               |
| -------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------- |
| `tenant:{tid}:triage`            | Authenticated tenant operators | `ticket:created`, `ticket:triaged`, `ticket:escalated`, `ticket:updated`, `telemetry:metric_tick`   |
| `tenant:{tid}:sla-alerts`        | Supervisors & admins           | `sla:warning` (`80%` elapsed), `sla:breached` (`100%` elapsed, atomic DB check), `ticket:escalated` |
| `tenant:{tid}:ticket:{ticketId}` | Operators viewing that ticket  | `agent:presence` (`{ userId, state: "viewing" \| "drafting" }`), `ticket:triaged`, `ticket:updated` |
| `tenant:{tid}:agent:{uid}`       | Single user's active tabs      | Direct assignments, `@mentions`, escalation push alerts                                             |

- **Reconnect & Frontend Resilience (`apps/web`):**
  - On `socket.on('connect')`, UI invokes `GET /api/v1/tickets?updatedAfter=<lastSeenTs>` to reconcile any transitions missed during laptop sleep or network drops.
  - On `409 VERSION_CONFLICT`, UI displays an inline merge/refresh banner preserving the operator's unsaved draft text.
  - On SSE stream disconnect, `Last-Event-ID` + client buffered draft state recover cleanly without duplicating tokens.

---

## 4. Domain State Machines & Outbound Fulfillment

- **Ticket Lifecycle Transitions:** `OPEN -> AI_DRAFT_READY | ESCALATED_TO_HUMAN | AUTO_SEND_ELIGIBLE | RESOLVED`; `AI_DRAFT_READY | ESCALATED_TO_HUMAN -> RESOLVED | OPEN`; `AUTO_SEND_ELIGIBLE -> RESOLVED` (via **`notification-dispatch`** BullMQ worker sending verified SES/SMTP email or Slack/CRM webhook reply after bounce/suppression check) or fallback to `ESCALATED_TO_HUMAN` on delivery failure. Invalid transitions return `422 INVALID_STATE_TRANSITION`.
- **Webhook Ingestion Lifecycle:** `QUEUED -> PROCESSING -> PROCESSED | FAILED_RETRYING`; `FAILED_RETRYING -> PROCESSING | DEAD_LETTERED`; `DEAD_LETTERED -> QUEUED` (audited operator replay only).
