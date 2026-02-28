import { z } from '../zod.js';
import { TicketPrioritySchema, TicketStatusSchema } from './triage.js';

export const CreateTicketDtoSchema = z
  .object({
    title: z.string().min(3).max(240),
    description: z.string().min(5).max(20000),
    priority: TicketPrioritySchema.default('medium'),
    source: z.string().min(2).max(64).default('api'),
    category: z
      .enum([
        'billing',
        'technical_bug',
        'account_access',
        'feature_request',
        'security_incident',
        'other',
      ])
      .default('other'),
    threadId: z.string().min(1).max(128).optional(),
    externalRef: z.string().min(1).max(128).optional(),
  })
  .strict();

export const UpdateTicketDtoSchema = z
  .object({
    status: TicketStatusSchema.optional(),
    assigneeId: z.string().uuid().nullable().optional(),
    priority: TicketPrioritySchema.optional(),
  })
  .strict()
  .refine(
    (v) => v.status !== undefined || v.assigneeId !== undefined || v.priority !== undefined,
    { message: 'At least one updatable field (status, assigneeId, priority) is required.' },
  );

export const ListTicketsQuerySchema = z
  .object({
    status: TicketStatusSchema.optional(),
    priority: TicketPrioritySchema.optional(),
    updatedAfter: z.string().datetime().optional(),
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  })
  .strict();

const VALID_TRANSITIONS: Record<
  z.infer<typeof TicketStatusSchema>,
  ReadonlySet<z.infer<typeof TicketStatusSchema>>
> = {
  OPEN: new Set(['OPEN', 'AI_DRAFT_READY', 'ESCALATED_TO_HUMAN', 'AUTO_SEND_ELIGIBLE', 'RESOLVED']),
  AI_DRAFT_READY: new Set(['AI_DRAFT_READY', 'RESOLVED', 'OPEN', 'ESCALATED_TO_HUMAN']),
  ESCALATED_TO_HUMAN: new Set(['ESCALATED_TO_HUMAN', 'RESOLVED', 'OPEN']),
  AUTO_SEND_ELIGIBLE: new Set(['AUTO_SEND_ELIGIBLE', 'RESOLVED', 'ESCALATED_TO_HUMAN']),
  RESOLVED: new Set(['RESOLVED', 'OPEN']),
};

export function isValidTicketTransition(
  from: z.infer<typeof TicketStatusSchema>,
  to: z.infer<typeof TicketStatusSchema>,
): boolean {
  return VALID_TRANSITIONS[from].has(to);
}

export const SLA_MINUTES_BY_PRIORITY: Record<z.infer<typeof TicketPrioritySchema>, number> = {
  critical: 30,
  high: 120,
  medium: 480,
  low: 1440,
};

export type CreateTicketDto = z.infer<typeof CreateTicketDtoSchema>;
export type UpdateTicketDto = z.infer<typeof UpdateTicketDtoSchema>;
export type ListTicketsQuery = z.infer<typeof ListTicketsQuerySchema>;
