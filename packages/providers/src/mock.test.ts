import { describe, expect, it } from 'vitest';
import { createMockProvider, createVideoProvider, type GenerationSettings } from './index.js';
import { MOCK_FAIL_MARKER } from './mock.js';

const model = { modelId: 'mock-i2v-v1', endpoint: 'mock/image-to-video' };
const settings = (over: Partial<GenerationSettings> = {}): GenerationSettings => ({
  prompt: 'a cat',
  durationSeconds: 5,
  startImageUrl: 'file://x',
  ...over,
});

function setup(latencyMs = 1000) {
  let clock = 1_000_000;
  const provider = createMockProvider({ latencyMs, now: () => clock });
  return { provider, advance: (ms: number) => (clock += ms) };
}

describe('mock provider', () => {
  it('validates duration and image', () => {
    const { provider } = setup();
    expect(provider.validate(model, settings())).toEqual({ ok: true });
    expect(provider.validate(model, settings({ durationSeconds: 7 }))).toMatchObject({ ok: false });
    expect(provider.validate(model, settings({ startImageUrl: '' }))).toMatchObject({ ok: false });
  });

  it('costs nothing', () => {
    expect(setup().provider.estimateCostMicros(model, settings())).toBe(0n);
  });

  it('a job goes IN_QUEUE → IN_PROGRESS → COMPLETED and then gives a playable mp4', async () => {
    const { provider, advance } = setup(1000);
    const { requestId } = await provider.submit({
      model,
      settings: settings(),
      providerJobId: 'j',
    });
    const ref = { model, requestId };
    expect(await provider.getStatus(ref)).toBe('IN_QUEUE');
    advance(500);
    expect(await provider.getStatus(ref)).toBe('IN_PROGRESS');
    await expect(provider.getResult(ref)).rejects.toThrow();
    advance(600);
    expect(await provider.getStatus(ref)).toBe('COMPLETED');
    const result = await provider.getResult(ref);
    const video = await provider.download(result);
    expect(video.contentType).toBe('video/mp4');
    expect(Buffer.from(video.bytes.subarray(4, 8)).toString('ascii')).toBe('ftyp');
    expect(result.fileSize).toBe(video.bytes.byteLength);
  });

  it('a prompt with the fail marker ends FAILED', async () => {
    const { provider, advance } = setup(100);
    const { requestId } = await provider.submit({
      model,
      settings: settings({ prompt: `boom ${MOCK_FAIL_MARKER}` }),
      providerJobId: 'j',
    });
    advance(200);
    expect(await provider.getStatus({ model, requestId })).toBe('FAILED');
  });

  it('rejects unknown request ids and foreign video urls', async () => {
    const { provider } = setup();
    await expect(provider.getStatus({ model, requestId: 'nope' })).rejects.toThrow();
    await expect(
      provider.download({ videoUrl: 'https://evil.example/v.mp4', raw: {} }),
    ).rejects.toThrow();
  });

  it('createVideoProvider builds mock and refuses fal until it exists', async () => {
    expect((await createVideoProvider('mock', { mockLatencyMs: 0 })).key).toBe('mock');
    await expect(createVideoProvider('fal', { mockLatencyMs: 0 })).rejects.toThrow();
  });
});
