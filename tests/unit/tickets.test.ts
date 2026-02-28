import { describe, expect, it } from 'vitest';
import {
  CreateTicketDtoSchema,
  UpdateTicketDtoSchema,
  buildOpenApiDocument,
  isValidTicketTransition,
} from '@pulsedesk/shared';

describe('Phase 3 Tickets, State Machine & OpenAPI 3.1', () => {
  it('enforces valid ticket state transitions', () => {
    expect(isValidTicketTransition('OPEN', 'AI_DRAFT_READY')).toBe(true);
    expect(isValidTicketTransition('OPEN', 'ESCALATED_TO_HUMAN')).toBe(true);
    expect(isValidTicketTransition('AUTO_SEND_ELIGIBLE', 'RESOLVED')).toBe(true);
    expect(isValidTicketTransition('RESOLVED', 'AI_DRAFT_READY')).toBe(false);
    expect(isValidTicketTransition('AI_DRAFT_READY', 'AUTO_SEND_ELIGIBLE')).toBe(false);
  });

  it('validates strict ticket DTOs', () => {
    expect(
      CreateTicketDtoSchema.safeParse({
        title: 'Webhook signature check fails',
        description: 'HMAC verification failed for incoming Stripe event.',
        priority: 'high',
        source: 'stripe',
      }).success,
    ).toBe(true);

    expect(UpdateTicketDtoSchema.safeParse({}).success).toBe(false);
  });

  it('generates an OpenAPI 3.1.0 specification from Zod schemas', () => {
    const doc = buildOpenApiDocument() as {
      openapi?: string;
      paths?: Record<string, unknown>;
    };
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.paths?.['/api/v1/tickets']).toBeDefined();
    expect(doc.paths?.['/api/v1/telemetry/overview']).toBeDefined();
  });
});
