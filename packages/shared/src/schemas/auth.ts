import { z } from '../zod.js';

export const LoginDtoSchema = z
  .object({
    email: z.string().email().max(254),
    password: z.string().min(8).max(128),
    tenantSlug: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .min(2)
      .max(64)
      .optional(),
  })
  .strict();

export const OauthTokenDtoSchema = z
  .object({
    grant_type: z.literal('client_credentials'),
    client_id: z.string().min(4).max(128),
    client_secret: z.string().min(8).max(256),
    scope: z.string().max(512).optional(),
  })
  .strict();

export const LogoutDtoSchema = z
  .object({
    allSessions: z.boolean().optional().default(false),
  })
  .strict();

export const UpdateMemberRoleDtoSchema = z
  .object({
    role: z.enum(['OWNER', 'ADMIN', 'AGENT', 'VIEWER']),
  })
  .strict();

export const AuditLogsQuerySchema = z
  .object({
    actorId: z.string().max(128).optional(),
    action: z.string().max(128).optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  })
  .strict();

export type LoginDto = z.infer<typeof LoginDtoSchema>;
export type OauthTokenDto = z.infer<typeof OauthTokenDtoSchema>;
export type LogoutDto = z.infer<typeof LogoutDtoSchema>;
export type UpdateMemberRoleDto = z.infer<typeof UpdateMemberRoleDtoSchema>;
export type AuditLogsQuery = z.infer<typeof AuditLogsQuerySchema>;
