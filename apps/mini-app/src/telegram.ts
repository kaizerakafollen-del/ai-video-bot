/** Typed access to the Telegram WebApp SDK (script is loaded in index.html). */
export interface TelegramWebApp {
  initData: string;
  ready(): void;
  expand(): void;
  /** Opens a Stars invoice; the callback receives 'paid' | 'cancelled' | 'failed' | 'pending'. */
  openInvoice(url: string, callback?: (status: string) => void): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

/** Returns the SDK object only when the page is really opened inside Telegram (has initData). */
export function getWebApp(win: Pick<Window, 'Telegram'> = window): TelegramWebApp | undefined {
  const app = win.Telegram?.WebApp;
  return app && app.initData.length > 0 ? app : undefined;
}
