# PulseDesk AI — Recruiter Conversion, Demo Sandbox & Portfolio Launch Spec

**Objective:** Convert architectural depth into **recruiter inbound calls and shortlists** across Naukri, Instahyre, and direct hiring-manager outreach once the codebase is built and hosted.

---

## 1. Zero-Friction Hosted Demo Sandbox (15-Second Recruiter Hook)

Hiring managers and technical recruiters spend **< 15 seconds** evaluating a portfolio URL; any mandatory signup or OAuth wall causes immediate drop-off.

- **One-Click Sandbox Login (`POST /api/v1/auth/demo-login`):**
  - Pre-seeds an isolated read/write demo tenant (`slug: "fintech-ops-demo"`) populated with realistic **Stripe payment-dispute & SLA refund webhook incidents**, a 12-article billing/API Knowledge Base, and sample telemetry spikes.
  - Issues a restricted `AGENT`-scoped demo session (`15 min TTL`, daily demo reset via worker cron, strict demo AI token cap, destructive tenant/SSO settings disabled).
- **Live Interactive Walkthrough Actions Visible Immediately:**
  1. Click **"Simulate Payment Webhook Burst"** -> triggers signed `HMAC-SHA256` dispute event -> shows live `ticket:created` arrive via Socket.io without refreshing.
  2. Click **"Run AI Triage Copilot"** -> streams SSE grounded draft with `[doc_sla_2026]` citations, automatic `[REDACTED_CARD]` PII scrubbing proof, and deterministic escalation badge if confidence `< 0.72`.
  3. Click **"Inspect Pipeline & Swagger"** -> links directly to `/t/fintech-ops-demo/ops` (BullMQ queue depths + DLQ replay button) and `/api/v1/docs` (interactive OpenAPI 3.1 UI).

---

## 2. Truthful Naukri, GitHub & Resume Integration Plan _(Post-Build)_

> **Integrity Rule:** Never add `PulseDesk AI`, `MongoDB`, `Socket.io`, or `LLM/RAG` to your Naukri profile or resume until the repository and live deployment are actually built and verified running.

### A. Naukri Profile Skills Unlocked Once Built

- **Add to Key Skills & IT Skills:** `MongoDB`, `Mongoose`, `Socket.io`, `WebSockets`, `GenAI / LLM Integration`, `RAG`, `MERN Stack`, `NestJS` (matching `40.2%` MongoDB, `30.8%` Backend GenAI, `20.1%` Real-Time demand in the Dec 2026 scan).

### B. Naukri Profile Project Entry (`<= 1,000` chars ATS-Optimized Copy)

> **Title:** `PulseDesk AI — Multi-Tenant Real-Time AI Support & Telemetry SaaS`  
> **Copy (~780 chars):**  
> Engineered a production multi-tenant B2B triage & telemetry platform using NestJS, TypeScript, Next.js, PostgreSQL (RLS + Prisma), MongoDB Atlas (Vector + BM25 Search), Redis/BullMQ, and Socket.io. Built raw-body HMAC-SHA256 payment/CRM webhook ingestion with dual-layer idempotency, SSRF-safe outbound dispatch, and Dead-Letter Queue replay. Implemented a pure TypeScript RAG pipeline with Luhn PII/card redaction, Reciprocal Rank Fusion, Zod structured LLM output control, confidence-threshold auto-escalation, and SSE streaming. Secured via RS256 JWT rotation with refresh-family reuse detection, OIDC PKCE, and PostgreSQL RLS; verified with Vitest + Testcontainers concurrency/isolation suites and Docker CI/CD.

### C. Resume Bullet Compression Strategy (Preserve `92/100` & `<= 3,000` Chars Rule)

- **Constraint Verified Earlier:** Naukri's Resume Analyser docks `PAGE_CHARS` above `3,000` normalized characters on 1 page.
- **Swap Rule Once Built:** Replace 1 overlapping `Enterprise ERP Backend` / `Operations SaaS` bullet or condense existing project descriptions so adding `PulseDesk AI` keeps **1 page A4**, **`0` negatives**, approved action verbs (`Engineered`, `Designed`, `Implemented`, `Executed`), and **`<= 2,970` chars** (`92+` score preserved).

---

## 3. Direct Hiring-Manager Outreach Hook (Post-Build)

> _"Hi [Name] — Saw your [Node.js Backend / Fullstack] opening at [Company]. Built **PulseDesk AI** (NestJS, TypeScript, PostgreSQL RLS, MongoDB Vector+BM25, Redis/BullMQ, Socket.io, Next.js) handling HMAC webhook ingestion, PII-scrubbed TypeScript RAG with Zod LLM output control, and multi-tenant SLA alerts. Live 1-click sandbox + Swagger: `[live-url]`. 3.3 YOE at MARAX Technologies, 15 days notice — open for a quick technical chat?"_
