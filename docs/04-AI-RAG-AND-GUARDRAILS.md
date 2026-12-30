# PulseDesk AI — Pure TypeScript RAG & LLM Output-Control Spec

Addresses explicit December 2026 recruiter demands for **LLM Output Control**, **AI-in-the-loop**, **RAG / Vector Retrieval**, **Prompt Injection Safeguards**, **Payment-Dispute Automation**, and **PII Redaction** natively inside **Node.js + TypeScript**.

> **Reference Showcase Scenario (Fintech `24.6%` + SaaS `23.5%`):** Inbound Stripe/Razorpay payment-dispute or SLA-refund webhook -> Luhn card redaction -> hybrid RAG lookup against billing/refund policy docs -> strict `Zod` triage + citation-checked draft -> auto-escalate if refund/payment risk or confidence `< 0.72`.

---

## 1. End-to-End Pipeline

1. **Deterministic Chunking (`src/ai/rag/chunker.ts`):**
   - Strips unsafe HTML tags, retains `#`/`##`/`###` heading hierarchy, prepends breadcrumbs (`"Doc: Refund Policy > Section: SLA Credits\n"`).
   - Splits at `450` target tokens (`550` max, `60` overlap), computes `chunkHash = sha256(tenantId + docId + normalizedText)` so updates only re-embed modified chunks inside an atomic `staging -> published` version swap.
2. **Pre-Embedding & Pre-Prompt PII Redaction (`src/ai/security/piiRedactor.ts`):**
   - **Payment Cards (Luhn checksum):** 13–19 digits -> `[REDACTED_CARD]` (irreversible, `hasSensitivePaymentData = true`).
   - **Credentials:** JWTs (`eyJ...`), `sk-...`, `pk_live_...`, AWS `AKIA...` -> `[REDACTED_SECRET]` (irreversible).
   - **Identifiers:** Emails -> `[REDACTED_EMAIL]`, phone numbers -> `[REDACTED_PHONE]`, SSN/PAN/Aadhaar -> `[REDACTED_GOV_ID]`, IPv4/IPv6 -> `[REDACTED_IP]`.
   - Zero raw PII is stored in `kb_chunks`, `ai_run_audits`, or application logs.
3. **Embeddings + Redis Cache (`src/ai/rag/embeddings.ts`):**
   - Batches max `64` chunks/request (`p-limit = 4`, `10s` `AbortSignal.timeout`, jittered retry on `429`/`5xx`).
   - Caches normalized vectors in Redis at `pd:emb:v1:${model}:${sha256(sanitizedText)}` (`7d` TTL for KB, `1h` TTL for ticket queries).
4. **Hybrid Retrieval + RRF (`src/ai/rag/retriever.ts`):**
   - Executes MongoDB Atlas `$vectorSearch` (`limit: 20`, `numCandidates: 120`, `cosine`) and `$search` (Lucene BM25 on `title^3`, `sectionPath^2`, `content^1`, `limit: 20`) **in parallel** with `tenantId`, `status: 'published'`, and `visibility` enforced inside the pre-filter.
   - Merges ranks via Reciprocal Rank Fusion:
     $$\text{RRF}(d) = 0.6 \cdot \frac{1}{60 + \text{rank}_{vec}(d)} + 0.4 \cdot \frac{1}{60 + \text{rank}_{kw}(d)}$$
   - Discards low-similarity vector-only hits (`vecScore < 0.62`), caps top `6` chunks at `2,400` context tokens, and supports deterministic in-memory cosine + BM25 fallback (`MONGODB_ATLAS_SEARCH_ENABLED=false`) for CI tests.

---

## 2. Structured LLM Output Control (`Zod` + Deterministic Rule Engine)

LLM calls use strict JSON-Schema constrained outputs validated at runtime against `TriageDecisionSchema`:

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

### Post-Generation Verification (`src/ai/guardrails/outputValidator.ts`)

