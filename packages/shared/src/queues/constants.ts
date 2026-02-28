export const QUEUE_NAMES = {
  WEBHOOK_INGEST: 'webhook-ingest',
  AI_TRIAGE: 'ai-triage',
  KB_INDEXING: 'kb-indexing',
  NOTIFICATION_DISPATCH: 'notification-dispatch',
  WEBHOOK_DISPATCH: 'webhook-dispatch',
  SLA_MONITOR: 'sla-monitor',
  TENANT_ERASURE: 'tenant-erasure',
  WEBHOOK_DLQ: 'webhook-dlq',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const REDIS_KEYS = {
  idempotency: (tenantId: string, source: string, key: string) =>
    `pd:t:${tenantId}:idem:${source}:${key}`,
  rateLimit: (tenantId: string, source: string) => `pd:t:${tenantId}:rl:${source}`,
  tenantConfig: (tenantId: string) => `pd:t:${tenantId}:cfg`,
  rbacCache: (tenantId: string, userId: string) => `pd:t:${tenantId}:rbac:${userId}`,
  ticketPresence: (tenantId: string, ticketId: string) => `pd:t:${tenantId}:presence:${ticketId}`,
  aiDailyTokens: (tenantId: string, yyyymmdd: string) => `pd:t:${tenantId}:ai_tokens:${yyyymmdd}`,
  embeddingCache: (model: string, sha256: string) => `pd:emb:v1:${model}:${sha256}`,
} as const;

export const SOCKET_ROOMS = {
  triage: (tenantId: string) => `tenant:${tenantId}:triage`,
  slaAlerts: (tenantId: string) => `tenant:${tenantId}:sla-alerts`,
  ticket: (tenantId: string, ticketId: string) => `tenant:${tenantId}:ticket:${ticketId}`,
  agent: (tenantId: string, userId: string) => `tenant:${tenantId}:agent:${userId}`,
} as const;
