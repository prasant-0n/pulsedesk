import mongoose, { Schema, type Model, type InferSchemaType } from 'mongoose';
import { tenantScopePlugin } from './tenant-plugin.js';

const webhookEventSchema = new Schema(
  {
    tenantId: { type: String, required: true },
    source: { type: String, required: true },
    idempotencyKey: { type: String, required: true },
    signatureKeyId: { type: String, required: true },
    payloadHash: { type: String, required: true },
    headers: { type: Schema.Types.Mixed, required: true },
    rawPayload: { type: Schema.Types.Mixed, required: true },
    status: {
      type: String,
      enum: ['QUEUED', 'PROCESSING', 'PROCESSED', 'FAILED_RETRYING', 'DEAD_LETTERED'],
      default: 'QUEUED',
      required: true,
    },
    attemptCount: { type: Number, default: 0, required: true },
    lastError: { type: String },
    traceId: { type: String, required: true },
    receivedAt: { type: Date, default: Date.now, required: true },
    processedAt: { type: Date },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'webhook_events' },
);
webhookEventSchema.plugin(tenantScopePlugin);
webhookEventSchema.index({ tenantId: 1, source: 1, idempotencyKey: 1 }, { unique: true });
webhookEventSchema.index({ tenantId: 1, status: 1, receivedAt: -1 });
webhookEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const kbChunkSchema = new Schema(
  {
    tenantId: { type: String, required: true },
    docId: { type: String, required: true },
    title: { type: String, required: true },
    sectionPath: { type: String, required: true },
    category: { type: String, required: true },
    visibility: { type: String, enum: ['internal', 'public'], default: 'internal', required: true },
    status: {
      type: String,
      enum: ['staging', 'published', 'archived'],
      default: 'staging',
      required: true,
    },
    version: { type: Number, required: true },
    chunkIndex: { type: Number, required: true },
    chunkHash: { type: String, required: true },
    content: { type: String, required: true },
    embedding: { type: [Number], required: true },
    updatedAt: { type: Date, default: Date.now, required: true },
  },
  { collection: 'kb_chunks' },
);
kbChunkSchema.plugin(tenantScopePlugin);
kbChunkSchema.index({ tenantId: 1, status: 1, visibility: 1, category: 1 });
kbChunkSchema.index({ tenantId: 1, docId: 1, version: 1, chunkIndex: 1 });

const aiRunAuditSchema = new Schema(
  {
    tenantId: { type: String, required: true },
    ticketId: { type: String, required: true },
    model: { type: String, required: true },
    promptTokens: { type: Number, required: true },
    completionTokens: { type: Number, required: true },
    costUsd: { type: Number, required: true },
    latencyMs: { type: Number, required: true },
    effectiveConfidence: { type: Number, required: true },
    escalationReason: { type: String, required: true },
    ruleViolations: { type: [String], default: [] },
    createdAt: { type: Date, default: Date.now, required: true },
  },
  { collection: 'ai_run_audits' },
);
aiRunAuditSchema.plugin(tenantScopePlugin);
aiRunAuditSchema.index({ tenantId: 1, ticketId: 1, createdAt: -1 });
aiRunAuditSchema.index({ tenantId: 1, createdAt: -1 });

