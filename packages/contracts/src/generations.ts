import { z } from 'zod';

export const createGenerationRequestSchema = z.object({
  assetId: z.uuid(),
  prompt: z.string().max(2500).optional(),
  durationSeconds: z.number().int().min(1).max(60),
  modelId: z.string().min(1).max(128).optional(),
  /** A ready-made template from the catalogue: the prompt is not needed, the template decides. */
  templateSlug: z
    .string()
    .regex(/^[a-z0-9_]{1,64}$/)
    .optional(),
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

export type TemplateCategory = 'dance' | 'meme' | 'transform' | 'adventure';

export interface TemplateView {
  slug: string;
  /** Shown in the "Тренды" row of the home screen. */
  trending: boolean;
  title: string;
  description?: string;
  category: string;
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
  templateSlug?: string;
  errorCode?: string;
}

export interface UploadResponse {
  assetId: string;
}

/** "Мой референс": a saved photo the user can reuse as the input of a video (up to 3 per user). */
export const MAX_REFERENCES = 3;

export const addReferenceRequestSchema = z.object({ assetId: z.uuid() });
export type AddReferenceRequest = z.infer<typeof addReferenceRequestSchema>;

export const referenceIdParamsSchema = z.object({ id: z.uuid() });

export interface ReferenceView {
  id: string;
  /** Pass this as `assetId` of a new generation to use the saved photo. */
  assetId: string;
  createdAt: string;
}
