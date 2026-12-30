import type { EscalationReason, TicketStatus, TriageDecision } from '../schemas/triage.js';
import type { RetrievedChunk } from './retriever.js';

export interface EscalationOutcome {
  status: Extract<TicketStatus, 'ESCALATED_TO_HUMAN' | 'AI_DRAFT_READY' | 'AUTO_SEND_ELIGIBLE'>;
  effectiveConfidence: number;
  escalationReason: EscalationReason;
  autoSendAllowed: boolean;
}

export function normalizeTopRrfScore(chunks: RetrievedChunk[]): number {
  const top = chunks[0];
  if (!top) return 0;
  // Max theoretical RRF at rank 1 in both vector & BM25 is (0.6/61 + 0.4/61) = 0.01639
  const maxRrf = 1 / 61;
  return Number(Math.min(1, Math.max(top.vectorScore, top.rrfScore / maxRrf)).toFixed(4));
}

export function evaluateEscalationPolicy(params: {
  decision: TriageDecision | null;
  retrievedChunks: RetrievedChunk[];
  hasSensitivePaymentData: boolean;
  ruleViolations: string[];
  injectionRiskScore: number;
  tenantAutoReplyEnabled: boolean;
}): EscalationOutcome {
  const { decision, retrievedChunks } = params;
  const retrievalScore = normalizeTopRrfScore(retrievedChunks);

  if (!decision || params.ruleViolations.length > 0) {
    return {
      status: 'ESCALATED_TO_HUMAN',
      effectiveConfidence: 0,
      escalationReason: 'SCHEMA_OR_POLICY_VIOLATION',
      autoSendAllowed: false,
    };
  }

  const effectiveConfidence = Number(Math.min(decision.confidence, retrievalScore).toFixed(4));

  if (params.injectionRiskScore >= 0.7) {
    return {
      status: 'ESCALATED_TO_HUMAN',
      effectiveConfidence,
      escalationReason: 'PROMPT_INJECTION_DETECTED',
      autoSendAllowed: false,
    };
  }

  if (params.hasSensitivePaymentData) {
    return {
      status: 'ESCALATED_TO_HUMAN',
      effectiveConfidence,
      escalationReason: 'PAYMENT_OR_REFUND_RISK',
      autoSendAllowed: false,
    };
  }

  if (decision.category === 'security_incident') {
    return {
      status: 'ESCALATED_TO_HUMAN',
      effectiveConfidence,
      escalationReason: 'SECURITY_OR_COMPLIANCE',
      autoSendAllowed: false,
    };
  }

  if (
    decision.priority === 'critical' ||
    (decision.sentiment === 'angry' && decision.priority === 'high')
  ) {
    return {
      status: 'ESCALATED_TO_HUMAN',
      effectiveConfidence,
      escalationReason: 'CRITICAL_PRIORITY',
      autoSendAllowed: false,
    };
  }

  if (decision.citations.length === 0 || retrievedChunks.length === 0) {
    return {
      status: 'ESCALATED_TO_HUMAN',
      effectiveConfidence,
      escalationReason: 'INSUFFICIENT_KB_EVIDENCE',
      autoSendAllowed: false,
    };
  }

  if (effectiveConfidence < 0.72) {
    return {
      status: 'ESCALATED_TO_HUMAN',
      effectiveConfidence,
      escalationReason: 'LOW_CONFIDENCE',
      autoSendAllowed: false,
    };
  }

  const canAutoSend =
    effectiveConfidence >= 0.88 &&
    decision.citations.length >= 1 &&
    decision.policyFlags.length === 0 &&
    decision.requiresHumanReview === false &&
    params.tenantAutoReplyEnabled;

  if (canAutoSend) {
    return {
      status: 'AUTO_SEND_ELIGIBLE',
      effectiveConfidence,
      escalationReason: 'NONE',
      autoSendAllowed: true,
    };
  }

  return {
    status: 'AI_DRAFT_READY',
    effectiveConfidence,
    escalationReason: decision.escalationReason === 'NONE' ? 'NONE' : decision.escalationReason,
    autoSendAllowed: false,
  };
}
