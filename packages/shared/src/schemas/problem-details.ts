import { z } from '../zod.js';

export const ValidationErrorItemSchema = z.object({
  path: z.string(),
  message: z.string(),
  code: z.string().optional(),
});

export const ProblemDetailsSchema = z.object({
  type: z.string().url(),
  title: z.string(),
  status: z.number().int().min(400).max(599),
  detail: z.string(),
  code: z.string(),
  correlationId: z.string(),
  retryAfterSec: z.number().int().nonnegative().nullable().default(null),
  validationErrors: z.array(ValidationErrorItemSchema).default([]),
});

export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>;

export function createProblemDetails(input: {
  status: number;
  title: string;
  detail: string;
  code: string;
  slug: string;
  correlationId: string;
  retryAfterSec?: number | null;
  validationErrors?: Array<{ path: string; message: string; code?: string }>;
}): ProblemDetails {
  return {
    type: `https://pulsedesk.dev/errors/${input.slug}`,
    title: input.title,
    status: input.status,
    detail: input.detail,
    code: input.code,
    correlationId: input.correlationId,
    retryAfterSec: input.retryAfterSec ?? null,
    validationErrors: input.validationErrors ?? [],
  };
}
