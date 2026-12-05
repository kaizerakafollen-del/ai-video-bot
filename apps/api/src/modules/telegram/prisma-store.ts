import type { PrismaClient } from '@avp/db';
import type { WebhookEventStore } from './index.js';

export function createPrismaWebhookEventStore(prisma: PrismaClient): WebhookEventStore {
  return {
    async claim({ provider, eventKey, payloadHash, signatureVerified }) {
      try {
        await prisma.webhookEvent.create({
          data: { provider, eventKey, payloadHash, signatureVerified },
        });
        return 'new';
      } catch (err) {
        // UNIQUE (provider, event_key) rejected it: already seen. Anything else is a real error.
        const existing = await prisma.webhookEvent.findUnique({
          where: { provider_eventKey: { provider, eventKey } },
          select: { id: true },
        });
        if (existing) return 'duplicate';
        throw err;
      }
    },

    async finish(provider, eventKey, { status, error }) {
      await prisma.webhookEvent.update({
        where: { provider_eventKey: { provider, eventKey } },
        data: { status, error: error?.slice(0, 1000) ?? null, processedAt: new Date() },
      });
    },
  };
}
