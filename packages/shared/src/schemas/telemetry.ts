import { z } from '../zod.js';

export const TelemetryOverviewQuerySchema = z
  .object({
    window: z.enum(['1h', '24h', '7d']).optional().default('24h'),
  })
  .strict();

export const TelemetryEventItemSchema = z
  .object({
    source: z.string().min(1).max(64),
    service: z.string().min(1).max(128),
    level: z.enum(['debug', 'info', 'warn', 'error', 'fatal']),
    latencyMs: z.number().min(0).max(600000),
    statusCode: z.number().int().min(100).max(599).optional(),
    attributes: z.record(z.string(), z.unknown()).optional().default({}),
  })
  .strict();

export const IngestTelemetryDtoSchema = z.union([
  TelemetryEventItemSchema,
  z
    .object({
      events: z.array(TelemetryEventItemSchema).min(1).max(500),
    })
    .strict(),
]);

export type TelemetryOverviewQuery = z.infer<typeof TelemetryOverviewQuerySchema>;
export type TelemetryEventItem = z.infer<typeof TelemetryEventItemSchema>;
export type IngestTelemetryDto = z.infer<typeof IngestTelemetryDtoSchema>;
