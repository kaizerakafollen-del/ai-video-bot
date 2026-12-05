/** User-facing texts (Russian). Plain text only: no user input is interpolated, so no escaping. */

export const COMMANDS = [
  { command: 'start', description: 'Начать' },
  { command: 'help', description: 'Помощь' },
] as const;

export const OPEN_APP_BUTTON = 'Открыть приложение';

export const TEXTS = {
  welcomeNew:
    'Привет! Я превращаю фото в короткие видео.\n\n' +
    'Откройте приложение, примите условия использования и политику конфиденциальности — ' +
    'после этого можно будет создавать видео.',
  welcomeConsentPending:
    'С возвращением! Чтобы продолжить, откройте приложение и примите условия использования.',
  welcomeBack: 'С возвращением! Откройте приложение, чтобы создать видео.',
  noAppUrl: 'Приложение пока недоступно. Попробуйте позже.',
  blocked: 'Доступ к сервису ограничен. Если это ошибка, напишите в поддержку.',
  help:
    'Я создаю видео из ваших фото.\n\n' +
    '/start — начать\n' +
    '/help — эта справка\n\n' +
    'Все действия (создание видео, баланс, пополнение) — в приложении.',
  paymentFailedTemporarily: 'Сейчас не получается провести платёж. Попробуйте позже.',
  paymentCredited: (credits: string, balance: string) =>
    `Оплата получена: +${credits} кредитов. Баланс: ${balance}.`,
  paymentRejected: (chargeId: string) =>
    `Платёж получен, но зачислить его автоматически не удалось. Напишите в поддержку и укажите ID платежа: ${chargeId}`,
  paymentDelayed: (chargeId: string) =>
    `Платёж получен, зачисление задерживается. Если кредиты не появятся, напишите в поддержку и укажите ID платежа: ${chargeId}`,
  unknown: 'Не понял. Отправьте /help, чтобы увидеть, что я умею.',
} as const;