1. **Bounded Schema Repair:** Extracts balanced JSON if fenced; allows **at most 1** repair retry with `zodError.issues`. On second failure, fails closed to `ESCALATED_TO_HUMAN` (`SCHEMA_OR_POLICY_VIOLATION`).
2. **Citation Grounding Check:** Confirms every `citations[i].chunkId` and `docId` exists in the exact `retrievedChunks` supplied for that request.
3. **Numeric / Price / SLA Integrity:** Extracts currency amounts (`[$₹€£]\s?\d+`), percentages, and SLA windows from `draftReply`; rejects or escalates any claim absent from `<kb_context>` or the sanitized ticket.
4. **Output Sanitization:** Re-runs `piiRedactor` and strips raw HTML tags before persisting or streaming.

---

## 3. Escalation Policy, Atomic Token Quotas & Prompt Injection Defense

### Deterministic Escalation Policy (`escalationEngine.ts`)

`effectiveConfidence = Math.min(llmConfidence, normalizedTopRetrievalScore)`

| Outcome Status           | Trigger Condition                                                                                                                                                                                                                                                                               | Downstream Action                                                                       |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **`ESCALATED_TO_HUMAN`** | `effectiveConfidence < 0.72` **OR** `priority == "critical"` **OR** `category == "security_incident"` **OR** (`sentiment == "angry"` & `priority == "high"`) **OR** `hasSensitivePaymentData` **OR** `citations.length == 0` **OR** any Rule Engine failure **OR** `injectionRiskScore >= 0.70` | Emits `ticket:escalated` via Socket.io, blocks auto-send, assigns supervisor queue      |
| **`AI_DRAFT_READY`**     | `0.72 <= effectiveConfidence < 0.88` (and zero policy/security flags)                                                                                                                                                                                                                           | Surfaces cited draft inside Agent Copilot UI for explicit human review/edit             |
| **`AUTO_SEND_ELIGIBLE`** | `effectiveConfidence >= 0.88`, `citations.length >= 1`, `policyFlags.length == 0`, `requiresHumanReview == false`, **AND** `tenant.auto_reply_enabled == true`                                                                                                                                  | Dispatches via `notification-dispatch` queue (SES/SMTP/Webhook) after suppression check |

### Prompt Injection, Quota & Circuit-Breaker Safeguards

- **Input Sanitization & Nonce Isolation:** `NFKC` normalization, zero-width/bidi stripping, heuristic injection detection, randomized `<untrusted_ticket_data nonce="...">` wrappers, and read-only retrieval access.
- **Atomic Daily Token Budget:** Checks `pd:t:{tid}:ai_tokens:{YYYYMMDD}` via Redis `INCRBY` against `tenants.ai_token_budget_daily` (`250,000`). If exhausted pre-call -> routes cleanly to deterministic rule-based classifier (`AI_QUOTA_EXHAUSTED`); if exhausted mid-stream -> closes current sentence gracefully and marks `escalated`.
- **Circuit Breaker:** Per-provider circuit breaker (`CLOSED -> OPEN -> HALF_OPEN` after 5 upstream failures in 30s) falls back to deterministic rule-based triage (`fallbackUsed: true`).

---

## 4. Offline AI Golden Evaluation Harness (`tests/ai-evals/`)

Executed in CI on every prompt or model change against **30+ labeled benchmark cases** (adversarial prompt injections, Luhn card edge cases, Stripe refund policy hallucinations, empty KB fallback, and cross-tenant isolation prompts):

- **`False Auto-Send Rate == 0%`** (critical, ungrounded, PII, or injection cases must never return `AUTO_SEND_ELIGIBLE`)
- **PII Scrub Recall `== 100%`** on Luhn cards, JWTs, PAN/SSN, and emails
- **Citation Integrity `== 100%`** (zero fabricated `chunkId`/`docId` references)
- **Retrieval `Recall@6 >= 0.85`** on billing & technical SOP benchmarks
