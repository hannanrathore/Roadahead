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
  errorCode?: string | null;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    authenticated: boolean;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    hasTenantId?: boolean;
    providerIds?: string[];
  };
}

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g;
const USERS_PATH_PATTERN = /\b(users)\/[^/\s"'`]+/g;

function extractErrorCode(error: unknown): string | null {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string'
  ) {
    return (error as { code: string }).code;
  }
  return null;
}

function redactDiagnosticText(value: string, currentUid?: string | null): string {
  let sanitized = value.replace(EMAIL_PATTERN, '[redacted-email]');
  if (currentUid) {
    sanitized = sanitized.split(currentUid).join('[redacted-uid]');
  }
  return sanitized.replace(USERS_PATH_PATTERN, '$1/[redacted-uid]');
}

function redactFirestorePath(path: string | null): string | null {
  if (!path) return null;
  return path.replace(USERS_PATH_PATTERN, '$1/[redacted-uid]');
}

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const currentUser = getFirebaseAuthClient().auth?.currentUser ?? null;
  const currentUid = currentUser?.uid ?? null;
  const rawMessage = error instanceof Error ? error.message : String(error);
  const redactedPath =
    path && currentUid ? path.split(currentUid).join('[redacted-uid]') : path;

  return {
    error: redactDiagnosticText(rawMessage, currentUid),
    errorCode: extractErrorCode(error),
    operationType,
    path: redactedPath,
    authInfo: {
      authenticated: Boolean(currentUser),
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      hasTenantId: Boolean(currentUser?.tenantId),
      providerIds:
        currentUser?.providerData
          ?.map((provider) => provider.providerId)
          .filter((providerId): providerId is string => typeof providerId === 'string' && providerId.length > 0) ?? [],
    },
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  const safeErrInfo: FirestoreErrorInfo = {
    ...errInfo,
    path: redactFirestorePath(errInfo.path),
  };
  console.error('Firestore Error:', JSON.stringify(safeErrInfo));
  throw new Error(JSON.stringify(safeErrInfo));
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
