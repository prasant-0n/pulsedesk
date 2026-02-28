import type { TriageDecision } from '../schemas/triage.js';
import type { RetrievedChunk } from './retriever.js';

export interface LlmCompletionRequest {
  prompt: string;
  ticketTitle: string;
  ticketBodySanitized: string;
  retrievedChunks: RetrievedChunk[];
  signal?: AbortSignal;
  onTokenDelta?: (delta: string) => void;
}

export interface LlmCompletionResponse {
  rawText: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  fallbackUsed: boolean;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  completeTriage(req: LlmCompletionRequest): Promise<LlmCompletionResponse>;
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export class MockLlmProvider implements LlmProvider {
  readonly name = 'mock';
  readonly model = 'mock-triage-v1';

  async completeTriage(req: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    if (req.signal?.aborted) {
      throw new Error('Aborted');
    }

    const lower = `${req.ticketTitle} ${req.ticketBodySanitized}`.toLowerCase();
    const topChunk = req.retrievedChunks[0];

    const isSecurity = /breach|unauthorized|leak|xss|sqli|cve|token\s+stolen|security/.test(lower);
    const isBilling = /charge|invoice|refund|dispute|stripe|razorpay|settlement|billing/.test(lower);
    const isBug = /error|500|502|timeout|webhook|signature|crash|bug|fail/.test(lower);
    const isCritical = /outage|production\s+down|critical|p0|breach|data\s+loss/.test(lower);

    const category: TriageDecision['category'] = isSecurity
      ? 'security_incident'
      : isBilling
        ? 'billing'
        : isBug
          ? 'technical_bug'
          : 'other';

    const priority: TriageDecision['priority'] = isCritical
      ? 'critical'
      : isSecurity || isBilling
        ? 'high'
        : 'medium';

    const sentiment: TriageDecision['sentiment'] = /angry|unacceptable|lawsuit|furious/.test(lower)
      ? 'angry'
      : /dispute|fail|error|broken|urgent/.test(lower)
        ? 'frustrated'
        : 'neutral';

    const hasGround = Boolean(topChunk);
    const quoteSnippet = topChunk
      ? topChunk.content.split('\n').slice(1).join(' ').slice(0, 180).trim()
      : '';

    const draftReply = hasGround
      ? `Thank you for contacting PulseDesk Support regarding "${req.ticketTitle}". Based on our "${topChunk!.title}" policy (${topChunk!.sectionPath}): ${quoteSnippet}`
      : `Thank you for reaching out regarding "${req.ticketTitle}". Our support team has logged your request and is reviewing the details.`;

    // Stream draftReply deltas incrementally so SSE streaming behaves realistically
    if (req.onTokenDelta) {
      const words = draftReply.split(' ');
      for (let i = 0; i < words.length; i += 3) {
        if (req.signal?.aborted) break;
        const piece = words.slice(i, i + 3).join(' ') + (i + 3 < words.length ? ' ' : '');
        req.onTokenDelta(piece);
        await new Promise((r) => setTimeout(r, 10));
      }
    }

    const confidence = hasGround ? (isCritical || isSecurity ? 0.78 : 0.91) : 0.52;
    const requiresHumanReview = isCritical || isSecurity || !hasGround || confidence < 0.88;

    const decision: TriageDecision = {
      category,
      priority,
      sentiment,
      confidence,
      summary: `Triaged ${category} ticket (${priority} priority): ${req.ticketTitle.slice(0, 200)}.`,
      draftReply,
      citations: hasGround
        ? [
            {
              chunkId: topChunk!.chunkId,
              docId: topChunk!.docId,
              quote: quoteSnippet.length >= 5 ? quoteSnippet : topChunk!.title,
            },
          ]
        : [],
      suggestedTags: [category, priority],
      requiresHumanReview,
      escalationReason: !hasGround
        ? 'INSUFFICIENT_KB_EVIDENCE'
        : isCritical
          ? 'CRITICAL_PRIORITY'
          : isSecurity
            ? 'SECURITY_OR_COMPLIANCE'
            : 'NONE',
      policyFlags: [],
    };

    const rawText = JSON.stringify(decision);
    return {
      rawText,
      model: this.model,
      promptTokens: estimateTokens(req.prompt),
      completionTokens: estimateTokens(rawText),
      costUsd: 0,
      fallbackUsed: false,
    };
  }
}

export class OpenAiLlmProvider implements LlmProvider {
  readonly name = 'openai';
  readonly model: string;

