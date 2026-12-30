import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z } from './zod.js';
import {
  AuditLogsQuerySchema,
  LoginDtoSchema,
  LogoutDtoSchema,
  OauthTokenDtoSchema,
  UpdateMemberRoleDtoSchema,
} from './schemas/auth.js';
import { ProblemDetailsSchema } from './schemas/problem-details.js';
import { IngestTelemetryDtoSchema, TelemetryOverviewQuerySchema } from './schemas/telemetry.js';
import {
  CreateTicketDtoSchema,
  ListTicketsQuerySchema,
  UpdateTicketDtoSchema,
} from './schemas/tickets.js';
import { TriageDecisionSchema } from './schemas/triage.js';
import { CreateWebhookEndpointDtoSchema, WebhookSourceSchema } from './schemas/webhooks.js';
import { CreateKbDocumentDtoSchema, KbSearchDebugDtoSchema } from './ai/chunker.js';

export function buildOpenApiDocument(): Record<string, unknown> {
  const registry = new OpenAPIRegistry();

  registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });

  registry.register('ProblemDetails', ProblemDetailsSchema);
  registry.register('TriageDecision', TriageDecisionSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/v1/health/ready',
    summary: 'Readiness probe for PostgreSQL, MongoDB, and Redis',
    responses: {
      200: { description: 'All dependencies ready' },
      503: { description: 'One or more dependencies unavailable' },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/login',
    summary: 'Email + Argon2id password login with HttpOnly refresh cookie',
    request: {
      body: { content: { 'application/json': { schema: LoginDtoSchema } } },
    },
    responses: {
      200: { description: 'Authenticated session' },
      401: {
        description: 'Invalid credentials',
        content: { 'application/problem+json': { schema: ProblemDetailsSchema } },
      },
      429: { description: 'Login rate limit exceeded' },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/demo-login',
    summary: 'One-click zero-signup fintech-ops-demo sandbox session',
    responses: { 200: { description: 'Restricted 15m AGENT token' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/refresh',
    summary: 'Rotate refresh cookie with family reuse detection',
    responses: {
      200: { description: 'Rotated access token' },
      401: { description: 'Token reuse detected' },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/logout',
    security: [{ bearerAuth: [] }],
    summary: 'Revoke current or all user session families',
    request: { body: { content: { 'application/json': { schema: LogoutDtoSchema } } } },
    responses: { 204: { description: 'Logged out' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/oauth/token',
    summary: 'OAuth2 M2M client_credentials token exchange',
    request: { body: { content: { 'application/json': { schema: OauthTokenDtoSchema } } } },
    responses: {
      200: { description: 'M2M Bearer token' },
      403: { description: 'Insufficient scope' },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/tickets',
    security: [{ bearerAuth: [] }],
    summary: 'List tenant tickets with keyset cursor and updatedAfter sync',
    request: { query: ListTicketsQuerySchema },
    responses: { 200: { description: 'Paginated tickets' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/tickets',
    security: [{ bearerAuth: [] }],
    summary: 'Create tenant ticket with Idempotency-Key deduplication',
    request: { body: { content: { 'application/json': { schema: CreateTicketDtoSchema } } } },
    responses: {
      201: { description: 'Ticket created' },
      409: { description: 'Idempotency conflict' },
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/tickets/{id}',
    security: [{ bearerAuth: [] }],
    summary: 'Update ticket state/assignee/priority with If-Match optimistic locking',
    request: {
      params: z.object({ id: z.string().uuid() }),
      body: { content: { 'application/json': { schema: UpdateTicketDtoSchema } } },
    },
    responses: {
      200: { description: 'Updated ticket' },
      409: { description: 'Version conflict' },
      422: { description: 'Invalid state transition' },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/telemetry/overview',
    security: [{ bearerAuth: [] }],
    summary: 'Aggregate latency, error budget, SLA risk, and AI deflection KPIs',
    request: { query: TelemetryOverviewQuerySchema },
    responses: { 200: { description: 'Telemetry overview' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/telemetry/events',
    security: [{ bearerAuth: [] }],
    summary: 'Ingest service telemetry events (USER or M2M telemetry:ingest)',
    request: { body: { content: { 'application/json': { schema: IngestTelemetryDtoSchema } } } },
    responses: { 202: { description: 'Accepted telemetry batch' } },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/members/{userId}/role',
    security: [{ bearerAuth: [] }],
    summary: 'Update member RBAC role and invalidate Redis cache',
    request: {
      params: z.object({ userId: z.string().uuid() }),
      body: { content: { 'application/json': { schema: UpdateMemberRoleDtoSchema } } },
    },
    responses: { 200: { description: 'Updated membership' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/audit-logs',
    security: [{ bearerAuth: [] }],
    summary: 'List immutable tenant audit logs',
    request: { query: AuditLogsQuerySchema },
    responses: { 200: { description: 'Paginated audit logs' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/webhooks/inbound/{source}',
    summary: 'Pre-parse HMAC-SHA256 inbound webhook ingress (256kb limit)',
    request: { params: z.object({ source: WebhookSourceSchema }) },
    responses: {
      202: { description: 'Webhook queued for async normalization' },
      200: { description: 'Deduplicated retry' },
      401: { description: 'Invalid HMAC signature' },
      413: { description: 'Payload exceeds 256kb limit' },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/webhooks',
    security: [{ bearerAuth: [] }],
    summary: 'List tenant outbound webhook endpoints (secrets masked)',
    responses: { 200: { description: 'Paginated webhook endpoints' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/webhooks',
    security: [{ bearerAuth: [] }],
    summary: 'Register SSRF-validated outbound HTTPS webhook endpoint',
    request: {
      body: { content: { 'application/json': { schema: CreateWebhookEndpointDtoSchema } } },
    },
    responses: {
      201: { description: 'Created endpoint with one-time signing secret' },
      422: { description: 'SSRF blocked' },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/webhooks/deliveries/{id}/replay',
    security: [{ bearerAuth: [] }],
    summary: 'Replay a DEAD_LETTERED webhook delivery',
    request: { params: z.object({ id: z.string() }) },
    responses: { 202: { description: 'Delivery re-enqueued' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/kb/documents',
    security: [{ bearerAuth: [] }],
    summary: 'Upload Markdown/runbook KB document for async atomic chunking & indexing',
    request: { body: { content: { 'application/json': { schema: CreateKbDocumentDtoSchema } } } },
    responses: { 202: { description: 'Indexing job queued' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/kb/documents',
    security: [{ bearerAuth: [] }],
    summary: 'List published KB documents for tenant',
    responses: { 200: { description: 'Published KB documents' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/kb/search-debug',
    security: [{ bearerAuth: [] }],
    summary: 'Inspect hybrid Vector + BM25 RRF retrieval scores',
    request: { body: { content: { 'application/json': { schema: KbSearchDebugDtoSchema } } } },
    responses: { 200: { description: 'Top matched chunks with RRF scores' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/tenants/{tenantId}/tickets/{ticketId}/ai-triage/stream',
    security: [{ bearerAuth: [] }],
    summary: 'Stream real-time SSE AI Triage Copilot stages, tokens, and validated decision',
    request: { params: z.object({ tenantId: z.string().uuid(), ticketId: z.string().uuid() }) },
    responses: { 200: { description: 'text/event-stream SSE frames' } },
  });

  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'PulseDesk AI API',
      version: '1.0.0',
      description: 'Multi-tenant AI Support, Knowledge Triage & Telemetry Operations API',
    },
    servers: [{ url: '/', description: 'PulseDesk AI API' }],
  }) as unknown as Record<string, unknown>;
}
