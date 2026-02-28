export interface KbChunkCandidate {
  chunkId: string;
  docId: string;
  title: string;
  sectionPath: string;
  category: string;
  visibility: string;
  content: string;
  embedding: number[];
}

export interface RetrievedChunk {
  chunkId: string;
  docId: string;
  title: string;
  sectionPath: string;
  category: string;
  content: string;
  vectorScore: number;
  bm25Score: number;
  rrfScore: number;
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return Math.max(0, Math.min(1, dot / (Math.sqrt(normA) * Math.sqrt(normB))));
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

/**
 * Computes BM25-style keyword relevance over title (3x), sectionPath (2x), and content (1x).
 */
export function computeBm25Score(query: string, chunk: KbChunkCandidate, avgDocLen = 180): number {
  const qTerms = Array.from(new Set(tokenize(query)));
  if (qTerms.length === 0) return 0;

  const titleTokens = tokenize(chunk.title);
  const sectionTokens = tokenize(chunk.sectionPath);
  const contentTokens = tokenize(chunk.content);

  const weightedFreq = new Map<string, number>();
  for (const t of titleTokens) weightedFreq.set(t, (weightedFreq.get(t) ?? 0) + 3);
  for (const t of sectionTokens) weightedFreq.set(t, (weightedFreq.get(t) ?? 0) + 2);
  for (const t of contentTokens) weightedFreq.set(t, (weightedFreq.get(t) ?? 0) + 1);

  const docLen = Math.max(1, contentTokens.length);
  const k1 = 1.5;
  const b = 0.75;
  let score = 0;

  for (const term of qTerms) {
    const tf = weightedFreq.get(term) ?? 0;
    if (tf > 0) {
      const denom = tf + k1 * (1 - b + (b * docLen) / avgDocLen);
      score += (tf * (k1 + 1)) / denom;
    }
  }

  return score;
}

export function fuseHybridRrf(params: {
  query: string;
  queryEmbedding: number[];
  candidates: KbChunkCandidate[];
  limit?: number;
  maxContextTokens?: number;
}): RetrievedChunk[] {
  const limit = Math.min(10, Math.max(1, params.limit ?? 6));
  const maxContextTokens = params.maxContextTokens ?? 2400;
  const candidates = params.candidates;
  if (candidates.length === 0) return [];

  const avgLen =
    candidates.reduce((acc, c) => acc + tokenize(c.content).length, 0) / candidates.length || 180;

  const scored = candidates.map((c) => ({
    candidate: c,
    vectorScore: cosineSimilarity(params.queryEmbedding, c.embedding),
    bm25Score: computeBm25Score(params.query, c, avgLen),
  }));

  const vecRanked = [...scored]
    .sort((a, b) => b.vectorScore - a.vectorScore)
    .slice(0, 20);
  const kwRanked = [...scored]
    .filter((s) => s.bm25Score > 0)
    .sort((a, b) => b.bm25Score - a.bm25Score)
    .slice(0, 20);

  const vecRankMap = new Map<string, number>();
  vecRanked.forEach((item, idx) => vecRankMap.set(item.candidate.chunkId, idx + 1));

  const kwRankMap = new Map<string, number>();
  kwRanked.forEach((item, idx) => kwRankMap.set(item.candidate.chunkId, idx + 1));

  const fused: RetrievedChunk[] = [];
  for (const item of scored) {
    const rVec = vecRankMap.get(item.candidate.chunkId);
    const rKw = kwRankMap.get(item.candidate.chunkId);
    if (rVec === undefined && rKw === undefined) continue;

    // Discard low-similarity vector-only hits unless keyword matched
    if (rKw === undefined && item.vectorScore < 0.62) {
      continue;
    }

    const rrfVec = rVec !== undefined ? 0.6 * (1 / (60 + rVec)) : 0;
    const rrfKw = rKw !== undefined ? 0.4 * (1 / (60 + rKw)) : 0;

    fused.push({
      chunkId: item.candidate.chunkId,
      docId: item.candidate.docId,
      title: item.candidate.title,
      sectionPath: item.candidate.sectionPath,
      category: item.candidate.category,
      content: item.candidate.content,
      vectorScore: Number(item.vectorScore.toFixed(4)),
      bm25Score: Number(item.bm25Score.toFixed(4)),
      rrfScore: Number((rrfVec + rrfKw).toFixed(6)),
    });
  }

  fused.sort((a, b) => b.rrfScore - a.rrfScore);

  const capped: RetrievedChunk[] = [];
  let tokenBudget = 0;
  for (const chunk of fused) {
    const est = Math.ceil(chunk.content.split(/\s+/).length * 1.3);
    if (capped.length >= limit) break;
    if (capped.length > 0 && tokenBudget + est > maxContextTokens) break;
    capped.push(chunk);
    tokenBudget += est;
  }

  return capped;
}