  constructor(
    private readonly apiKey: string,
    model = process.env.LLM_MODEL ?? 'gpt-4o-mini',
  ) {
    this.model = model;
  }

  async completeTriage(req: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: req.prompt }],
      }),
      signal: req.signal ?? AbortSignal.timeout(15_000),
    });

    if (!resp.ok) {
      throw new Error(`OpenAI chat completion error: HTTP ${resp.status}`);
    }

    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const rawText = data.choices?.[0]?.message?.content ?? '{}';
    const promptTokens = data.usage?.prompt_tokens ?? estimateTokens(req.prompt);
    const completionTokens = data.usage?.completion_tokens ?? estimateTokens(rawText);

    return {
      rawText,
      model: this.model,
      promptTokens,
      completionTokens,
      costUsd: Number((((promptTokens * 0.15) + (completionTokens * 0.6)) / 1_000_000).toFixed(6)),
      fallbackUsed: false,
    };
  }
}

export class GeminiLlmProvider implements LlmProvider {
  readonly name = 'gemini';
  readonly model: string;

  constructor(
    private readonly apiKey: string,
    model = process.env.LLM_MODEL ?? 'gemini-2.5-flash',
  ) {
    this.model = model;
  }

  async completeTriage(req: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${encodeURIComponent(this.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
        signal: req.signal ?? AbortSignal.timeout(15_000),
      },
    );

    if (!resp.ok) {
      throw new Error(`Gemini generateContent error: HTTP ${resp.status}`);
    }

    const data = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };

    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    const promptTokens = data.usageMetadata?.promptTokenCount ?? estimateTokens(req.prompt);
    const completionTokens =
      data.usageMetadata?.candidatesTokenCount ?? estimateTokens(rawText);

    return {
      rawText,
      model: this.model,
      promptTokens,
      completionTokens,
      costUsd: Number((((promptTokens * 0.1) + (completionTokens * 0.4)) / 1_000_000).toFixed(6)),
      fallbackUsed: false,
    };
  }
}

export class CircuitBreakerLlmWrapper {
  private failures: number[] = [];
  private state: 'CLOSED' | 'OPEN' | 'HALF_OPEN' = 'CLOSED';
  private openedAt = 0;

  constructor(
    private readonly primary: LlmProvider,
    private readonly fallback = new MockLlmProvider(),
    private readonly threshold = 5,
    private readonly windowMs = 30_000,
    private readonly resetTimeoutMs = 15_000,
  ) {}

  getState(): 'CLOSED' | 'OPEN' | 'HALF_OPEN' {
    return this.state;
  }

  async execute(req: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    const now = Date.now();

    if (this.state === 'OPEN') {
      if (now - this.openedAt < this.resetTimeoutMs) {
        const fb = await this.fallback.completeTriage(req);
        return { ...fb, fallbackUsed: true };
      }
      this.state = 'HALF_OPEN';
    }

    try {
      const res = await this.primary.completeTriage(req);
      this.failures = [];
      this.state = 'CLOSED';
      return res;
    } catch (err) {
      if (req.signal?.aborted) {
        throw err;
      }
      this.failures = this.failures.filter((t) => now - t <= this.windowMs);
      this.failures.push(now);
      if (this.failures.length >= this.threshold || this.state === 'HALF_OPEN') {
        this.state = 'OPEN';
        this.openedAt = now;
      }
      const fb = await this.fallback.completeTriage(req);
      return { ...fb, fallbackUsed: true };
    }
  }
}

export function createLlmProviderFromEnv(): CircuitBreakerLlmWrapper {
  const provider = (process.env.LLM_PROVIDER ?? 'mock').toLowerCase();
  const apiKey = process.env.LLM_API_KEY;
  if (provider === 'openai' && apiKey) {
    return new CircuitBreakerLlmWrapper(new OpenAiLlmProvider(apiKey));
  }
  if (provider === 'gemini' && apiKey) {
    return new CircuitBreakerLlmWrapper(new GeminiLlmProvider(apiKey));
  }
  return new CircuitBreakerLlmWrapper(new MockLlmProvider());
}
