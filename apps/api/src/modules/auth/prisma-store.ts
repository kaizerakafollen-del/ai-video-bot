import type { PrismaClient } from '@avp/db';
import type { TelegramWebAppUser } from '@avp/telegram';
import type { AuthStore, RegisteredUser } from './store.js';

const SUPPORTED_LOCALES = ['ru', 'en'];

function localeFor(languageCode: string | undefined): string {
  const base = languageCode?.slice(0, 2).toLowerCase();
  return base && SUPPORTED_LOCALES.includes(base) ? base : 'ru';
}

export function createPrismaAuthStore(prisma: PrismaClient): AuthStore {
  const findExisting = (telegramId: bigint) =>
    prisma.telegramAccount.findUnique({
      where: { telegramId },
      select: {
        userId: true,
        username: true,
        firstName: true,
        lastName: true,
        languageCode: true,
        isPremium: true,
        user: { select: { status: true, walletAccount: { select: { id: true } } } },
      },
    });

  return {
    async registerTelegramUser(user: TelegramWebAppUser): Promise<RegisteredUser> {
      const telegramId = BigInt(user.id);
      const profile = {
        username: user.username ?? null,
        firstName: user.firstName ?? null,
        lastName: user.lastName ?? null,
        languageCode: user.languageCode ?? null,
        isPremium: user.isPremium,
      };

      let existing = await findExisting(telegramId);
      let isNew = false;

      if (!existing) {
        try {
          await prisma.$transaction(async (tx) => {
            const created = await tx.user.create({
              data: { locale: localeFor(user.languageCode) },
            });
            await tx.telegramAccount.create({
              data: { userId: created.id, telegramId, ...profile },
            });
            await tx.walletAccount.create({ data: { kind: 'USER', userId: created.id } });
          });
          isNew = true;
        } catch (err) {
          // Concurrent first login of the same Telegram user: the other request won the race.
          if (!(await findExisting(telegramId))) throw err;
        }
        existing = await findExisting(telegramId);
      } else if (
        existing.username !== profile.username ||
        existing.firstName !== profile.firstName ||
        existing.lastName !== profile.lastName ||
        existing.languageCode !== profile.languageCode ||
        existing.isPremium !== profile.isPremium
      ) {
        await prisma.telegramAccount.update({ where: { telegramId }, data: profile });
      }

      if (!existing) throw new Error('telegram account disappeared after registration');

      const walletAccountId =
        existing.user.walletAccount?.id ??
        (
          await prisma.walletAccount.upsert({
            where: { userId: existing.userId },
            update: {},
            create: { kind: 'USER', userId: existing.userId },
            select: { id: true },
          })
        ).id;

      return {
        userId: existing.userId,
        walletAccountId,
        isNew,
        status: existing.user.status,
      };
    },

    latestConsent(userId) {
      return prisma.userConsent.findFirst({
        where: { userId },
        orderBy: { consentedAt: 'desc' },
        select: { termsVersion: true, privacyVersion: true, mediaProcessingConsent: true },
      });
    },

    async recordConsent(userId, consent) {
      await prisma.userConsent.create({ data: { userId, source: 'MINI_APP', ...consent } });
    },
  };
}
