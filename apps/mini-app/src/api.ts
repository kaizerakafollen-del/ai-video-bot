/**
 * Backend client. Every request carries `Authorization: tma <initData>` (no sessions).
 * Types mirror @avp/contracts but are kept local so the Mini App has no workspace dependency yet.
 */
export interface Session {
  userId: string;
  isNew: boolean;
  consent: { required: boolean; termsVersion: string; privacyVersion: string };
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`api error ${status}: ${code}`);
    this.name = 'ApiError';
  }
}

export interface ApiClient {
  bootstrapSession(): Promise<Session>;
  acceptConsent(versions: { termsVersion: string; privacyVersion: string }): Promise<void>;
}

export function createApiClient(
  initData: string,
  doFetch: typeof fetch = fetch.bind(globalThis),
): ApiClient {
  async function post(path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await doFetch(path, {
        method: 'POST',
        headers: {
          authorization: `tma ${initData}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ApiError(0, 'network');
    }
    const data: unknown = await res.json().catch(() => undefined);
    if (!res.ok) {
      const code =
        typeof data === 'object' &&
        data !== null &&
        typeof (data as { error?: unknown }).error === 'string'
          ? (data as { error: string }).error
          : 'unknown';
      throw new ApiError(res.status, code);
    }
    return data;
  }

  return {
    async bootstrapSession() {
      return (await post('/api/auth/telegram')) as Session;
    },
    async acceptConsent(versions) {
      await post('/api/consent', { ...versions, mediaProcessingConsent: true });
    },
  };
}
