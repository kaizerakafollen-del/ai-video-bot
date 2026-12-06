import { describe, expect, it } from 'vitest';
import { GenerationError } from './errors.js';
import { MAX_IMAGE_BYTES, detectImage } from './images.js';

function withHeader(header: number[], size = 200): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(header);
  return bytes;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    return err instanceof GenerationError ? err.code : 'OTHER';
  }
  return undefined;
}

describe('detectImage', () => {
  it('recognises JPEG, PNG and WebP by their bytes', () => {
    expect(detectImage(withHeader([0xff, 0xd8, 0xff, 0xe0]))).toEqual({
      mimeType: 'image/jpeg',
      extension: 'jpg',
    });
    expect(detectImage(withHeader(PNG))).toEqual({ mimeType: 'image/png', extension: 'png' });
    expect(detectImage(withHeader(WEBP))).toEqual({ mimeType: 'image/webp', extension: 'webp' });
  });

  it('rejects other formats, even if they look like images by name', () => {
    expect(codeOf(() => detectImage(withHeader([0x47, 0x49, 0x46, 0x38])))).toBe('INVALID_IMAGE'); // GIF
    expect(codeOf(() => detectImage(withHeader([0x3c, 0x73, 0x76, 0x67])))).toBe('INVALID_IMAGE'); // <svg
    expect(codeOf(() => detectImage(withHeader([0x25, 0x50, 0x44, 0x46])))).toBe('INVALID_IMAGE'); // PDF
  });

  it('rejects RIFF files that are not WebP', () => {
    const wav = withHeader([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
    expect(codeOf(() => detectImage(wav))).toBe('INVALID_IMAGE');
  });

  it('rejects tiny and oversized files', () => {
    expect(codeOf(() => detectImage(withHeader(PNG, 10)))).toBe('INVALID_IMAGE');
    expect(codeOf(() => detectImage(new Uint8Array(0)))).toBe('INVALID_IMAGE');
    expect(codeOf(() => detectImage(withHeader(PNG, MAX_IMAGE_BYTES + 1)))).toBe('IMAGE_TOO_LARGE');
    expect(detectImage(withHeader(PNG, MAX_IMAGE_BYTES)).mimeType).toBe('image/png');
  });
});
