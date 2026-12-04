import { z } from 'zod';

/**
 * Versions of the legal documents a user consents to. PLACEHOLDERS until the real Terms and
 * Privacy Policy exist (docs/COMPLIANCE_CHECKLIST.md). Bump a version when the text changes:
 * users whose latest consent has an older version are asked again.
 */
export const CURRENT_TERMS_VERSION = '2026-12-01';
export const CURRENT_PRIVACY_VERSION = '2026-12-01';

export const consentRequestSchema = z.object({
  termsVersion: z.string().min(1).max(32),
  privacyVersion: z.string().min(1).max(32),
  mediaProcessingConsent: z.boolean(),
});

export type ConsentRequest = z.infer<typeof consentRequestSchema>;

export interface SessionResponse {
  userId: string;
  /** True only for the request that created the account. */
  isNew: boolean;
  consent: {
    required: boolean;
    termsVersion: string;
    privacyVersion: string;
  };
}
