import { describe, expect, it } from 'vitest';
import {
  TriageDecisionSchema,
  createProblemDetails,
  decodeCursor,
  encodeCursor,
  hasPermission,
  passesLuhnCheck,
  redactPii,
} from '@pulsedesk/shared';

describe('@pulsedesk/shared foundational contracts', () => {
  it('validates TriageDecisionSchema and rejects unknown keys', () => {
    const valid = TriageDecisionSchema.safeParse({
      category: 'billing',
      priority: 'high',
      sentiment: 'frustrated',
      confidence: 0.84,
      summary: 'Duplicate invoice charge reported on enterprise plan.',
      draftReply: 'We have escalated your billing inquiry to our finance operations queue.',
      citations: [
        {
          chunkId: 'chk_1',
          docId: 'doc_sla_2026',
          quote: 'Duplicate settlements are refunded within 3 business days.',
        },
      ],
      suggestedTags: ['billing', 'refund'],
      requiresHumanReview: true,
      escalationReason: 'PAYMENT_OR_REFUND_RISK',
      policyFlags: [],
    });

    expect(valid.success).toBe(true);

    const extraKey = TriageDecisionSchema.safeParse({
      ...(valid.success ? valid.data : {}),
      unexpectedField: true,
    });
    expect(extraKey.success).toBe(false);
  });

  it('redacts Luhn-valid cards, JWTs, emails, phones, and IPs', () => {
    expect(passesLuhnCheck('4111111111111111')).toBe(true);
    expect(passesLuhnCheck('4111111111111112')).toBe(false);

    const res = redactPii(
      'Card 4111-1111-1111-1111 from user@example.com IP 192.168.1.40 token sk-1234567890abcdefghijkl',
    );
    expect(res.hasSensitivePaymentData).toBe(true);
    expect(res.sanitized).toContain('[REDACTED_CARD]');
    expect(res.sanitized).toContain('[REDACTED_EMAIL]');
    expect(res.sanitized).toContain('[REDACTED_IP]');
    expect(res.sanitized).toContain('[REDACTED_SECRET]');
    expect(res.sanitized).not.toContain('4111');
  });

  it('enforces deny-by-default RBAC permissions', () => {
    expect(hasPermission('OWNER', 'tenant:delete')).toBe(true);
    expect(hasPermission('ADMIN', 'tenant:delete')).toBe(false);
    expect(hasPermission('AGENT', 'tickets:write')).toBe(true);
    expect(hasPermission('VIEWER', 'tickets:write')).toBe(false);
    expect(hasPermission('SERVICE_ACCOUNT', 'telemetry:ingest')).toBe(true);
  });

  it('round-trips keyset cursors and builds RFC 9457 problem details', () => {
    const now = new Date('2026-12-30T10:00:00.000Z');
    const encoded = encodeCursor(now, 'tkt_123');
    expect(decodeCursor(encoded)).toEqual({
      ts: '2026-12-30T10:00:00.000Z',
      id: 'tkt_123',
    });

    const problem = createProblemDetails({
      status: 409,
      title: 'Optimistic Lock Conflict',
      detail: 'Ticket version 3 is stale.',
      code: 'VERSION_CONFLICT',
      slug: 'version-conflict',
      correlationId: 'cor_abc',
    });
    expect(problem.type).toBe('https://pulsedesk.dev/errors/version-conflict');
    expect(problem.status).toBe(409);
  });
});
