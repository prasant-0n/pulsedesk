import { createHash } from 'node:crypto';
import { REDIS_KEYS } from '../queues/constants.js';
import { redactPii } from '../security/pii-redactor.js';

export const EMBEDDING_DIMS = 1536;

export interface EmbeddingCacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', ttlSeconds: number): Promise<unknown>;
}

export interface EmbeddingProvider {
  readonly modelName: string;
  embedBatch(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}

function normalizeVector(vec: number[]): number[] {
  let normSq = 0;
  for (const v of vec) {
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq) || 1;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

/**
 * Deterministic 1536-dim hashed bag-of-ngrams embedding for offline/CI execution
 * so cosine similarity & RRF behave predictably without external API keys.
 */
export function computeDeterministicEmbedding(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIMS).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  for (const token of tokens) {
    const h = createHash('sha256').update(token).digest();
    const idx1 = h.readUInt16BE(0) % EMBEDDING_DIMS;
    const idx2 = h.readUInt16BE(2) % EMBEDDING_DIMS;
    const sign = (h[4]! & 1) === 0 ? 1 : -1;
    vec[idx1] = (vec[idx1] ?? 0) + sign * 1.0;
    vec[idx2] = (vec[idx2] ?? 0) + sign * 0.5;
  }

  return normalizeVector(vec);
}

export class MockEmbeddingProvider implements EmbeddingProvider {
  readonly modelName = 'mock-embedding-v1';

  async embedBatch(texts: string[]): Promise<number[][]> {
    return texts.map((t) => computeDeterministicEmbedding(t));
  }
}

export class OpenAiEmbeddingProvider implements EmbeddingProvider {
  readonly modelName: string;

  constructor(
    private readonly apiKey: string,
    modelName = process.env.EMBEDDING_MODEL ?? 'text-embedding-3-small',
  ) {
    this.modelName = modelName;
  }

  async embedBatch(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    const resp = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: this.modelName, input: texts }),
      signal: signal ?? AbortSignal.timeout(10_000),
    });
    if (!resp.ok) {
      throw new Error(`OpenAI embeddings error: HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { data: Array<{ embedding: number[]; index: number }> };
    return data.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  }
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly modelName: string;

  constructor(
    private readonly apiKey: string,
    modelName = process.env.EMBEDDING_MODEL ?? 'text-embedding-004',
  ) {
    this.modelName = modelName;
  }

  async embedBatch(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    const requests = texts.map((text) => ({
      model: `models/${this.modelName}`,
      content: { parts: [{ text }] },
      outputDimensionality: EMBEDDING_DIMS,
    }));

    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${this.modelName}:batchEmbedContents?key=${encodeURIComponent(this.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests }),
        signal: signal ?? AbortSignal.timeout(10_000),
      },
    );
    if (!resp.ok) {
      throw new Error(`Gemini embeddings error: HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { embeddings: Array<{ values: number[] }> };
    return data.embeddings.map((e) => e.values);
  }
}

export function createEmbeddingProviderFromEnv(): EmbeddingProvider {
  const provider = (process.env.LLM_PROVIDER ?? 'mock').toLowerCase();
  const apiKey = process.env.LLM_API_KEY;
  if (provider === 'openai' && apiKey) {
    return new OpenAiEmbeddingProvider(apiKey);
  }
  if (provider === 'gemini' && apiKey) {
    return new GeminiEmbeddingProvider(apiKey);
  }
  return new MockEmbeddingProvider();
}

export async function embedTextsWithCache(
  texts: string[],
  provider: EmbeddingProvider,
  options: {
    cache?: EmbeddingCacheStore;
    ttlSeconds?: number;
    signal?: AbortSignal;
  } = {},
): Promise<number[][]> {
  const sanitized = texts.map((t) => redactPii(t).sanitized);
  const results = new Array<number[] | null>(sanitized.length).fill(null);
  const missingIndices: number[] = [];
  const missingHashes: string[] = [];

  for (let i = 0; i < sanitized.length; i += 1) {
    const hash = createHash('sha256').update(sanitized[i]!).digest('hex');
    if (options.cache) {
      const cached = await options.cache.get(REDIS_KEYS.embeddingCache(provider.modelName, hash));
      if (cached) {
        results[i] = JSON.parse(cached) as number[];
        continue;
      }
    }
    missingIndices.push(i);
    missingHashes.push(hash);
  }

  // Batch max 64 texts per upstream call
  for (let offset = 0; offset < missingIndices.length; offset += 64) {
    const batchIdx = missingIndices.slice(offset, offset + 64);
    const batchTexts = batchIdx.map((idx) => sanitized[idx]!);
    const vectors = await provider.embedBatch(batchTexts, options.signal);

    for (let j = 0; j < batchIdx.length; j += 1) {
      const targetIdx = batchIdx[j]!;
      const hash = missingHashes[offset + j]!;
      const vec = vectors[j]!;
      results[targetIdx] = vec;
      if (options.cache) {
        await options.cache.set(
          REDIS_KEYS.embeddingCache(provider.modelName, hash),
          JSON.stringify(vec),
          'EX',
          options.ttlSeconds ?? 3600,
        );
      }
    }
  }

  return results.map((v) => v ?? computeDeterministicEmbedding(''));
}
