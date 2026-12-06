import { randomUUID } from 'node:crypto';
import type {
  DownloadedVideo,
  GenerationSettings,
  ModelRef,
  ProviderJobRef,
  ProviderResult,
  ProviderTaskStatus,
  ProviderWebhookEvent,
  SubmitInput,
  SubmitResult,
  ValidationResult,
  VideoProviderAdapter,
} from './index.js';
import { MOCK_VIDEO_CONTENT_TYPE, MOCK_VIDEO_MP4 } from './mock-video.js';

export interface MockProviderOptions {
  /** How long a job stays IN_PROGRESS before it completes. */
  latencyMs: number;
  /** Injectable clock for tests. */
  now?: () => number;
}

const ALLOWED_DURATIONS = [5, 10];
/** A prompt containing this marker makes the job fail: it exercises the refund (RELEASE) path. */
export const MOCK_FAIL_MARKER = '[fail]';

/**
 * Deterministic provider with no network access and no cost. All state lives in the request id
 * (`mock_<submittedAtMs>_<uuid>` or `mockfail_…`), so jobs survive a worker restart.
 */
export function createMockProvider(options: MockProviderOptions): VideoProviderAdapter {
  const now = options.now ?? Date.now;

  function parse(requestId: string): { submittedAt: number; failing: boolean } {
    const match = /^(mock|mockfail)_(\d+)_[0-9a-f-]{36}$/.exec(requestId);
    if (!match) throw new Error('unknown mock request id');
    return { submittedAt: Number(match[2]), failing: match[1] === 'mockfail' };
  }

  function statusOf(requestId: string): ProviderTaskStatus {
    const { submittedAt, failing } = parse(requestId);
    const elapsed = now() - submittedAt;
    if (elapsed < options.latencyMs)
      return elapsed < options.latencyMs / 4 ? 'IN_QUEUE' : 'IN_PROGRESS';
    return failing ? 'FAILED' : 'COMPLETED';
  }

  return {
    key: 'mock',
    vendor: 'mock',

    validate(_model: ModelRef, settings: GenerationSettings): ValidationResult {
      const errors: string[] = [];
      if (!ALLOWED_DURATIONS.includes(settings.durationSeconds)) {
        errors.push(`duration must be one of ${ALLOWED_DURATIONS.join(', ')} seconds`);
      }
      if (!settings.startImageUrl) errors.push('a start image is required');
      return errors.length === 0 ? { ok: true } : { ok: false, errors };
    },

    estimateCostMicros: () => 0n,

    async submit(input: SubmitInput): Promise<SubmitResult> {
      const prefix = input.settings.prompt.includes(MOCK_FAIL_MARKER) ? 'mockfail' : 'mock';
      return { requestId: `${prefix}_${now()}_${randomUUID()}` };
    },

    async getStatus(job: ProviderJobRef) {
      return statusOf(job.requestId);
    },

    async getResult(job: ProviderJobRef): Promise<ProviderResult> {
      if (statusOf(job.requestId) !== 'COMPLETED') throw new Error('mock job is not completed');
      return {
        videoUrl: `mock://${job.requestId}`,
        contentType: MOCK_VIDEO_CONTENT_TYPE,
        fileSize: MOCK_VIDEO_MP4.byteLength,
        raw: { mock: true },
      };
    },

    async download(result: ProviderResult): Promise<DownloadedVideo> {
      if (!result.videoUrl.startsWith('mock://')) throw new Error('not a mock video url');
      return { bytes: MOCK_VIDEO_MP4, contentType: MOCK_VIDEO_CONTENT_TYPE };
    },

    async verifyWebhook(): Promise<ProviderWebhookEvent> {
      throw new Error('the mock provider has no webhooks');
    },
  };
}
