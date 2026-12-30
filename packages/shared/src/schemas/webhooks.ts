import { z } from '../zod.js';
import { type TicketCategorySchema, TicketPrioritySchema } from './triage.js';

export const WebhookSourceSchema = z.enum(['stripe', 'razorpay', 'zendesk', 'telemetry']);
export type WebhookSource = z.infer<typeof WebhookSourceSchema>;

export const CreateWebhookEndpointDtoSchema = z
  .object({
    url: z.string().url().max(512),
    events: z.array(z.string().min(1).max(64)).min(1).max(20),
  })
  .strict();

export type CreateWebhookEndpointDto = z.infer<typeof CreateWebhookEndpointDtoSchema>;

export interface NormalizedWebhookTicket {
  externalRef: string;
  threadId: string | null;
  title: string;
  description: string;
  priority: z.infer<typeof TicketPrioritySchema>;
  category: z.infer<typeof TicketCategorySchema>;
}

/**
 * WebhookNormalizerAdapter: translates heterogeneous Stripe/Razorpay dispute,
 * Zendesk/CRM, and telemetry webhook payloads into canonical ticket inputs.
 */
export function normalizeInboundWebhook(
  source: WebhookSource,
  rawPayload: Record<string, unknown>,
  fallbackId: string,
): NormalizedWebhookTicket {
  const dataObj = (rawPayload.data as Record<string, unknown> | undefined)?.object as
    Record<string, unknown> | undefined;
  const obj = dataObj ?? rawPayload;

  switch (source) {
    case 'stripe': {
      const eventType = String(rawPayload.type ?? 'stripe.event');
      const externalRef = String(rawPayload.id ?? obj.id ?? fallbackId);
      const threadId = obj.charge
        ? String(obj.charge)
        : obj.payment_intent
          ? String(obj.payment_intent)
          : externalRef;
      const reason = String(obj.reason ?? 'payment_dispute');
      const amount =
        typeof obj.amount === 'number' ? `$${(obj.amount / 100).toFixed(2)}` : 'unspecified';
      const isDispute = eventType.includes('dispute');
      return {
        externalRef,
        threadId,
        title: isDispute
          ? `Stripe payment dispute (${reason}) — ${amount}`
          : `Stripe billing alert (${eventType})`,
        description: String(
          obj.description ??
            `Inbound ${eventType} event (${externalRef}) with reason=${reason}, amount=${amount}.`,
        ),
        priority: isDispute ? 'high' : 'medium',
        category: 'billing',
      };
    }

    case 'razorpay': {
      const eventType = String(rawPayload.event ?? 'razorpay.event');
      const payloadEntity = (rawPayload.payload as Record<string, unknown> | undefined)?.dispute as
        Record<string, unknown> | undefined;
      const entity = (payloadEntity?.entity as Record<string, unknown> | undefined) ?? obj;
      const externalRef = String(entity.id ?? rawPayload.id ?? fallbackId);
      const threadId = entity.payment_id ? String(entity.payment_id) : externalRef;
      return {
        externalRef,
        threadId,
        title: `Razorpay event (${eventType}) — ${externalRef}`,
        description: String(
          entity.reason_description ?? `Inbound Razorpay event ${eventType} for ${externalRef}.`,
        ),
        priority: eventType.includes('dispute') ? 'high' : 'medium',
        category: 'billing',
      };
    }

    case 'zendesk': {
      const externalRef = String(obj.ticket_id ?? obj.id ?? fallbackId);
      const threadId = obj.thread_id ? String(obj.thread_id) : `zd_${externalRef}`;
      const rawPriority = String(obj.priority ?? 'medium').toLowerCase();
      const priority = TicketPrioritySchema.safeParse(rawPriority).success
        ? (rawPriority as z.infer<typeof TicketPrioritySchema>)
        : 'medium';
      return {
        externalRef,
        threadId,
        title: String(obj.subject ?? obj.title ?? `CRM ticket #${externalRef}`),
        description: String(obj.comment ?? obj.description ?? 'Inbound Zendesk ticket update.'),
        priority,
        category: 'other',
      };
    }

    case 'telemetry': {
      const externalRef = String(obj.alertId ?? obj.id ?? fallbackId);
      const service = String(obj.service ?? 'unknown-service');
      const severityRaw = String(obj.severity ?? 'high').toLowerCase();
      const priority = TicketPrioritySchema.safeParse(severityRaw).success
        ? (severityRaw as z.infer<typeof TicketPrioritySchema>)
        : 'high';
      return {
        externalRef,
        threadId: obj.incidentKey ? String(obj.incidentKey) : `tel_${service}`,
        title: String(obj.title ?? `Telemetry alert on ${service}`),
        description: String(
          obj.message ?? obj.description ?? `Automated alert triggered by ${service}.`,
        ),
        priority,
        category: 'technical_bug',
      };
    }
  }
}
