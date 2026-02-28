import { Injectable } from '@nestjs/common';
import { AuditLogModel, connectMongo } from '@pulsedesk/db';
import { redactPii } from '@pulsedesk/shared';

export interface RecordAuditInput {
  tenantId: string;
  actorType: 'USER' | 'SYSTEM' | 'M2M' | 'AI_WORKER';
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  beforeHash?: string;
  afterDiff?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
  correlationId: string;
  retentionDays?: number;
}

@Injectable()
export class AuditService {
  async record(input: RecordAuditInput): Promise<void> {
    const uri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
    await connectMongo(uri);

    const sanitizedDiff = input.afterDiff
      ? (JSON.parse(redactPii(JSON.stringify(input.afterDiff)).sanitized) as Record<
          string,
          unknown
        >)
      : undefined;

    const retentionDays = input.retentionDays ?? 90;
    const expiresAt = new Date(Date.now() + retentionDays * 86_400_000);

    await AuditLogModel.create({
      tenantId: input.tenantId,
      actorType: input.actorType,
      actorId: input.actorId,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      beforeHash: input.beforeHash,
      afterDiff: sanitizedDiff,
      ipAddress: input.ipAddress ? redactPii(input.ipAddress).sanitized : undefined,
      userAgent: input.userAgent?.slice(0, 256),
      correlationId: input.correlationId,
      createdAt: new Date(),
      expiresAt,
    });
  }
}
