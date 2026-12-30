import dns from 'node:dns/promises';
import net from 'node:net';

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return (
    (((parts[0] ?? 0) << 24) |
      ((parts[1] ?? 0) << 16) |
      ((parts[2] ?? 0) << 8) |
      (parts[3] ?? 0)) >>>
    0
  );
}

function inCidr4(ip: string, network: string, maskBits: number): boolean {
  const mask = maskBits === 0 ? 0 : (0xffffffff << (32 - maskBits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(network) & mask);
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();

  if (net.isIPv4(ip)) {
    return (
      inCidr4(ip, '0.0.0.0', 8) ||
      inCidr4(ip, '10.0.0.0', 8) ||
      inCidr4(ip, '100.64.0.0', 10) ||
      inCidr4(ip, '127.0.0.0', 8) ||
      inCidr4(ip, '169.254.0.0', 16) ||
      inCidr4(ip, '172.16.0.0', 12) ||
      inCidr4(ip, '192.0.0.0', 24) ||
      inCidr4(ip, '192.168.0.0', 16) ||
      inCidr4(ip, '198.18.0.0', 15) ||
      inCidr4(ip, '224.0.0.0', 4) ||
      inCidr4(ip, '240.0.0.0', 4)
    );
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') {
      return true;
    }
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice('::ffff:'.length);
      if (net.isIPv4(mapped)) {
        return isPrivateOrReservedIp(mapped);
      }
      // Handle hex-encoded mapped IPv4 like ::ffff:7f00:1
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0] ?? '0', 16);
        const lo = parseInt(hexParts[1] ?? '0', 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrReservedIp(ipv4);
        }
      }
    }
    // Unique local fc00::/7 (fc.. or fd..) and link-local fe80::/10
    const firstWord = parseInt(ip.split(':')[0] || '0', 16);
    if ((firstWord & 0xfe00) === 0xfc00) {
      return true;
    }
    if ((firstWord & 0xffc0) === 0xfe80) {
      return true;
    }
    return false;
  }

  return true;
}

export interface SsrfValidationOptions {
  requireHttps?: boolean;
  lookupFn?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
}

export async function validateOutboundWebhookUrl(
  rawUrl: string,
  options: SsrfValidationOptions = {},
): Promise<{ url: URL; resolvedAddresses: string[] }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('SSRF_BLOCKED: Invalid webhook URL.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('SSRF_BLOCKED: Embedded URL credentials are prohibited.');
  }

  const requireHttps = options.requireHttps ?? process.env.NODE_ENV === 'production';
  if (requireHttps) {
    if (parsed.protocol !== 'https:') {
      throw new Error('SSRF_BLOCKED: Only HTTPS webhook URLs are allowed in production.');
    }
  } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('SSRF_BLOCKED: Unsupported URL scheme.');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error(`SSRF_BLOCKED: Prohibited hostname "${hostname}".`);
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error(`SSRF_BLOCKED: Private or reserved IP "${hostname}" is prohibited.`);
    }
    return { url: parsed, resolvedAddresses: [hostname] };
  }

  const lookup = options.lookupFn ?? ((host: string) => dns.lookup(host, { all: true }));
  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookup(hostname);
  } catch {
    throw new Error(`SSRF_BLOCKED: DNS resolution failed for "${hostname}".`);
  }

  if (!records.length) {
    throw new Error(`SSRF_BLOCKED: No DNS records returned for "${hostname}".`);
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error(`SSRF_BLOCKED: Resolved IP "${record.address}" is private or reserved.`);
    }
  }

  return {
    url: parsed,
    resolvedAddresses: records.map((r) => r.address),
  };
}
