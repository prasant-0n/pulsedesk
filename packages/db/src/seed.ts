import {
  chunkMarkdownDocument,
  computeDeterministicEmbedding,
} from '@pulsedesk/shared';
import { KbChunkModel, connectMongo, disconnectMongo } from './mongo/schemas.js';
import { disconnectPrisma, getPrismaClient, withTenantTransaction } from './postgres.js';

const DEMO_KB_DOCS = [
  {
    docId: 'doc_sla_2026',
    title: 'Enterprise SLA Credits & Billing Refund Policy',
    category: 'billing',
    visibility: 'internal',
    content: `# SLA Credits
Enterprise plans carry a 99.9% monthly uptime guarantee. Verified duplicate settlements or SLA breaches qualify for a 10% service credit processed within 3 business days.

## Duplicate Charges
When a duplicate charge is reported on a Stripe or Razorpay settlement, agents must verify the charge ID and escalate to Finance Operations for manual ledger reconciliation. Never promise instant card refunds without Finance approval.`,
  },
  {
    docId: 'doc_webhook_hmac',
    title: 'Webhook HMAC-SHA256 Verification & Replay Guide',
    category: 'technical_bug',
    visibility: 'public',
    content: `# Error ERR_WEBHOOK_401
If inbound webhooks fail with ERR_WEBHOOK_401, verify that the signature header uses raw request bytes formatted as t=<unix_seconds>,v1=<hmac_sha256_hex> and that clock skew is within 300 seconds.

## Secret Rotation
Dual-key overlap allows both active and previous signing secrets during a 24-hour rotation grace window.`,
  },
  {
    docId: 'doc_security_escalation',
    title: 'Security Incident & Credential Exposure Runbook',
    category: 'security_incident',
    visibility: 'internal',
    content: `# Credential Exposure
Any report of leaked API keys, JWTs, or unauthorized tenant access must be classified as security_incident and escalated immediately to the Security Response queue. Do not enable automated replies.`,
  },
] as const;

async function main(): Promise<void> {
  const prisma = getPrismaClient();
  const demoSlug = process.env.DEMO_TENANT_SLUG ?? 'fintech-ops-demo';

  const tenant = await prisma.tenant.upsert({
    where: { slug: demoSlug },
    update: {},
    create: {
      slug: demoSlug,
      name: 'FinTech Ops Demo',
      plan: 'enterprise',
      rateLimitRpm: 600,
      aiTokenBudgetDaily: 250000,
      autoReplyEnabled: false,
    },
  });

  const demoUser = await prisma.user.upsert({
    where: { email: 'demo-agent@pulsedesk.local' },
    update: {},
    create: {
      email: 'demo-agent@pulsedesk.local',
      fullName: 'PulseDesk Demo Agent',
    },
  });

  await withTenantTransaction(prisma, tenant.id, async (tx) => {
    await tx.tenantMembership.upsert({
      where: {
        tenantId_userId: {
          tenantId: tenant.id,
          userId: demoUser.id,
        },
      },
      update: { role: 'AGENT' },
      create: {
        tenantId: tenant.id,
        userId: demoUser.id,
        role: 'AGENT',
      },
    });

    const existingTicket = await tx.ticket.findFirst({
      where: {
        tenantId: tenant.id,
        source: 'stripe',
        externalRef: 'dp_demo_sla_001',
      },
    });

    if (!existingTicket) {
      await tx.ticket.create({
        data: {
          tenantId: tenant.id,
          source: 'stripe',
          externalRef: 'dp_demo_sla_001',
          threadId: 'thr_demo_001',
          title: 'Duplicate charge dispute on enterprise invoice #INV-2026-441',
          bodySanitized:
            'Customer reported duplicate settlement on card [REDACTED_CARD] and requested SLA credit review.',
          severity: 'high',
          category: 'billing',
          status: 'OPEN',
          slaDueAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
        },
      });
    }
  });

  const mongoUri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/pulsedesk';
  await connectMongo(mongoUri);

  for (const doc of DEMO_KB_DOCS) {
    const existing = await KbChunkModel.countDocuments({
      tenantId: tenant.id,
      docId: doc.docId,
      status: 'published',
    });
    if (existing === 0) {
      const chunks = chunkMarkdownDocument({
        tenantId: tenant.id,
        docId: doc.docId,
        title: doc.title,
        content: doc.content,
      });
      await KbChunkModel.insertMany(
        chunks.map((c) => ({
          tenantId: tenant.id,
          docId: doc.docId,
          title: doc.title,
          sectionPath: c.sectionPath,
          category: doc.category,
          visibility: doc.visibility,
          status: 'published',
          version: 1,
          chunkIndex: c.chunkIndex,
          chunkHash: c.chunkHash,
          content: c.content,
          embedding: computeDeterministicEmbedding(c.content),
          updatedAt: new Date(),
        })),
      );
    }
  }

  console.log(`Seeded demo tenant "${tenant.slug}" (${tenant.id}) + KB runbooks`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await Promise.allSettled([disconnectPrisma(), disconnectMongo()]);
  });
