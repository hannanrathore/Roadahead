import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { getFirebaseAuthClient } from './client';

export interface AuthUser {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
  providerId: string | null;
}

export interface MappedAuthError {
  code: string;
  message: string;
  cancelled: boolean;
}

export function mapAuthError(err: unknown): MappedAuthError {
  const rawCode =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : 'auth/unknown';

  switch (rawCode) {
    case 'auth/popup-closed-by-user':
      return {
        code: rawCode,
        message: 'Sign-in popup was closed before completing sign-in.',
        cancelled: true,
      };
    case 'auth/cancelled-popup-request':
      return {
        code: rawCode,
        message: 'Previous sign-in request was cancelled.',
        cancelled: true,
      };
    case 'auth/popup-blocked':
      return {
        code: rawCode,
        message: 'Sign-in popup was blocked by your browser. Allow popups for this site and try again.',
        cancelled: false,
      };
    case 'auth/unauthorized-domain':
      return {
        code: rawCode,
        message: 'This domain is not yet authorized for Google sign-in in the Firebase project settings.',
        cancelled: false,
      };
    case 'auth/network-request-failed':
      return {
        code: rawCode,
        message: 'Network error during Google sign-in. Check your connection — guest access and offline packs remain available.',
        cancelled: false,
      };
    case 'auth/operation-not-allowed':
      return {
        code: rawCode,
        message: 'Google sign-in is not enabled for this Firebase project.',
        cancelled: false,
      };
    case 'auth/account-exists-with-different-credential':
      return {
        code: rawCode,
        message: 'An account already exists with this email using a different sign-in method.',
        cancelled: false,
      };
    case 'auth/too-many-requests':
      return {
        code: rawCode,
        message: 'Too many sign-in attempts. Please wait a moment and try again.',
        cancelled: false,
      };
    default: {
      const fallbackMsg =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to complete authentication. Guest access remains active.';
      return {
        code: rawCode,
        message: fallbackMsg,
        cancelled: false,
      };
    }
  }
}

function toAuthUser(user: User): AuthUser {
  const primaryProvider = user.providerData[0]?.providerId ?? null;
  return {
    uid: user.uid,
    displayName: user.displayName ?? null,
    email: user.email ?? null,
    photoURL: user.photoURL ?? null,
    providerId: primaryProvider,
  };
}

export function getAuthAvailability(): { available: boolean; reason: string | null } {
  const client = getFirebaseAuthClient();
  return {
    available: client.available,
    reason: client.reason,
  };
}

export function subscribeToAuthState(
  onUserChange: (user: AuthUser | null) => void,
  onError?: (error: MappedAuthError) => void
): () => void {
  const client = getFirebaseAuthClient();
  if (!client.available || !client.auth) {
    onUserChange(null);
    return () => undefined;
  }

  return onAuthStateChanged(
    client.auth,
    (firebaseUser) => {
      onUserChange(firebaseUser ? toAuthUser(firebaseUser) : null);
    },
    (err) => {
      onError?.(mapAuthError(err));
    }
  );
}

export async function signInWithGooglePopup(): Promise<AuthUser> {
  const client = getFirebaseAuthClient();
  if (!client.available || !client.auth) {
    throw new Error(client.reason ?? 'Google sign-in is not configured in this build.');
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  const credential = await signInWithPopup(client.auth, provider);
  return toAuthUser(credential.user);
}

export async function signOutCurrentUser(): Promise<void> {
  const client = getFirebaseAuthClient();
  if (!client.available || !client.auth) {
    return;
  }

  await firebaseSignOut(client.auth);
}
