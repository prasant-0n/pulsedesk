import { createHash } from 'node:crypto';
import { redactPii } from '../security/pii-redactor.js';
import { z } from '../zod.js';

export const CreateKbDocumentDtoSchema = z
  .object({
    docId: z.string().min(2).max(128).optional(),
    title: z.string().min(3).max(200),
    category: z.string().min(2).max(64).default('general'),
    visibility: z.enum(['internal', 'public']).default('internal'),
    content: z.string().min(20).max(200000),
  })
  .strict();

export const KbSearchDebugDtoSchema = z
  .object({
    query: z.string().min(2).max(2000),
    category: z.string().max(64).optional(),
    visibility: z.enum(['internal', 'public']).optional(),
    limit: z.coerce.number().int().min(1).max(10).optional().default(6),
  })
  .strict();

export type CreateKbDocumentDto = z.infer<typeof CreateKbDocumentDtoSchema>;
export type KbSearchDebugDto = z.infer<typeof KbSearchDebugDtoSchema>;

export interface ChunkInput {
  tenantId: string;
  docId: string;
  title: string;
  content: string;
  targetTokens?: number;
  maxTokens?: number;
  overlapTokens?: number;
}

export interface TextChunk {
  chunkIndex: number;
  sectionPath: string;
  content: string;
  chunkHash: string;
  tokenEstimate: number;
}

function stripUnsafeHtml(input: string): string {
  return input
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\r\n/g, '\n');
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.split(/\s+/).filter(Boolean).length * 1.3));
}

export function chunkMarkdownDocument(input: ChunkInput): TextChunk[] {
  const targetTokens = input.targetTokens ?? 450;
  const maxTokens = input.maxTokens ?? 550;
  const overlapTokens = input.overlapTokens ?? 60;

  const cleaned = redactPii(stripUnsafeHtml(input.content).normalize('NFKC')).sanitized;
  const lines = cleaned.split('\n');

  const headings: string[] = [];
  const sections: Array<{ sectionPath: string; body: string }> = [];
  let buffer: string[] = [];

  const flushSection = () => {
    const body = buffer.join('\n').trim();
    if (body.length > 0) {
      sections.push({
        sectionPath: headings.length > 0 ? headings.join(' > ') : 'Overview',
        body,
      });
    }
    buffer = [];
  };

  for (const line of lines) {
    const match = /^(#{1,3})\s+(.+)$/.exec(line.trim());
    if (match) {
      flushSection();
      const level = match[1]!.length;
      const headingText = match[2]!.trim();
      headings.splice(level - 1);
      headings[level - 1] = headingText;
    } else {
      buffer.push(line);
    }
  }
  flushSection();

  const chunks: TextChunk[] = [];
  let chunkIndex = 0;

  for (const section of sections) {
    const words = section.body.split(/\s+/).filter(Boolean);
    const breadcrumb = `Doc: ${input.title} > Section: ${section.sectionPath}\n`;
    const wordsPerTarget = Math.max(40, Math.floor(targetTokens / 1.3));
    const maxWords = Math.max(wordsPerTarget, Math.floor(maxTokens / 1.3));
    const overlapWords = Math.min(Math.floor(overlapTokens / 1.3), Math.floor(wordsPerTarget / 3));

    if (words.length <= maxWords) {
      const content = `${breadcrumb}${words.join(' ')}`;
      const chunkHash = createHash('sha256')
        .update(`${input.tenantId}:${input.docId}:${content}`)
        .digest('hex');
      chunks.push({
        chunkIndex: chunkIndex++,
        sectionPath: section.sectionPath,
        content,
        chunkHash,
        tokenEstimate: estimateTokens(content),
      });
      continue;
    }

    let start = 0;
    while (start < words.length) {
      const end = Math.min(words.length, start + wordsPerTarget);
      const slice = words.slice(start, end).join(' ');
      const content = `${breadcrumb}${slice}`;
      const chunkHash = createHash('sha256')
        .update(`${input.tenantId}:${input.docId}:${content}`)
        .digest('hex');

      chunks.push({
        chunkIndex: chunkIndex++,
        sectionPath: section.sectionPath,
        content,
        chunkHash,
        tokenEstimate: estimateTokens(content),
      });

      if (end >= words.length) break;
      start = Math.max(start + 1, end - overlapWords);
    }
  }

  return chunks;
}
