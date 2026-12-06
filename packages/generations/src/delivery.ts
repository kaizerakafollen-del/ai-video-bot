import type { PrismaClient } from '@avp/db';
import type { MediaStorage } from './storage.js';
import { GENERATION_TEXTS } from './texts.js';
import type { NotifyTemplate } from './lifecycle.js';

/** The slice of the Telegram Bot API the worker needs; `TelegramApi` from @avp/bot satisfies it. */
export interface TelegramSender {
  sendVideo(
    chatId: number,
    video: { bytes: Uint8Array; filename: string; contentType: string },
    options?: { caption?: string },
  ): Promise<{ fileId?: string }>;
  sendMessage(chatId: number, text: string): Promise<void>;
}

export interface DeliveryDeps {
  prisma: PrismaClient;
  storage: MediaStorage;
  telegram: TelegramSender;
}

async function chatIdOf(prisma: PrismaClient, userId: string): Promise<number | undefined> {
  const account = await prisma.telegramAccount.findUnique({
    where: { userId },
    select: { telegramId: true },
  });
  return account ? Number(account.telegramId) : undefined;
}

/** Sends the finished video to the user's chat. Idempotent: a stored file id means "already sent". */
export async function deliverVideo(
  deps: DeliveryDeps,
  generationId: string,
): Promise<'sent' | 'skipped'> {
  const generation = await deps.prisma.generationRequest.findUnique({
    where: { id: generationId },
    include: { outputs: { orderBy: { createdAt: 'asc' }, take: 1 } },
  });
  const output = generation?.outputs[0];
  if (!generation || generation.status !== 'SUCCEEDED' || !output) return 'skipped';
  if (output.telegramFileId) return 'skipped';

  const chatId = await chatIdOf(deps.prisma, generation.userId);
  if (chatId === undefined) return 'skipped';

  const bytes = await deps.storage.get(output.storageKey);
  const sent = await deps.telegram.sendVideo(
    chatId,
    { bytes, filename: 'video.mp4', contentType: output.mimeType },
    { caption: GENERATION_TEXTS.videoCaption },
  );
  if (sent.fileId) {
    await deps.prisma.generationOutput.update({
      where: { id: output.id },
      data: { telegramFileId: sent.fileId.slice(0, 256) },
    });
  }
  return 'sent';
}

const NOTIFY_TEXT: Record<NotifyTemplate, string> = {
  generation_failed: GENERATION_TEXTS.failed,
  generation_timed_out: GENERATION_TEXTS.timedOut,
};

export async function notifyUser(
  deps: DeliveryDeps,
  userId: string,
  template: string,
): Promise<'sent' | 'skipped'> {
  const text = NOTIFY_TEXT[template as NotifyTemplate];
  if (!text) return 'skipped';
  const chatId = await chatIdOf(deps.prisma, userId);
  if (chatId === undefined) return 'skipped';
  await deps.telegram.sendMessage(chatId, text);
  return 'sent';
}
