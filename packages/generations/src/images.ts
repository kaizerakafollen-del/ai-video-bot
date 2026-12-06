import { GenerationError } from './errors.js';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MIN_IMAGE_BYTES = 100;

export interface ImageKind {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  extension: 'jpg' | 'png' | 'webp';
}

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
  signature.every((byte, i) => bytes[offset + i] === byte);

/**
 * Identifies an image by its content, never by the client's Content-Type or file name.
 * Throws GenerationError(INVALID_IMAGE | IMAGE_TOO_LARGE).
 */
export function detectImage(bytes: Uint8Array): ImageKind {
  if (bytes.byteLength > MAX_IMAGE_BYTES)
    throw new GenerationError('IMAGE_TOO_LARGE', 'image is too large');
  if (bytes.byteLength < MIN_IMAGE_BYTES)
    throw new GenerationError('INVALID_IMAGE', 'not an image');
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { mimeType: 'image/jpeg', extension: 'jpg' };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mimeType: 'image/png', extension: 'png' };
  }
  // WebP: "RIFF" <size> "WEBP"
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return { mimeType: 'image/webp', extension: 'webp' };
  }
  throw new GenerationError('INVALID_IMAGE', 'only JPEG, PNG and WebP images are supported');
}
