/**
 * Provider adapter contract (docs/PROVIDER_ADAPTERS.md).
 * `mock` is implemented (Phase 5); `fal` arrives later and only with the owner's go-ahead for paid calls.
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

export interface DownloadedVideo {
  bytes: Uint8Array;
  contentType: string;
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
  /** Fetches the finished video. Each adapter decides how (and from which hosts) it may do so. */
  download(result: ProviderResult): Promise<DownloadedVideo>;
  verifyWebhook(req: RawWebhookRequest): Promise<ProviderWebhookEvent>;
  cancel?(job: ProviderJobRef): Promise<void>;
}

import { createMockProvider } from './mock.js';

export { createMockProvider, type MockProviderOptions } from './mock.js';

export interface CreateProviderOptions {
  mockLatencyMs: number;
}

/** Builds the adapter for PROVIDER_MODE. `fal` is not implemented yet, so it cannot be started by accident. */
export async function createVideoProvider(
  key: ProviderGatewayKey,
  options: CreateProviderOptions,
): Promise<VideoProviderAdapter> {
  if (key === 'mock') return createMockProvider({ latencyMs: options.mockLatencyMs });
  throw new Error('the fal provider adapter is not implemented yet: use PROVIDER_MODE=mock');
}
