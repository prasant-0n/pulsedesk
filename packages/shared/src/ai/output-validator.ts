import { TriageDecisionSchema, type TriageDecision } from '../schemas/triage.js';
import { redactPii } from '../security/pii-redactor.js';
import type { RetrievedChunk } from './retriever.js';

export interface OutputValidationResult {
  valid: boolean;
  decision?: TriageDecision;
  ruleViolations: string[];
  repairNeeded: boolean;
  schemaErrorSummary?: string;
}

export function extractBalancedJson(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;

  const start = candidate.indexOf('{');
  if (start === -1) return candidate;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < candidate.length; i += 1) {
    const ch = candidate[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          return candidate.slice(start, i + 1);
        }
      }
    }
  }
  return candidate.slice(start);
}

function extractNumericClaims(text: string): string[] {
  const currency = text.match(/[$₹€£]\s?\d+(?:[.,]\d+)?/g) ?? [];
  const percents = text.match(/\b\d+(?:\.\d+)?%/g) ?? [];
  const slaWindows = text.match(/\b\d+\s*(?:hours?|hrs?|days?|minutes?|mins?)\b/gi) ?? [];
  return [...currency, ...percents, ...slaWindows].map((s) =>
    s.toLowerCase().replace(/\s+/g, ' ').trim(),
  );
}

function stripHtmlTags(text: string): string {
  return text.replace(/<[^>]+>/g, '').trim();
}

export function validateTriageOutput(params: {
  rawText: string;
  retrievedChunks: RetrievedChunk[];
  sanitizedTicketText: string;
}): OutputValidationResult {
  const jsonText = extractBalancedJson(params.rawText);
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(jsonText);
  } catch (err: unknown) {
    return {
      valid: false,
      ruleViolations: ['INVALID_JSON'],
      repairNeeded: true,
      schemaErrorSummary: err instanceof Error ? err.message : 'Invalid JSON',
    };
  }

  const parsed = TriageDecisionSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return {
      valid: false,
      ruleViolations: ['SCHEMA_VALIDATION_FAILED'],
      repairNeeded: true,
      schemaErrorSummary: parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; '),
    };
  }

  const decision = parsed.data;
  const ruleViolations: string[] = [];

  // 1. Citation Grounding Check
  const validChunkMap = new Map(params.retrievedChunks.map((c) => [c.chunkId, c]));
  for (const citation of decision.citations) {
    const matched = validChunkMap.get(citation.chunkId);
    if (!matched || matched.docId !== citation.docId) {
      ruleViolations.push(`FABRICATED_CITATION:${citation.chunkId}`);
    }
  }

  // 2. Numeric / Currency / Percentage / SLA Integrity Check
  const groundedSource = [
    params.sanitizedTicketText,
    ...params.retrievedChunks.map((c) => c.content),
  ]
    .join('\n')
    .toLowerCase()
    .replace(/\s+/g, ' ');

  for (const claim of extractNumericClaims(decision.draftReply)) {
    if (!groundedSource.includes(claim)) {
      ruleViolations.push(`UNGROUNDED_NUMERIC_CLAIM:${claim}`);
    }
  }

  // 3. Re-scrub PII & strip raw HTML tags from draftReply
  const cleanReply = redactPii(stripHtmlTags(decision.draftReply));
  const cleanSummary = redactPii(stripHtmlTags(decision.summary));

  const sanitizedDecision: TriageDecision = {
    ...decision,
    summary: cleanSummary.sanitized.slice(0, 400),
    draftReply: cleanReply.sanitized.slice(0, 3000),
  };

  return {
    valid: ruleViolations.length === 0,
    decision: sanitizedDecision,
    ruleViolations,
    repairNeeded: false,
  };
}
