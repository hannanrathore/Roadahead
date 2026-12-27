/**
 * Validation constants and sanitizers synchronized verbatim with
 * `firebase-blueprint.json` and `firestore.rules`.
 *
 * Pure module with zero Firebase SDK imports so it runs safely in Node unit tests.
 */

export const USER_PROFILE_ALLOWED_KEYS = [
  'uid',
  'displayName',
  'email',
  'photoURL',
  'createdAt',
  'updatedAt',
] as const;

export const USER_PROFILE_LIMITS = {
  UID_MIN_LENGTH: 1,
  UID_MAX_LENGTH: 128,
  DISPLAY_NAME_MAX_LENGTH: 120,
  EMAIL_MAX_LENGTH: 320,
  PHOTO_URL_MAX_LENGTH: 2048,
} as const;

export const USER_PROFILE_PATTERNS = {
  UID: /^[a-zA-Z0-9_\-]+$/,
  EMAIL: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  HTTPS_URL: /^https:\/\/.*/,
} as const;

export interface SanitizedUserProfileFields {
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
}

export function isValidProfileUid(uid: unknown): uid is string {
  return (
    typeof uid === 'string' &&
    uid.length >= USER_PROFILE_LIMITS.UID_MIN_LENGTH &&
    uid.length <= USER_PROFILE_LIMITS.UID_MAX_LENGTH &&
    USER_PROFILE_PATTERNS.UID.test(uid)
  );
}

export function sanitizeDisplayName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, USER_PROFILE_LIMITS.DISPLAY_NAME_MAX_LENGTH);
}

export function sanitizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > USER_PROFILE_LIMITS.EMAIL_MAX_LENGTH) return null;
  return USER_PROFILE_PATTERNS.EMAIL.test(trimmed) ? trimmed : null;
}

export function sanitizePhotoURL(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > USER_PROFILE_LIMITS.PHOTO_URL_MAX_LENGTH) return null;
  return USER_PROFILE_PATTERNS.HTTPS_URL.test(trimmed) ? trimmed : null;
}

export function sanitizeUserProfileFields(input: {
  displayName?: unknown;
  email?: unknown;
  photoURL?: unknown;
}): SanitizedUserProfileFields {
  return {
    displayName: sanitizeDisplayName(input.displayName),
    email: sanitizeEmail(input.email),
    photoURL: sanitizePhotoURL(input.photoURL),
  };
}
