import { z } from '../zod.js';

const CursorPayloadSchema = z.object({
  ts: z.string().datetime(),
  id: z.string().min(1),
});

export type KeysetCursor = z.infer<typeof CursorPayloadSchema>;

export function encodeCursor(createdAt: Date, id: string): string {
  const payload: KeysetCursor = { ts: createdAt.toISOString(), id };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): KeysetCursor {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8');
  return CursorPayloadSchema.parse(JSON.parse(raw));
}
