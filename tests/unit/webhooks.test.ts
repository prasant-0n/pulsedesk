import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  isPrivateOrReservedIp,
  normalizeInboundWebhook,
  signWebhookPayload,
  validateOutboundWebhookUrl,
  verifyWebhookSignature,
} from '@pulsedesk/shared';

describe('Phase 4 Webhooks, HMAC & SSRF Protection', () => {
  it('blocks private, loopback, link-local, metadata, and IPv6-mapped SSRF targets', async () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.5')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.4.10')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('fc00::1')).toBe(true);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);

    await expect(
      validateOutboundWebhookUrl('http://169.254.169.254/latest/meta-data/'),
    ).rejects.toThrow(/SSRF_BLOCKED/);
    await expect(validateOutboundWebhookUrl('https://2130706433/hook')).rejects.toThrow(
      /SSRF_BLOCKED/,
    );
    await expect(validateOutboundWebhookUrl('https://user:pass@example.com/hook')).rejects.toThrow(
      /SSRF_BLOCKED/,
    );
    await expect(
      validateOutboundWebhookUrl('https://rebind.example.com/hook', {
        requireHttps: true,
        lookupFn: async () => [{ address: '10.12.0.4', family: 4 }],
      }),
    ).rejects.toThrow(/SSRF_BLOCKED/);

    const ok = await validateOutboundWebhookUrl('https://hooks.example.com/pulsedesk', {
      requireHttps: true,
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(ok.resolvedAddresses).toEqual(['93.184.216.34']);
  });

  it('verifies HMAC-SHA256 signatures and rejects stale timestamps (>300s)', () => {
    const body = Buffer.from(JSON.stringify({ id: 'evt_1' }), 'utf8');
    const nowSec = 1_750_000_000;
    const sig = signWebhookPayload(body, nowSec, 'whsec_test_1');

    expect(verifyWebhookSignature(body, sig, ['whsec_test_1'], nowSec + 10).valid).toBe(true);
    expect(verifyWebhookSignature(body, sig, ['whsec_wrong'], nowSec + 10).reason).toBe(
      'SIGNATURE_MISMATCH',
    );
    expect(verifyWebhookSignature(body, sig, ['whsec_test_1'], nowSec + 305).reason).toBe(
      'TIMESTAMP_OUT_OF_WINDOW',
    );
  });

  it('encrypts and decrypts webhook signing secrets via AES-256-GCM', () => {
    const cipher = encryptSecret('whsec_super_secret_123');
    expect(cipher).not.toContain('whsec_super_secret_123');
    expect(decryptSecret(cipher)).toBe('whsec_super_secret_123');
  });

  it('normalizes stripe payment dispute webhooks into high-priority billing tickets', () => {
    const normalized = normalizeInboundWebhook(
      'stripe',
      {
        id: 'evt_stripe_99',
        type: 'charge.dispute.created',
        data: { object: { id: 'dp_1', charge: 'ch_123', amount: 49900, reason: 'duplicate' } },
      },
      'fallback_1',
    );
    expect(normalized.category).toBe('billing');
    expect(normalized.priority).toBe('high');
    expect(normalized.threadId).toBe('ch_123');
    expect(normalized.title).toContain('$499.00');
  });
});
