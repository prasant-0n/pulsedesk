import type { TriageDecision } from '../schemas/triage.js';
import { redactPii } from '../security/pii-redactor.js';
import { evaluateEscalationPolicy, type EscalationOutcome } from './escalation-engine.js';
import { analyzePromptInjection, buildGroundedPrompt } from './injection-guard.js';
import { type CircuitBreakerLlmWrapper, createLlmProviderFromEnv } from './llm-provider.js';
import { validateTriageOutput } from './output-validator.js';
import { type RetrievedChunk } from './retriever.js';

export interface RunTriagePipelineInput {
  ticketTitle: string;
  ticketBody: string;
  retrievedChunks: RetrievedChunk[];
  tenantAutoReplyEnabled: boolean;
  llm?: CircuitBreakerLlmWrapper;
  signal?: AbortSignal;
  onStage?: (
    stage: 'pii_redaction' | 'rag_retrieval' | 'llm_streaming' | 'guardrail_validation',
  ) => void;
  onTokenDelta?: (delta: string) => void;
}

export interface RunTriagePipelineResult {
  decision: TriageDecision | null;
  outcome: EscalationOutcome;
  ruleViolations: string[];
  hasSensitivePaymentData: boolean;
  injectionRiskScore: number;
  usage: {
    model: string;
    promptTokens: number;
    completionTokens: number;
    costUsd: number;
    latencyMs: number;
    fallbackUsed: boolean;
  };
}

export async function runTriagePipeline(
  input: RunTriagePipelineInput,
): Promise<RunTriagePipelineResult> {
  const startedAt = Date.now();
  const llm = input.llm ?? createLlmProviderFromEnv();

  input.onStage?.('pii_redaction');
  const titleRedacted = redactPii(input.ticketTitle);
  const bodyRedacted = redactPii(input.ticketBody);
  const hasSensitivePaymentData =
    titleRedacted.hasSensitivePaymentData || bodyRedacted.hasSensitivePaymentData;

  const injection = analyzePromptInjection(`${titleRedacted.sanitized}\n${bodyRedacted.sanitized}`);

  input.onStage?.('llm_streaming');
  const prompt = buildGroundedPrompt({
    ticketTitle: titleRedacted.sanitized,
    ticketBodySanitized: injection.sanitizedInput,
    nonce: injection.nonce,
    kbContextChunks: input.retrievedChunks,
  });

  let completion = await llm.execute({
    prompt,
    ticketTitle: titleRedacted.sanitized,
    ticketBodySanitized: injection.sanitizedInput,
    retrievedChunks: input.retrievedChunks,
    signal: input.signal,
    onTokenDelta: input.onTokenDelta,
  });

  input.onStage?.('guardrail_validation');
  let validation = validateTriageOutput({
    rawText: completion.rawText,
    retrievedChunks: input.retrievedChunks,
    sanitizedTicketText: `${titleRedacted.sanitized}\n${bodyRedacted.sanitized}`,
  });

  // Max 1 bounded schema-repair retry
  if (!validation.valid && validation.repairNeeded && !input.signal?.aborted) {
    const repairPrompt = `${prompt}\n\nPREVIOUS OUTPUT FAILED VALIDATION (${validation.schemaErrorSummary}). Fix JSON to match schema strictly.`;
    completion = await llm.execute({
      prompt: repairPrompt,
      ticketTitle: titleRedacted.sanitized,
      ticketBodySanitized: injection.sanitizedInput,
      retrievedChunks: input.retrievedChunks,
      signal: input.signal,
    });
    validation = validateTriageOutput({
      rawText: completion.rawText,
      retrievedChunks: input.retrievedChunks,
      sanitizedTicketText: `${titleRedacted.sanitized}\n${bodyRedacted.sanitized}`,
    });
  }

  const outcome = evaluateEscalationPolicy({
    decision: validation.decision ?? null,
    retrievedChunks: input.retrievedChunks,
    hasSensitivePaymentData,
    ruleViolations: validation.ruleViolations,
    injectionRiskScore: injection.riskScore,
    tenantAutoReplyEnabled: input.tenantAutoReplyEnabled,
  });

  return {
    decision: validation.decision ?? null,
    outcome,
    ruleViolations: validation.ruleViolations,
    hasSensitivePaymentData,
    injectionRiskScore: injection.riskScore,
    usage: {
      model: completion.model,
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      costUsd: completion.costUsd,
      latencyMs: Date.now() - startedAt,
      fallbackUsed: completion.fallbackUsed,
    },
  };
}