const auditLogSchema = new Schema(
  {
    tenantId: { type: String, required: true },
    actorType: { type: String, enum: ['USER', 'SYSTEM', 'M2M', 'AI_WORKER'], required: true },
    actorId: { type: String, required: true },
    action: { type: String, required: true },
    resourceType: { type: String, required: true },
    resourceId: { type: String, required: true },
    beforeHash: { type: String },
    afterDiff: { type: Schema.Types.Mixed },
    ipAddress: { type: String },
    userAgent: { type: String },
    correlationId: { type: String, required: true },
    createdAt: { type: Date, default: Date.now, required: true },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'audit_logs' },
);
auditLogSchema.plugin(tenantScopePlugin);
auditLogSchema.index({ tenantId: 1, resourceType: 1, resourceId: 1, createdAt: -1 });
auditLogSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const telemetryEventSchema = new Schema(
  {
    tenantId: { type: String, required: true },
    source: { type: String, required: true },
    service: { type: String, required: true },
    level: { type: String, enum: ['debug', 'info', 'warn', 'error', 'fatal'], required: true },
    latencyMs: { type: Number, required: true },
    statusCode: { type: Number },
    attributes: { type: Schema.Types.Mixed, default: {} },
    createdAt: { type: Date, default: Date.now, required: true },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'telemetry_events' },
);
telemetryEventSchema.plugin(tenantScopePlugin);
telemetryEventSchema.index({ tenantId: 1, createdAt: -1 });
telemetryEventSchema.index({ tenantId: 1, service: 1, createdAt: -1 });
telemetryEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const webhookDeliverySchema = new Schema(
  {
    tenantId: { type: String, required: true },
    endpointId: { type: String, required: true },
    eventType: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
    status: {
      type: String,
      enum: ['QUEUED', 'DELIVERED', 'FAILED_RETRYING', 'DEAD_LETTERED'],
      default: 'QUEUED',
      required: true,
    },
    attemptCount: { type: Number, default: 0, required: true },
    httpStatus: { type: Number },
    lastError: { type: String },
    deliveredAt: { type: Date },
    createdAt: { type: Date, default: Date.now, required: true },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'webhook_deliveries' },
);
webhookDeliverySchema.plugin(tenantScopePlugin);
webhookDeliverySchema.index({ tenantId: 1, status: 1, createdAt: -1 });
webhookDeliverySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type WebhookEventDoc = InferSchemaType<typeof webhookEventSchema>;
export type KbChunkDoc = InferSchemaType<typeof kbChunkSchema>;
export type AiRunAuditDoc = InferSchemaType<typeof aiRunAuditSchema>;
export type AuditLogDoc = InferSchemaType<typeof auditLogSchema>;
export type TelemetryEventDoc = InferSchemaType<typeof telemetryEventSchema>;
export type WebhookDeliveryDoc = InferSchemaType<typeof webhookDeliverySchema>;

export const WebhookEventModel: Model<WebhookEventDoc> =
  (mongoose.models.WebhookEvent as Model<WebhookEventDoc> | undefined) ??
  mongoose.model<WebhookEventDoc>('WebhookEvent', webhookEventSchema);

export const KbChunkModel: Model<KbChunkDoc> =
  (mongoose.models.KbChunk as Model<KbChunkDoc> | undefined) ??
  mongoose.model<KbChunkDoc>('KbChunk', kbChunkSchema);

export const AiRunAuditModel: Model<AiRunAuditDoc> =
  (mongoose.models.AiRunAudit as Model<AiRunAuditDoc> | undefined) ??
  mongoose.model<AiRunAuditDoc>('AiRunAudit', aiRunAuditSchema);

export const AuditLogModel: Model<AuditLogDoc> =
  (mongoose.models.AuditLog as Model<AuditLogDoc> | undefined) ??
  mongoose.model<AuditLogDoc>('AuditLog', auditLogSchema);

export const TelemetryEventModel: Model<TelemetryEventDoc> =
  (mongoose.models.TelemetryEvent as Model<TelemetryEventDoc> | undefined) ??
  mongoose.model<TelemetryEventDoc>('TelemetryEvent', telemetryEventSchema);

export const WebhookDeliveryModel: Model<WebhookDeliveryDoc> =
  (mongoose.models.WebhookDelivery as Model<WebhookDeliveryDoc> | undefined) ??
  mongoose.model<WebhookDeliveryDoc>('WebhookDelivery', webhookDeliverySchema);

export async function connectMongo(uri: string): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }
  return mongoose.connect(uri);
}

export async function disconnectMongo(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
