import { expect, test } from '@playwright/test';

test.describe('PulseDesk AI Demo Sandbox E2E Smoke', () => {
  test('launches demo sandbox, simulates webhook burst, streams AI triage SSE, and inspects RAG/Ops', async ({
    page,
  }) => {
    // 1. Landing page -> 1-click Demo Sandbox launch
    await page.goto('/');
    await expect(
      page.getByText('Multi-Tenant AI Support, RAG Triage & Telemetry Console'),
    ).toBeVisible();

    await page.getByRole('button', { name: /Launch Live Demo Sandbox/i }).click();
    await page.waitForURL(/\/t\/fintech-ops-demo\/overview/);

    await expect(page.getByRole('heading', { name: /Telemetry & SLA Overview/i })).toBeVisible();
    await expect(page.getByText('live', { exact: true })).toBeVisible({ timeout: 10_000 });

    // 2. Simulate Payment Webhook Burst -> 202 accepted + live Socket.io event
    await page.getByRole('button', { name: /Simulate Payment Webhook Burst/i }).click();
    await expect(page.getByText(/Accepted \(202\): traceId=/)).toBeVisible({ timeout: 10_000 });

    // 3. Navigate to Tickets & AI Copilot -> Run SSE AI Triage
    await page.getByRole('link', { name: 'Tickets & AI', exact: true }).click();
    await page.waitForURL(/\/t\/fintech-ops-demo\/tickets/);
    await expect(page.getByRole('heading', { name: /Live Triage Queue/i })).toBeVisible();

    await page.getByRole('button', { name: /Run AI Triage Copilot/i }).click();
    await expect(page.getByText(/SSE Stage:/)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Grounded KB Citations')).toBeVisible({ timeout: 10_000 });
    const draftBox = page.locator('textarea');
    await expect(draftBox).toHaveValue(/PulseDesk Support|Policy|SLA|dispute/i, {
      timeout: 10_000,
    });

    // 4. Knowledge RAG RRF Inspector
    await page.getByRole('link', { name: 'Knowledge RAG', exact: true }).click();
    await page.waitForURL(/\/t\/fintech-ops-demo\/knowledge/);
    await page.getByRole('button', { name: 'Inspect RRF' }).click();
    await expect(page.getByText(/vec=.*bm25=.*rrf=/).first()).toBeVisible({ timeout: 10_000 });

    // 5. Webhook Integrations & DLQ Replay
    await page.getByRole('link', { name: 'Integrations', exact: true }).click();
    await page.waitForURL(/\/t\/fintech-ops-demo\/integrations/);
    await expect(
      page.getByRole('heading', { name: /Webhook Integrations & DLQ Replay/i }),
    ).toBeVisible();

    // 6. Security, RBAC & Audit Logs (verifies AGENT role denial boundary)
    await page.getByRole('link', { name: 'Security & Audit', exact: true }).click();
    await page.waitForURL(/\/t\/fintech-ops-demo\/security/);
    await expect(page.getByRole('heading', { name: /Security, RBAC & Audit Logs/i })).toBeVisible();
    await expect(page.getByText(/FORBIDDEN/)).toBeVisible({ timeout: 10_000 });

    // 7. Queue Ops & Readiness
    await page.getByRole('link', { name: 'Queue Ops', exact: true }).click();
    await page.waitForURL(/\/t\/fintech-ops-demo\/ops/);
    await expect(page.getByText('webhook-ingest')).toBeVisible();
    await expect(page.getByText(/"status": "ready"/)).toBeVisible({ timeout: 10_000 });
  });
});
