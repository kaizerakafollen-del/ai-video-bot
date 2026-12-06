import { z } from 'zod';

export const createGenerationRequestSchema = z.object({
  assetId: z.uuid(),
  prompt: z.string().max(2500).optional(),
  durationSeconds: z.number().int().min(1).max(60),
  modelId: z.string().min(1).max(128).optional(),
  /** Client-generated id of this attempt: retrying with the same id never creates a second video. */
  requestId: z.uuid(),
});
export type CreateGenerationRequest = z.infer<typeof createGenerationRequestSchema>;

export const generationIdParamsSchema = z.object({ id: z.uuid() });

export interface ModelView {
  modelId: string;
  name: string;
  description?: string;
  durations: number[];
  /** Credits by duration in seconds. */
  prices: Record<string, number>;
}

export interface GenerationView {
  id: string;
  status: 'PROCESSING' | 'DONE' | 'FAILED';
  priceCredits: number;
  durationSeconds: number;
  createdAt: string;
  errorCode?: string;
}

export interface UploadResponse {
  assetId: string;
}
