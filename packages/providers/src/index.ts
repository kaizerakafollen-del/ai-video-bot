/**
 * Provider adapter contract (docs/PROVIDER_ADAPTERS.md).
 * Phase 2 defines types only; `mock` and `fal` implementations arrive in Phase 5.
 * Adapters never touch the DB or wallet — orchestration lives in the worker.
 */

export type ProviderGatewayKey = 'mock' | 'fal';
export type ProviderTaskStatus = 'IN_QUEUE' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';

export interface ModelRef {
  modelId: string;
  endpoint: string;
}

/** Settings from the persisted quote (generation_quotes.settings_json). */
export interface GenerationSettings {
  prompt: string;
  negativePrompt?: string;
  durationSeconds: number;
  aspectRatio?: string;
  generateAudio?: boolean;
  startImageUrl: string;
  endImageUrl?: string;
  extra?: Record<string, unknown>;
}

export type ValidationResult = { ok: true } | { ok: false; errors: string[] };

export interface SubmitInput {
  model: ModelRef;
  settings: GenerationSettings;
  /** Our provider_jobs.id — used for correlation, never trusted from the provider. */
  providerJobId: string;
  webhookUrl?: string;
}

export interface SubmitResult {
  requestId: string;
  gatewayRequestId?: string;
  statusUrl?: string;
}

export interface ProviderJobRef {
  model: ModelRef;
  requestId: string;
}

export interface ProviderResult {
  videoUrl: string;
  contentType?: string;
  fileSize?: number;
  raw: unknown;
}

export interface RawWebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  rawBody: Buffer;
}

export interface ProviderWebhookEvent {
  requestId: string;
  status: ProviderTaskStatus;
  eventKey: string;
  payload: unknown;
}

export interface VideoProviderAdapter {
  readonly key: ProviderGatewayKey;
  readonly vendor: string;
  validate(model: ModelRef, settings: GenerationSettings): ValidationResult;
  estimateCostMicros(model: ModelRef, settings: GenerationSettings): bigint;
  submit(input: SubmitInput): Promise<SubmitResult>;
  getStatus(job: ProviderJobRef): Promise<ProviderTaskStatus>;
  getResult(job: ProviderJobRef): Promise<ProviderResult>;
  verifyWebhook(req: RawWebhookRequest): Promise<ProviderWebhookEvent>;
  cancel?(job: ProviderJobRef): Promise<void>;
}
