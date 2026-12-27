import type { AuthUser } from '../firebase/authService';
import { getFirebaseFirestoreClient } from '../firebase/client';
import {
  handleFirestoreError,
  OperationType,
  toUserFriendlyFirestoreError,
} from '../firebase/firestoreErrors';
import {
  isValidProfileUid,
  sanitizeUserProfileFields,
  type SanitizedUserProfileFields,
} from './userProfileValidation';

export interface UserProfile {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface StoredUserProfileRecord {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface UserProfileStore {
  getProfile(uid: string): Promise<StoredUserProfileRecord | null>;
  createProfile(uid: string, fields: SanitizedUserProfileFields): Promise<void>;
  updateProfile(uid: string, fields: SanitizedUserProfileFields): Promise<void>;
}

export interface SyncUserProfileResult {
  action: 'created' | 'updated';
  profile: UserProfile;
}

export interface SafeSyncUserProfileOutcome {
  ok: boolean;
  action: 'created' | 'updated' | null;
  profile: UserProfile | null;
  errorMessage: string | null;
  rawError?: unknown;
}

function timestampToIso(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  if (
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    try {
      const date = (value as { toDate: () => Date }).toDate();
      return date instanceof Date ? date.toISOString() : null;
    } catch {
      return null;
    }
  }
  return null;
}

function toUserProfile(record: StoredUserProfileRecord): UserProfile {
  return {
    uid: record.uid,
    displayName: record.displayName ?? null,
    email: record.email ?? null,
    photoURL: record.photoURL ?? null,
    createdAt: timestampToIso(record.createdAt),
    updatedAt: timestampToIso(record.updatedAt),
  };
}

/**
 * Pure, testable profile sync orchestration.
 * - Rejects unauthenticated or invalid/cross-user UID requests.
 * - Stores ONLY the 6 approved fields (uid, displayName, email, photoURL, createdAt, updatedAt).
 * - Preserves createdAt on returning sign-ins and updates updatedAt.
 */
export async function syncUserProfileWithStore(
  authUser: Pick<AuthUser, 'uid' | 'displayName' | 'email' | 'photoURL'> | null,
  targetUid: string,
  store: UserProfileStore
): Promise<SyncUserProfileResult> {
  if (!authUser || !isValidProfileUid(authUser.uid)) {
    throw new Error('Authentication is required to sync a user profile.');
  }
  if (!isValidProfileUid(targetUid) || authUser.uid !== targetUid) {
    throw new Error('Users may only access or modify their own profile.');
  }

  const sanitized = sanitizeUserProfileFields({
    displayName: authUser.displayName,
    email: authUser.email,
    photoURL: authUser.photoURL,
  });

  const existing = await store.getProfile(targetUid);
  if (!existing) {
    await store.createProfile(targetUid, sanitized);
    const created = await store.getProfile(targetUid);
    return {
      action: 'created',
      profile: created
        ? toUserProfile(created)
        : {
            uid: targetUid,
            displayName: sanitized.displayName,
            email: sanitized.email,
            photoURL: sanitized.photoURL,
            createdAt: null,
            updatedAt: null,
          },
    };
  }

  await store.updateProfile(targetUid, sanitized);
  const updated = await store.getProfile(targetUid);
  return {
    action: 'updated',
    profile: updated
      ? toUserProfile(updated)
      : {
          uid: targetUid,
          displayName: sanitized.displayName,
          email: sanitized.email,
          photoURL: sanitized.photoURL,
          createdAt: timestampToIso(existing.createdAt),
          updatedAt: null,
        },
  };
}

async function createFirestoreUserProfileStore(): Promise<UserProfileStore> {
  const client = await getFirebaseFirestoreClient();
  if (!client.available || !client.db) {
    throw new Error(
      client.reason ?? 'Cloud Firestore is unavailable. You remain signed in.'
    );
  }
  const db = client.db;
  const firestore = await import('firebase/firestore');

  return {
    async getProfile(uid: string): Promise<StoredUserProfileRecord | null> {
      const path = `users/${uid}`;
      try {
        const snapshot = await firestore.getDoc(firestore.doc(db, 'users', uid));
        if (!snapshot.exists()) {
          return null;
        }
        const data = snapshot.data() as Record<string, unknown>;
        return {
          uid: typeof data.uid === 'string' ? data.uid : uid,
          displayName: typeof data.displayName === 'string' ? data.displayName : null,
          email: typeof data.email === 'string' ? data.email : null,
          photoURL: typeof data.photoURL === 'string' ? data.photoURL : null,
          createdAt:
            data.createdAt instanceof firestore.Timestamp ? data.createdAt : data.createdAt ?? null,
          updatedAt:
            data.updatedAt instanceof firestore.Timestamp ? data.updatedAt : data.updatedAt ?? null,
        };
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, path);
      }
    },

    async createProfile(uid: string, fields: SanitizedUserProfileFields): Promise<void> {
      const path = `users/${uid}`;
      try {
        // Explicit 6-field payload only — no tokens, passwords, or extra Google account metadata.
        await firestore.setDoc(firestore.doc(db, 'users', uid), {
          uid,
          displayName: fields.displayName,
          email: fields.email,
          photoURL: fields.photoURL,
          createdAt: firestore.serverTimestamp(),
          updatedAt: firestore.serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },

    async updateProfile(uid: string, fields: SanitizedUserProfileFields): Promise<void> {
      const path = `users/${uid}`;
      try {
        // Never overwrite uid or createdAt on returning sign-ins.
        await firestore.updateDoc(firestore.doc(db, 'users', uid), {
          displayName: fields.displayName,
          email: fields.email,
          photoURL: fields.photoURL,
          updatedAt: firestore.serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
  };
}

/**
 * Safely creates or updates `users/{uid}` for the signed-in Google user.
 * Never throws or signs the user out when Firestore is offline, unavailable,
 * or blocked by security rules.
 */
export async function syncSignedInUserProfile(
  authUser: AuthUser | null
): Promise<SafeSyncUserProfileOutcome> {
  if (!authUser) {
    return {
      ok: false,
      action: null,
      profile: null,
      errorMessage: null,
    };
  }

  const client = await getFirebaseFirestoreClient();
  if (!client.available || !client.db) {
    return {
      ok: false,
      action: null,
      profile: null,
      errorMessage:
        client.reason ??
        'Cloud Firestore is unavailable. You remain signed in and local features stay active.',
    };
  }

  try {
    const store = await createFirestoreUserProfileStore();
    const result = await syncUserProfileWithStore(authUser, authUser.uid, store);
    return {
      ok: true,
      action: result.action,
      profile: result.profile,
      errorMessage: null,
    };
  } catch (err) {
    return {
      ok: false,
      action: null,
      profile: null,
      errorMessage: toUserFriendlyFirestoreError(err),
      rawError: err,
    };
  }
}
