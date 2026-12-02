export const GENERATION_STATUSES = [
  'DRAFT',
  'QUOTED',
  'AWAITING_CONFIRMATION',
  'RESERVED',
  'QUEUED',
  'SUBMITTED',
  'PROCESSING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
  'TIMED_OUT',
  'REFUND_PENDING',
  'REFUNDED',
  'REVIEW_REQUIRED',
] as const;

export type GenerationStatus = (typeof GENERATION_STATUSES)[number];

/**
 * Single source of truth for allowed generation status transitions
 * (docs/ARCHITECTURE.md §5.1). Must stay in sync with the Prisma enum.
 */
export const GENERATION_TRANSITIONS: Readonly<
  Record<GenerationStatus, readonly GenerationStatus[]>
> = {
  DRAFT: ['QUOTED'],
  QUOTED: ['AWAITING_CONFIRMATION'],
  AWAITING_CONFIRMATION: ['RESERVED', 'CANCELLED'],
  RESERVED: ['QUEUED', 'REVIEW_REQUIRED'],
  REVIEW_REQUIRED: ['QUEUED', 'CANCELLED'],
  QUEUED: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['PROCESSING', 'FAILED'],
  PROCESSING: ['SUCCEEDED', 'FAILED', 'TIMED_OUT'],
  SUCCEEDED: ['REFUND_PENDING'],
  REFUND_PENDING: ['REFUNDED'],
  FAILED: [],
  CANCELLED: [],
  TIMED_OUT: [],
  REFUNDED: [],
};

export const TERMINAL_GENERATION_STATUSES: readonly GenerationStatus[] = GENERATION_STATUSES.filter(
  (s) => GENERATION_TRANSITIONS[s].length === 0,
);

export function canTransition(from: GenerationStatus, to: GenerationStatus): boolean {
  return GENERATION_TRANSITIONS[from].includes(to);
}

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: GenerationStatus,
    readonly to: GenerationStatus,
  ) {
    super(`Invalid generation transition ${from} -> ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function assertTransition(from: GenerationStatus, to: GenerationStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}
