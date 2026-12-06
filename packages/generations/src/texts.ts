/** Messages the worker sends to users (Russian, plain text, no user input interpolated). */
export const GENERATION_TEXTS = {
  videoCaption: 'Готово! Ваше видео.',
  failed: 'Не удалось создать видео. Кредиты возвращены на баланс.',
  timedOut: 'Создание видео заняло слишком много времени. Кредиты возвращены на баланс.',
} as const;
