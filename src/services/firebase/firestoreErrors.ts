import { getFirebaseAuthClient } from './client';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const currentUser = getFirebaseAuthClient().auth?.currentUser ?? null;

  return {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId ?? null,
          email: provider.email ?? null,
        })) ?? [],
    },
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function toUserFriendlyFirestoreError(error: unknown): string {
  const rawCode =
    error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : '';

  const rawMessage = error instanceof Error ? error.message : String(error);
  const combined = `${rawCode} ${rawMessage}`.toLowerCase();

  if (combined.includes('permission-denied') || combined.includes('missing or insufficient permissions')) {
    return 'Cloud profile access was denied by Firestore security rules. You remain signed in and local features stay active.';
  }
  if (combined.includes('quota exceeded') || combined.includes('resource-exhausted')) {
    return 'Firestore daily free-tier quota was reached. You remain signed in; profile sync can be retried after quota resets.';
  }
  if (combined.includes('unavailable') || combined.includes('offline') || combined.includes('network')) {
    return 'Cloud Firestore is currently unreachable. You remain signed in and offline features continue working.';
  }
  if (combined.includes('unauthenticated')) {
    return 'Please sign in again to sync your cloud profile.';
  }

  return 'Unable to sync your cloud profile right now. You remain signed in and local features stay active.';
}
