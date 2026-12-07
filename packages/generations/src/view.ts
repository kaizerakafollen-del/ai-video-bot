import type { GenerationStatus } from '@avp/db';

/** What the Mini App sees: three states are enough for the UI. */
export type PublicStatus = 'PROCESSING' | 'DONE' | 'FAILED';

export interface GenerationView {
  id: string;
  status: PublicStatus;
  priceCredits: number;
  durationSeconds: number;
  createdAt: string;
  /** The catalogue template the video was made from (none for a free-form video). */
  templateSlug?: string;
  /** Machine-readable reason for FAILED (never provider internals). */
  errorCode?: string;
}

export interface ModelView {
  modelId: string;
  name: string;
  description?: string;
  durations: number[];
  /** Credits by duration in seconds. */
  prices: Record<string, number>;
}

export interface TemplateView {
  slug: string;
  trending: boolean;
  title: string;
  description?: string;
  category: string;
  durations: number[];
  /** Credits by duration in seconds. */
  prices: Record<string, number>;
}

export const ACTIVE_STATUSES: GenerationStatus[] = [
  'RESERVED',
  'QUEUED',
  'SUBMITTED',
  'PROCESSING',
];

export function publicStatus(status: GenerationStatus): PublicStatus {
  if (status === 'SUCCEEDED') return 'DONE';
  if ((ACTIVE_STATUSES as string[]).includes(status)) return 'PROCESSING';
  // DRAFT / QUOTED / AWAITING_CONFIRMATION exist only inside the creating transaction.
  if (status === 'DRAFT' || status === 'QUOTED' || status === 'AWAITING_CONFIRMATION') {
    return 'PROCESSING';
  }
  return 'FAILED';
}

export interface ReferenceView {
  id: string;
  assetId: string;
  createdAt: string;
}
