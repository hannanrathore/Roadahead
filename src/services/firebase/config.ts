export interface FirebaseClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  messagingSenderId: string;
  appId: string;
  databaseId: string;
}

export interface FirebaseConfigResolution {
  configured: boolean;
  config: FirebaseClientConfig | null;
  missingKeys: string[];
  reason: string | null;
}

type EnvRecord = Partial<Record<string, unknown>>;

const REQUIRED_FIELDS: Array<{ envKey: string; field: keyof Omit<FirebaseClientConfig, 'databaseId'> }> = [
  { envKey: 'VITE_FIREBASE_API_KEY', field: 'apiKey' },
  { envKey: 'VITE_FIREBASE_AUTH_DOMAIN', field: 'authDomain' },
  { envKey: 'VITE_FIREBASE_PROJECT_ID', field: 'projectId' },
  { envKey: 'VITE_FIREBASE_MESSAGING_SENDER_ID', field: 'messagingSenderId' },
  { envKey: 'VITE_FIREBASE_APP_ID', field: 'appId' },
];

function readTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Resolves and validates Firebase web client configuration from a Vite-style env record.
 * Pure helper with no side effects so it can be unit-tested offline.
 */
export function resolveFirebaseConfig(env: EnvRecord | null | undefined): FirebaseConfigResolution {
  const source = env ?? {};
  const missingKeys: string[] = [];

  for (const { envKey } of REQUIRED_FIELDS) {
    if (!readTrimmedString(source[envKey])) {
      missingKeys.push(envKey);
    }
  }

  if (missingKeys.length > 0) {
    return {
      configured: false,
      config: null,
      missingKeys,
      reason: `Google sign-in is unavailable until Firebase web configuration is set (${missingKeys.join(', ')}). Guest access remains fully active.`,
    };
  }

  const rawDatabaseId = readTrimmedString(source.VITE_FIREBASE_DATABASE_ID);

  return {
    configured: true,
    config: {
      apiKey: readTrimmedString(source.VITE_FIREBASE_API_KEY),
      authDomain: readTrimmedString(source.VITE_FIREBASE_AUTH_DOMAIN),
      projectId: readTrimmedString(source.VITE_FIREBASE_PROJECT_ID),
      messagingSenderId: readTrimmedString(source.VITE_FIREBASE_MESSAGING_SENDER_ID),
      appId: readTrimmedString(source.VITE_FIREBASE_APP_ID),
      databaseId: rawDatabaseId || '(default)',
    },
    missingKeys: [],
    reason: null,
  };
}

let cachedResolution: FirebaseConfigResolution | null = null;

/**
 * Reads Firebase configuration from Vite build-time environment variables.
 * Never throws when env vars are missing.
 */
export function getFirebaseConfigResolution(): FirebaseConfigResolution {
  if (cachedResolution) {
    return cachedResolution;
  }

  const viteEnv: EnvRecord =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env as EnvRecord)
      : {};

  cachedResolution = resolveFirebaseConfig(viteEnv);
  return cachedResolution;
}

export function isFirebaseConfigured(): boolean {
  return getFirebaseConfigResolution().configured;
}
