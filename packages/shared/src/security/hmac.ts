import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

export function signWebhookPayload(
  rawBody: Buffer | string,
  timestampSec: number,
  secret: string,
): string {
  const payload = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const mac = createHmac('sha256', secret)
    .update(`${timestampSec}.${payload}`, 'utf8')
    .digest('hex');
  return `t=${timestampSec},v1=${mac}`;
}

export function parseSignatureHeader(
  headerValue: string,
): { timestampSec: number; signatures: string[] } | null {
  const parts = headerValue.split(',').map((p) => p.trim());
  let timestampSec = NaN;
  const signatures: string[] = [];

  for (const part of parts) {
    if (part.startsWith('t=')) {
      timestampSec = Number(part.slice(2));
    } else if (part.startsWith('v1=')) {
      signatures.push(part.slice(3));
    }
  }

  if (!Number.isInteger(timestampSec) || timestampSec <= 0 || signatures.length === 0) {
    return null;
  }
  return { timestampSec, signatures };
}

export function verifyWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  candidateSecrets: string[],
  nowSec = Math.floor(Date.now() / 1000),
  maxSkewSec = 300,
): { valid: boolean; reason?: string; timestampSec?: number } {
  if (!signatureHeader) {
    return { valid: false, reason: 'MISSING_SIGNATURE' };
  }

  const parsed = parseSignatureHeader(signatureHeader);
  if (!parsed) {
    return { valid: false, reason: 'MALFORMED_SIGNATURE' };
  }

  if (Math.abs(nowSec - parsed.timestampSec) > maxSkewSec) {
    return { valid: false, reason: 'TIMESTAMP_OUT_OF_WINDOW' };
  }

  const payloadStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const signedPayload = `${parsed.timestampSec}.${payloadStr}`;

  for (const secret of candidateSecrets) {
    if (!secret) continue;
    const expectedHex = createHmac('sha256', secret).update(signedPayload, 'utf8').digest('hex');
    const expectedBuf = Buffer.from(expectedHex, 'hex');

    for (const sig of parsed.signatures) {
      if (!/^[0-9a-f]{64}$/i.test(sig)) {
        continue;
      }
      const actualBuf = Buffer.from(sig, 'hex');
      if (actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf)) {
        return { valid: true, timestampSec: parsed.timestampSec };
      }
    }
  }

  return { valid: false, reason: 'SIGNATURE_MISMATCH' };
}

function resolveAesKey(masterKeyHex?: string): Buffer {
  const hex =
    masterKeyHex ??
    process.env.WEBHOOK_MASTER_KEY_HEX ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const buf = Buffer.from(hex, 'hex');
  if (buf.length !== 32) {
    throw new Error('WEBHOOK_MASTER_KEY_HEX must be a 64-char hex string (32 bytes)');
  }
  return buf;
}

export function encryptSecret(plaintext: string, masterKeyHex?: string): string {
  const key = resolveAesKey(masterKeyHex);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(ciphertext: string, masterKeyHex?: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted secret');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const key = resolveAesKey(masterKeyHex);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex!, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex!, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex!, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
