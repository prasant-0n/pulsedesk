import { z } from '../zod.js';

export const TicketCategorySchema = z.enum([
  'billing',
  'technical_bug',
  'account_access',
  'feature_request',
  'security_incident',
  'other',
]);

export const TicketPrioritySchema = z.enum(['low', 'medium', 'high', 'critical']);

export const TicketStatusSchema = z.enum([
  'OPEN',
  'AI_DRAFT_READY',
  'ESCALATED_TO_HUMAN',
  'AUTO_SEND_ELIGIBLE',
  'RESOLVED',
]);

export const EscalationReasonSchema = z.enum([
  'NONE',
  'LOW_CONFIDENCE',
  'INSUFFICIENT_KB_EVIDENCE',
  'CRITICAL_PRIORITY',
  'SECURITY_OR_COMPLIANCE',
  'PAYMENT_OR_REFUND_RISK',
  'PROMPT_INJECTION_DETECTED',
  'SCHEMA_OR_POLICY_VIOLATION',
]);

export const TriageCitationSchema = z.object({
  chunkId: z.string().min(1),
  docId: z.string().min(1),
  quote: z.string().min(5).max(300),
});

export const TriageDecisionSchema = z
  .object({
    category: TicketCategorySchema,
    priority: TicketPrioritySchema,
    sentiment: z.enum(['positive', 'neutral', 'frustrated', 'angry']),
    confidence: z.number().min(0).max(1),
    summary: z.string().min(10).max(400),
    draftReply: z.string().min(1).max(3000),
    citations: z.array(TriageCitationSchema),
    suggestedTags: z.array(z.string().max(32)).max(6),
    requiresHumanReview: z.boolean(),
    escalationReason: EscalationReasonSchema,
    policyFlags: z.array(z.string()),
  })
  .strict();

export type TicketCategory = z.infer<typeof TicketCategorySchema>;
export type TicketPriority = z.infer<typeof TicketPrioritySchema>;
export type TicketStatus = z.infer<typeof TicketStatusSchema>;
export type EscalationReason = z.infer<typeof EscalationReasonSchema>;
export type TriageDecision = z.infer<typeof TriageDecisionSchema>;
