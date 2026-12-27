import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import { getFirebaseConfigResolution } from './config';

export interface FirebaseAuthClientState {
  available: boolean;
  app: FirebaseApp | null;
  auth: Auth | null;
  reason: string | null;
}

export interface FirebaseFirestoreClientState {
  available: boolean;
  app: FirebaseApp | null;
  db: Firestore | null;
  databaseId: string | null;
  reason: string | null;
}

let cachedAuthClient: FirebaseAuthClientState | null = null;
let cachedFirestoreClient: FirebaseFirestoreClientState | null = null;

/**
 * Lazily initializes the Firebase App and Auth client only when all required
 * VITE_FIREBASE_* environment variables are present.
 * Never throws when configuration is missing or initialization fails.
 */
export function getFirebaseAuthClient(): FirebaseAuthClientState {
  if (cachedAuthClient) {
    return cachedAuthClient;
  }

  const resolution = getFirebaseConfigResolution();
  if (!resolution.configured || !resolution.config) {
    cachedAuthClient = {
      available: false,
      app: null,
      auth: null,
      reason: resolution.reason ?? 'Firebase configuration is not available. Guest access remains active.',
    };
    return cachedAuthClient;
  }

  try {
    const app = getApps().length > 0 ? getApp() : initializeApp(resolution.config);
    const auth = getAuth(app);
    cachedAuthClient = {
      available: true,
      app,
      auth,
      reason: null,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unable to initialize Firebase Authentication.';
    cachedAuthClient = {
      available: false,
      app: null,
      auth: null,
      reason: `Firebase Authentication could not start (${detail}). Guest access remains active.`,
    };
  }

  return cachedAuthClient;
}

/**
 * Lazily loads and initializes Cloud Firestore using the existing FirebaseApp singleton
 * and explicitly configured `databaseId` (defaulting to `(default)`).
 * Dynamically importing `firebase/firestore` keeps the SDK out of the guest startup bundle.
 */
export async function getFirebaseFirestoreClient(): Promise<FirebaseFirestoreClientState> {
  if (cachedFirestoreClient) {
    return cachedFirestoreClient;
  }

  const resolution = getFirebaseConfigResolution();
  const authClient = getFirebaseAuthClient();

  if (!authClient.available || !authClient.app || !resolution.config) {
    cachedFirestoreClient = {
      available: false,
      app: null,
      db: null,
      databaseId: null,
      reason:
        authClient.reason ??
        resolution.reason ??
        'Cloud Firestore is not available in this build. Local features remain active.',
    };
    return cachedFirestoreClient;
  }

  const databaseId = resolution.config.databaseId || '(default)';

  try {
    const { getFirestore } = await import('firebase/firestore');
    const db = getFirestore(authClient.app, databaseId);
    cachedFirestoreClient = {
      available: true,
      app: authClient.app,
      db,
      databaseId,
      reason: null,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unable to initialize Cloud Firestore.';
    cachedFirestoreClient = {
      available: false,
      app: authClient.app,
      db: null,
      databaseId,
      reason: `Cloud Firestore could not start (${detail}). You remain signed in and local features stay active.`,
    };
  }

  return cachedFirestoreClient;
}

