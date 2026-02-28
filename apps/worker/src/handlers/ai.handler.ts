import {
  AiRunAuditModel,
  AuditLogModel,
  KbChunkModel,
  connectMongo,
  getPrismaClient,
  withTenantTransaction,
} from '@pulsedesk/db';
import {
  type KbChunkCandidate,
  REDIS_KEYS,
  SOCKET_ROOMS,
  chunkMarkdownDocument,
  createEmbeddingProviderFromEnv,
  embedTextsWithCache,
  fuseHybridRrf,
  runTriagePipeline,
} from '@pulsedesk/shared';
import type { Emitter } from '@socket.io/redis-emitter';
import type { Job, Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export interface KbIndexingJobData {
  tenantId: string;
  docId: string;
  title: string;
  category: string;
  visibility: 'internal' | 'public';
  content: string;
  correlationId: string;
}

export interface AiTriageJobData {
  tenantId: string;
  ticketId: string;
  hasSensitivePaymentData?: boolean;
  correlationId: string;
}

export interface NotificationDispatchJobData {
  tenantId: string;
  ticketId: string;
  draftReply: string;
  correlationId: string;
}

export async function handleKbIndexing(job: Job<KbIndexingJobData>, redis: Redis) {
  const { tenantId, docId, title, category, visibility, content } = job.data;
  const mongoUri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
  await connectMongo(mongoUri);

  const existingPublished = await KbChunkModel.find({
    tenantId,
    docId,
    status: 'published',
  })
    .select({ version: 1, chunkHash: 1, embedding: 1 })
    .lean();

  const currentVersion = existingPublished.reduce((max, c) => Math.max(max, c.version), 0);
  const nextVersion = currentVersion + 1;
  const existingHashMap = new Map(existingPublished.map((c) => [c.chunkHash, c.embedding]));

  const chunks = chunkMarkdownDocument({ tenantId, docId, title, content });
  const embedder = createEmbeddingProviderFromEnv();

  const toEmbedIdx: number[] = [];
  const toEmbedTexts: string[] = [];
  const embeddings: number[][] = new Array(chunks.length);

  for (let i = 0; i < chunks.length; i += 1) {
    const existingEmb = existingHashMap.get(chunks[i]!.chunkHash);
    if (existingEmb && existingEmb.length > 0) {
      embeddings[i] = existingEmb;
    } else {
      toEmbedIdx.push(i);
      toEmbedTexts.push(chunks[i]!.content);
    }
  }

  if (toEmbedTexts.length > 0) {
    const computed = await embedTextsWithCache(toEmbedTexts, embedder, {
      cache: redis,
      ttlSeconds: 7 * 86_400,
    });
    toEmbedIdx.forEach((idx, j) => {
      embeddings[idx] = computed[j]!;
    });
  }

  // Write new chunks as 'staging' first
  if (chunks.length > 0) {
    await KbChunkModel.insertMany(
      chunks.map((chunk, i) => ({
        tenantId,
        docId,
        title,
        sectionPath: chunk.sectionPath,
        category,
        visibility,
        status: 'staging',
        version: nextVersion,
        chunkIndex: chunk.chunkIndex,
        chunkHash: chunk.chunkHash,
        content: chunk.content,
        embedding: embeddings[i] ?? [],
        updatedAt: new Date(),
      })),
    );
  }

  // Atomic version swap: archive old published -> publish staging
  await KbChunkModel.updateMany(
    { tenantId, docId, status: 'published' },
    { $set: { status: 'archived', updatedAt: new Date() } },
  );
  await KbChunkModel.updateMany(
    { tenantId, docId, version: nextVersion, status: 'staging' },
    { $set: { status: 'published', updatedAt: new Date() } },
  );
  await KbChunkModel.deleteMany({ tenantId, docId, status: 'archived' });

  return { docId, version: nextVersion, chunksIndexed: chunks.length };
}

export async function handleAiTriage(
  job: Job<AiTriageJobData>,
  deps: { redis: Redis; emitter: Emitter; notificationQueue: Queue },
) {
  const { tenantId, ticketId, correlationId } = job.data;
  const mongoUri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
  await connectMongo(mongoUri);

  const prisma = getPrismaClient();
  const { tenant, ticket } = await withTenantTransaction(prisma, tenantId, async (tx) => {
    const [t, tkt] = await Promise.all([
      tx.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
      tx.ticket.findFirst({ where: { id: ticketId, tenantId } }),
    ]);
    return { tenant: t, ticket: tkt };
  });

  if (!ticket || ticket.status === 'RESOLVED') {
    return { skipped: true };
  }

  const todayKey = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const quotaKey = REDIS_KEYS.aiDailyTokens(tenantId, todayKey);
  const usedTokens = Number((await deps.redis.get(quotaKey)) ?? '0');

  if (usedTokens >= tenant.aiTokenBudgetDaily) {
    const escalated = await withTenantTransaction(prisma, tenantId, (tx) =>
      tx.ticket.update({
        where: { id: ticketId },
        data: { status: 'ESCALATED_TO_HUMAN', version: { increment: 1 } },
      }),
    );
    deps.emitter.to(SOCKET_ROOMS.triage(tenantId)).emit('ticket:escalated', {
      ticket: escalated,
      escalationReason: 'AI_QUOTA_EXHAUSTED',
    });
    return { escalated: 'AI_QUOTA_EXHAUSTED' };
  }

  const embedder = createEmbeddingProviderFromEnv();
  const [queryEmbedding] = await embedTextsWithCache(
    [`${ticket.title}\n${ticket.bodySanitized}`],
    embedder,
    { cache: deps.redis, ttlSeconds: 3600 },
  );

  const kbDocs = await KbChunkModel.find({ tenantId, status: 'published' }).limit(500).lean();
  const candidates: KbChunkCandidate[] = kbDocs.map((d) => ({
    chunkId: String(d._id),
    docId: d.docId,
    title: d.title,
    sectionPath: d.sectionPath,
    category: d.category,
    visibility: d.visibility,
    content: d.content,
    embedding: d.embedding,
  }));

  const retrievedChunks = fuseHybridRrf({
    query: `${ticket.title}\n${ticket.bodySanitized}`,
    queryEmbedding: queryEmbedding ?? [],
    candidates,
    limit: 6,
  });

  const result = await runTriagePipeline({
    ticketTitle: ticket.title,
    ticketBody: ticket.bodySanitized,
    retrievedChunks,
    tenantAutoReplyEnabled: tenant.autoReplyEnabled,
  });

  const totalTokens = result.usage.promptTokens + result.usage.completionTokens;
  const newTotal = await deps.redis.incrby(quotaKey, totalTokens);
  if (newTotal === totalTokens) {
    await deps.redis.expire(quotaKey, 86_400);
  }

  await AiRunAuditModel.create({
    tenantId,
    ticketId: ticket.id,
    model: result.usage.model,
    promptTokens: result.usage.promptTokens,
    completionTokens: result.usage.completionTokens,
    costUsd: result.usage.costUsd,
    latencyMs: result.usage.latencyMs,
    effectiveConfidence: result.outcome.effectiveConfidence,
    escalationReason: result.outcome.escalationReason,
    ruleViolations: result.ruleViolations,
    createdAt: new Date(),
  });

  const updatedTicket = await withTenantTransaction(prisma, tenantId, (tx) =>
    tx.ticket.update({
      where: { id: ticket.id },
      data: {
        status: result.outcome.status,
        aiConfidence: result.outcome.effectiveConfidence,
        category: result.decision?.category ?? ticket.category,
        severity: result.decision?.priority ?? ticket.severity,
        version: { increment: 1 },
      },
    }),
  );

  if (result.outcome.status === 'ESCALATED_TO_HUMAN') {
    deps.emitter.to(SOCKET_ROOMS.triage(tenantId)).emit('ticket:escalated', {
      ticket: updatedTicket,
      escalationReason: result.outcome.escalationReason,
    });
  } else {
    deps.emitter.to(SOCKET_ROOMS.triage(tenantId)).emit('ticket:triaged', {
      ticket: updatedTicket,
      decision: result.decision,
      effectiveConfidence: result.outcome.effectiveConfidence,
    });

    if (result.outcome.status === 'AUTO_SEND_ELIGIBLE' && result.decision) {
      await deps.notificationQueue.add(
        'send-auto-reply',
        {
          tenantId,
          ticketId: ticket.id,
          draftReply: result.decision.draftReply,
          correlationId,
        },
        { jobId: `notify:${ticket.id}:v${updatedTicket.version}` },
      );
    }
  }

  return {
    ticketId: ticket.id,
    status: result.outcome.status,
    effectiveConfidence: result.outcome.effectiveConfidence,
  };
}

export async function handleNotificationDispatch(
  job: Job<NotificationDispatchJobData>,
  emitter: Emitter,
) {
  const { tenantId, ticketId, draftReply, correlationId } = job.data;
  const mongoUri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
  await connectMongo(mongoUri);

  const prisma = getPrismaClient();
  const updated = await withTenantTransaction(prisma, tenantId, async (tx) => {
    const ticket = await tx.ticket.findFirst({ where: { id: ticketId, tenantId } });
    if (!ticket || ticket.status !== 'AUTO_SEND_ELIGIBLE') {
      return null;
    }

    return tx.ticket.update({
      where: { id: ticketId },
      data: {
        status: 'RESOLVED',
        firstRespondedAt: ticket.firstRespondedAt ?? new Date(),
        version: { increment: 1 },
      },
    });
  });

  if (!updated) {
    return { skipped: true };
  }

  await AuditLogModel.create({
    tenantId,
    actorType: 'AI_WORKER',
    actorId: 'notification-dispatch',
    action: 'ticket.auto_replied',
    resourceType: 'ticket',
    resourceId: ticketId,
    afterDiff: { replyLength: draftReply.length },
    correlationId,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 90 * 86_400_000),
  });

  emitter.to(SOCKET_ROOMS.triage(tenantId)).emit('ticket:updated', {
    ticket: updated,
    correlationId,
  });

  return { dispatched: true, ticketId };
}
