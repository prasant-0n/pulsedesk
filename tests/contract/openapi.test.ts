import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProblemDetailsSchema } from '@pulsedesk/shared';

const API_URL = 'http://localhost:4103';
let apiProc: ChildProcess | undefined;

describe('Phase 7 Contract: OpenAPI 3.1 & RFC 9457 Conformance', () => {
  beforeAll(async () => {
    apiProc = spawn('node', ['--env-file-if-exists=.env', 'apps/api/dist/main.js'], {
      env: { ...process.env, PORT: '4103' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(`${API_URL}/api/v1/health/live`);
        if (res.ok) break;
      } catch {
        // waiting
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  });

  afterAll(() => {
    apiProc?.kill('SIGTERM');
  });

  it('publishes complete OpenAPI 3.1.0 spec with expected routes & bearerAuth', async () => {
    const res = await fetch(`${API_URL}/api/v1/openapi.json`);
    expect(res.status).toBe(200);
    const spec = (await res.json()) as {
      openapi: string;
      paths: Record<string, unknown>;
      components: { securitySchemes: Record<string, unknown> };
    };

    expect(spec.openapi).toBe('3.1.0');
    expect(spec.components.securitySchemes.bearerAuth).toBeDefined();
    for (const expectedPath of [
      '/api/v1/health/ready',
      '/api/v1/auth/login',
      '/api/v1/auth/demo-login',
      '/api/v1/auth/refresh',
      '/api/v1/oauth/token',
      '/api/v1/tickets',
      '/api/v1/tickets/{id}',
      '/api/v1/telemetry/overview',
      '/api/v1/webhooks/inbound/{source}',
      '/api/v1/kb/documents',
      '/api/v1/kb/search-debug',
      '/api/v1/tenants/{tenantId}/tickets/{ticketId}/ai-triage/stream',
    ]) {
      expect(spec.paths[expectedPath], expectedPath).toBeDefined();
    }
  });

  it('returns RFC 9457 application/problem+json envelopes on 4xx errors', async () => {
    const unauth = await fetch(`${API_URL}/api/v1/tickets`);
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('content-type')).toContain('application/problem+json');
    const body = await unauth.json();
    expect(ProblemDetailsSchema.safeParse(body).success).toBe(true);
  });
});
