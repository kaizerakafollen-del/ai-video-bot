export type GenerationErrorCode =
  | 'INVALID_IMAGE'
  | 'IMAGE_TOO_LARGE'
  | 'ASSET_NOT_FOUND'
  | 'MODEL_NOT_FOUND'
  | 'TEMPLATE_NOT_FOUND'
  | 'INVALID_DURATION'
  | 'PROMPT_TOO_LONG'
  | 'INSUFFICIENT_FUNDS'
  | 'TOO_MANY_ACTIVE'
  | 'GENERATION_NOT_FOUND'
  | 'ENQUEUE_FAILED'
  | 'REFERENCE_NOT_FOUND'
  | 'REFERENCE_LIMIT';

export class GenerationError extends Error {
  constructor(
    readonly code: GenerationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'GenerationError';
  }
}
