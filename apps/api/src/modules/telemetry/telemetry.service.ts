import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  AiRunAuditModel,
  type PrismaClient,
  TelemetryEventModel,
  connectMongo,
  withTenantTransaction,
} from '@pulsedesk/db';
import {
  type IngestTelemetryDto,
  type TelemetryEventItem,
  type TelemetryOverviewQuery,
  redactPii,
} from '@pulsedesk/shared';
import { PRISMA_TOKEN } from '../../infra/infra.module.js';

const WINDOW_MS: Record<'1h' | '24h' | '7d', number> = {
  '1h': 3_600_000,
  '24h': 86_400_000,
  '7d': 7 * 86_400_000,
};

@Injectable()
export class TelemetryService {
  constructor(@Inject(PRISMA_TOKEN) private readonly prisma: PrismaClient) {}

  async ingest(tenantId: string, dto: IngestTelemetryDto) {
    const uri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
    await connectMongo(uri);

    const items: TelemetryEventItem[] = 'events' in dto ? dto.events : [dto];
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 86_400_000);

    const docs = items.map((item) => ({
      tenantId,
      source: item.source,
      service: item.service,
      level: item.level,
      latencyMs: item.latencyMs,
      statusCode: item.statusCode,
      attributes: JSON.parse(redactPii(JSON.stringify(item.attributes)).sanitized) as Record<
        string,
        unknown
      >,
      createdAt: now,
      expiresAt,
    }));

    await TelemetryEventModel.insertMany(docs);
    return { accepted: docs.length, batchId: `tel_${randomUUID()}` };
  }

  async overview(tenantId: string, query: TelemetryOverviewQuery) {
    const uri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
    await connectMongo(uri);

    const since = new Date(Date.now() - WINDOW_MS[query.window ?? '24h']);

    const [events, aiAudits, ticketStats] = await Promise.all([
      TelemetryEventModel.find({ tenantId, createdAt: { $gte: since } })
        .sort({ createdAt: 1 })
        .limit(2000)
        .lean(),
      AiRunAuditModel.find({ tenantId, createdAt: { $gte: since } }).lean(),
      withTenantTransaction(this.prisma, tenantId, async (tx) => {
        const [totalOpen, slaBreached, autoEligible, escalated] = await Promise.all([
          tx.ticket.count({ where: { tenantId, status: { not: 'RESOLVED' } } }),
          tx.ticket.count({ where: { tenantId, slaBreached: true } }),
          tx.ticket.count({ where: { tenantId, status: 'AUTO_SEND_ELIGIBLE' } }),
          tx.ticket.count({ where: { tenantId, status: 'ESCALATED_TO_HUMAN' } }),
        ]);
        return { totalOpen, slaBreached, autoEligible, escalated };
      }),
    ]);

    const latencies = events.map((e) => e.latencyMs).sort((a, b) => a - b);
    const p50 = latencies.length > 0 ? (latencies[Math.floor(latencies.length * 0.5)] ?? 0) : 0;
    const p95 = latencies.length > 0 ? (latencies[Math.floor(latencies.length * 0.95)] ?? 0) : 0;
    const errorCount = events.filter((e) => e.level === 'error' || e.level === 'fatal').length;
    const errorRate = events.length > 0 ? Number((errorCount / events.length).toFixed(4)) : 0;

    return {
      window: query.window ?? '24h',
      kpis: {
        totalEvents: events.length,
        p50LatencyMs: Math.round(p50),
        p95LatencyMs: Math.round(p95),
        errorRate,
      },
      slaRisk: {
        openTickets: ticketStats.totalOpen,
        breachedTickets: ticketStats.slaBreached,
      },
      aiDeflection: {
        totalRuns: aiAudits.length,
        autoSendEligible: ticketStats.autoEligible,
        escalated: ticketStats.escalated,
      },
      series: events.slice(-40).map((e) => ({
        timestamp: e.createdAt,
        service: e.service,
        latencyMs: e.latencyMs,
        level: e.level,
      })),
    };
  }
}
