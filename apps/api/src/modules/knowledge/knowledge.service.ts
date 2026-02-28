import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { KbChunkModel, connectMongo } from '@pulsedesk/db';
import {
  type CreateKbDocumentDto,
  type KbChunkCandidate,
  type KbSearchDebugDto,
  QUEUE_NAMES,
  type RetrievedChunk,
  createEmbeddingProviderFromEnv,
  embedTextsWithCache,
  fuseHybridRrf,
} from '@pulsedesk/shared';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { AuditService } from '../../infra/audit.service.js';
import { REDIS_TOKEN } from '../../infra/infra.module.js';
import type { AuthenticatedPrincipal } from '../auth/auth.guards.js';

@Injectable()
export class KnowledgeService implements OnModuleDestroy {
  private readonly kbQueue: Queue;

  constructor(
    @Inject(REDIS_TOKEN) private readonly redis: Redis,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {
    this.kbQueue = new Queue(QUEUE_NAMES.KB_INDEXING, { connection: this.redis });
  }

  async enqueueDocumentIndex(
    principal: AuthenticatedPrincipal,
    dto: CreateKbDocumentDto,
    correlationId: string,
  ) {
    const documentId = dto.docId ?? `doc_${randomUUID().slice(0, 12)}`;
    await this.kbQueue.add(
      'index-kb-document',
      {
        tenantId: principal.tenantId,
        docId: documentId,
        title: dto.title,
        category: dto.category,
        visibility: dto.visibility,
        content: dto.content,
        correlationId,
      },
      {
        jobId: `kb:${principal.tenantId}:${documentId}:${Date.now()}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
      },
    );

    await this.audit.record({
      tenantId: principal.tenantId,
      actorType: principal.actorType,
      actorId: principal.userId,
      action: 'kb.document_index_requested',
      resourceType: 'kb_document',
      resourceId: documentId,
      afterDiff: { title: dto.title, category: dto.category, visibility: dto.visibility },
      correlationId,
    });

    return { documentId, status: 'INDEXING' as const };
  }

  async listDocuments(tenantId: string) {
    const uri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
    await connectMongo(uri);

    const chunks = await KbChunkModel.find({ tenantId, status: 'published' })
      .select({ docId: 1, title: 1, category: 1, visibility: 1, version: 1, updatedAt: 1 })
      .lean();

    const byDoc = new Map<
      string,
      {
        docId: string;
        title: string;
        category: string;
        visibility: string;
        version: number;
        chunkCount: number;
        updatedAt: Date;
      }
    >();

    for (const chunk of chunks) {
      const existing = byDoc.get(chunk.docId);
      if (existing) {
        existing.chunkCount += 1;
        if (chunk.updatedAt > existing.updatedAt) {
          existing.updatedAt = chunk.updatedAt;
        }
      } else {
        byDoc.set(chunk.docId, {
          docId: chunk.docId,
          title: chunk.title,
          category: chunk.category,
          visibility: chunk.visibility,
          version: chunk.version,
          chunkCount: 1,
          updatedAt: chunk.updatedAt,
        });
      }
    }

    return { items: Array.from(byDoc.values()) };
  }

  async retrieveHybrid(
    tenantId: string,
    query: KbSearchDebugDto,
    signal?: AbortSignal,
  ): Promise<RetrievedChunk[]> {
    const uri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
    await connectMongo(uri);

    const embedder = createEmbeddingProviderFromEnv();
    const [queryEmbedding] = await embedTextsWithCache([query.query], embedder, {
      cache: this.redis,
      ttlSeconds: 3600,
      signal,
    });

    const filter: Record<string, unknown> = { tenantId, status: 'published' };
    if (query.category) filter.category = query.category;
    if (query.visibility) filter.visibility = query.visibility;

    if (process.env.MONGODB_ATLAS_SEARCH_ENABLED === 'true') {
      // Production Atlas Search parallel $vectorSearch + $search BM25 pre-filtered by tenantId
      const preFilter: Record<string, unknown> = { tenantId, status: 'published' };
      if (query.category) preFilter.category = query.category;
      if (query.visibility) preFilter.visibility = query.visibility;

      const [vecDocs, kwDocs] = await Promise.all([
        KbChunkModel.aggregate([
          {
            $vectorSearch: {
              index: 'kb_vector_idx',
              path: 'embedding',
              queryVector: queryEmbedding ?? [],
              numCandidates: 120,
              limit: 20,
              filter: preFilter,
            },
          },
        ]),
        KbChunkModel.aggregate([
          {
            $search: {
              index: 'kb_bm25_idx',
              compound: {
                must: [{ text: { query: query.query, path: ['title', 'sectionPath', 'content'] } }],
                filter: [
                  { equals: { path: 'tenantId', value: tenantId } },
                  { equals: { path: 'status', value: 'published' } },
                ],
              },
            },
          },
          { $limit: 20 },
        ]),
      ]);

      const mergedMap = new Map<string, KbChunkCandidate>();
      for (const d of [...vecDocs, ...kwDocs]) {
        const id = String(d._id);
        if (!mergedMap.has(id)) {
          mergedMap.set(id, {
            chunkId: id,
            docId: String(d.docId),
            title: String(d.title),
            sectionPath: String(d.sectionPath),
            category: String(d.category),
            visibility: String(d.visibility),
            content: String(d.content),
            embedding: (d.embedding as number[]) ?? [],
          });
        }
      }

      return fuseHybridRrf({
        query: query.query,
        queryEmbedding: queryEmbedding ?? [],
        candidates: Array.from(mergedMap.values()),
        limit: query.limit,
      });
    }

    const docs = await KbChunkModel.find(filter).limit(500).lean();
    const candidates: KbChunkCandidate[] = docs.map((d) => ({
      chunkId: String(d._id),
      docId: d.docId,
      title: d.title,
      sectionPath: d.sectionPath,
      category: d.category,
      visibility: d.visibility,
      content: d.content,
      embedding: d.embedding,
    }));

    return fuseHybridRrf({
      query: query.query,
      queryEmbedding: queryEmbedding ?? [],
      candidates,
      limit: query.limit,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.kbQueue.close();
  }
}
