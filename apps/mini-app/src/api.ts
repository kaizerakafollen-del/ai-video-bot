/**
 * Backend client. Every request carries `Authorization: tma <initData>` (no sessions).
 * Types mirror @avp/contracts but are kept local so the Mini App has no workspace dependency yet.
 */
export interface Session {
  userId: string;
  isNew: boolean;
  consent: { required: boolean; termsVersion: string; privacyVersion: string };
}

export interface Wallet {
  available: string;
  reserved: string;
}

export interface TopupPackage {
  code: string;
  name: string;
  xtrAmount: number;
  /** Credits received, bonus included. */
  credits: number;
  bonusCredits: number;
}

export interface VideoModel {
  modelId: string;
  name: string;
  description?: string;
  durations: number[];
  /** Credits by duration in seconds. */
  prices: Record<string, number>;
}

export interface Template {
  slug: string;
  trending: boolean;
  title: string;
  description?: string;
  category: string;
  durations: number[];
  /** Credits by duration in seconds. */
  prices: Record<string, number>;
}

/** "Мой референс": a saved photo; `assetId` is what a new generation takes as its photo. */
export interface Reference {
  id: string;
  assetId: string;
  createdAt: string;
}

export interface Generation {
  id: string;
  status: 'PROCESSING' | 'DONE' | 'FAILED';
  priceCredits: number;
  durationSeconds: number;
  createdAt: string;
  templateSlug?: string;
  errorCode?: string;
}

export interface CreateGenerationInput {
  assetId: string;
  prompt?: string;
  durationSeconds: number;
  modelId?: string;
  /** A catalogue template: the prompt is not used then. */
  templateSlug?: string;
  requestId: string;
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
  getWallet(): Promise<Wallet>;
  getPackages(): Promise<TopupPackage[]>;
  /** Returns the Stars invoice URL for `WebApp.openInvoice`. */
  createInvoice(packageCode: string): Promise<string>;
  getModels(): Promise<VideoModel[]>;
  getTemplates(): Promise<Template[]>;
  /** Uploads a photo as the raw request body; returns the asset id. */
  uploadImage(file: Blob): Promise<string>;
  createGeneration(input: CreateGenerationInput): Promise<Generation>;
  getGeneration(id: string): Promise<Generation>;
  listGenerations(): Promise<Generation[]>;
  listReferences(): Promise<Reference[]>;
  /** Saves an uploaded photo (its asset id) as a reference. */
  addReference(assetId: string): Promise<Reference>;
  removeReference(id: string): Promise<void>;
  /** The saved photo for a thumbnail. */
  getReferenceImage(id: string): Promise<Blob>;
}

export function createApiClient(
  initData: string,
  doFetch: typeof fetch = fetch.bind(globalThis),
): ApiClient {
  async function request(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
    raw?: Blob,
  ): Promise<unknown> {
    let res: Response;
    try {
      res = await doFetch(path, {
        method,
        headers: {
          authorization: `tma ${initData}`,
          ...(raw
            ? { 'content-type': raw.type }
            : body === undefined
              ? {}
              : { 'content-type': 'application/json' }),
        },
        ...(raw ? { body: raw } : body === undefined ? {} : { body: JSON.stringify(body) }),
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

  const post = (path: string, body?: unknown) => request('POST', path, body);

  return {
    async bootstrapSession() {
      return (await post('/api/auth/telegram')) as Session;
    },
    async acceptConsent(versions) {
      await post('/api/consent', { ...versions, mediaProcessingConsent: true });
    },
    async getWallet() {
      return (await request('GET', '/api/wallet')) as Wallet;
    },
    async getPackages() {
      return (await request('GET', '/api/packages')) as TopupPackage[];
    },
    async getModels() {
      return (await request('GET', '/api/models')) as VideoModel[];
    },
    async getTemplates() {
      return (await request('GET', '/api/templates')) as Template[];
    },
    async uploadImage(file) {
      const body = (await request('POST', '/api/uploads', undefined, file)) as { assetId: string };
      return body.assetId;
    },
    async createGeneration(input) {
      return (await post('/api/generations', input)) as Generation;
    },
    async getGeneration(id) {
      return (await request('GET', `/api/generations/${encodeURIComponent(id)}`)) as Generation;
    },
    async listGenerations() {
      return (await request('GET', '/api/generations')) as Generation[];
    },
    async listReferences() {
      return (await request('GET', '/api/references')) as Reference[];
    },
    async addReference(assetId) {
      return (await post('/api/references', { assetId })) as Reference;
    },
    async removeReference(id) {
      await request('DELETE', `/api/references/${encodeURIComponent(id)}`);
    },
    async getReferenceImage(id) {
      let res: Response;
      try {
        res = await doFetch(`/api/references/${encodeURIComponent(id)}/image`, {
          method: 'GET',
          headers: { authorization: `tma ${initData}` },
        });
      } catch {
        throw new ApiError(0, 'network');
      }
      if (!res.ok) throw new ApiError(res.status, 'unknown');
      return res.blob();
    },
    async createInvoice(packageCode) {
      const body = (await post('/api/payments/invoice', { packageCode })) as { invoiceUrl: string };
      return body.invoiceUrl;
    },
  };
}
