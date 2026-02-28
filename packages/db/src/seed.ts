import { disconnectPrisma, getPrismaClient, withTenantTransaction } from './postgres.js';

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

  console.log(`Seeded demo tenant "${tenant.slug}" (${tenant.id})`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma();
  });
