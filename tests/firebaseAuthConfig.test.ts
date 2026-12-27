import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveFirebaseConfig } from '../src/services/firebase/config.ts';
import { mapAuthError } from '../src/services/firebase/authService.ts';

test('resolveFirebaseConfig disables Firebase gracefully when env vars are missing', () => {
  const result = resolveFirebaseConfig({});

  assert.equal(result.configured, false);
  assert.equal(result.config, null);
  assert.deepEqual(result.missingKeys, [
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_FIREBASE_MESSAGING_SENDER_ID',
    'VITE_FIREBASE_APP_ID',
  ]);
  assert.ok(result.reason?.includes('Guest access'));
});

test('resolveFirebaseConfig treats empty or whitespace-only values as missing', () => {
  const result = resolveFirebaseConfig({
    VITE_FIREBASE_API_KEY: '   ',
    VITE_FIREBASE_AUTH_DOMAIN: '',
    VITE_FIREBASE_PROJECT_ID: 'roadaheadfirstversion',
    VITE_FIREBASE_MESSAGING_SENDER_ID: '123456',
    VITE_FIREBASE_APP_ID: '1:123456:web:abc',
  });

  assert.equal(result.configured, false);
  assert.equal(result.config, null);
  assert.deepEqual(result.missingKeys, [
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_AUTH_DOMAIN',
  ]);
});

test('resolveFirebaseConfig resolves complete config and defaults databaseId to (default)', () => {
  const result = resolveFirebaseConfig({
    VITE_FIREBASE_API_KEY: '  test-client-key  ',
    VITE_FIREBASE_AUTH_DOMAIN: 'roadaheadfirstversion.firebaseapp.com',
    VITE_FIREBASE_PROJECT_ID: 'roadaheadfirstversion',
    VITE_FIREBASE_MESSAGING_SENDER_ID: '123456789',
    VITE_FIREBASE_APP_ID: '1:123456789:web:abcdef',
  });

  assert.equal(result.configured, true);
  assert.equal(result.missingKeys.length, 0);
  assert.equal(result.reason, null);
  assert.deepEqual(result.config, {
    apiKey: 'test-client-key',
    authDomain: 'roadaheadfirstversion.firebaseapp.com',
    projectId: 'roadaheadfirstversion',
    messagingSenderId: '123456789',
    appId: '1:123456789:web:abcdef',
    databaseId: '(default)',
  });
});

test('resolveFirebaseConfig honors explicit non-empty VITE_FIREBASE_DATABASE_ID', () => {
  const result = resolveFirebaseConfig({
    VITE_FIREBASE_API_KEY: 'test-client-key',
    VITE_FIREBASE_AUTH_DOMAIN: 'roadaheadfirstversion.firebaseapp.com',
    VITE_FIREBASE_PROJECT_ID: 'roadaheadfirstversion',
    VITE_FIREBASE_MESSAGING_SENDER_ID: '123456789',
    VITE_FIREBASE_APP_ID: '1:123456789:web:abcdef',
    VITE_FIREBASE_DATABASE_ID: ' custom-db ',
  });

  assert.equal(result.configured, true);
  assert.equal(result.config?.databaseId, 'custom-db');
});

test('mapAuthError classifies popup close as cancelled and maps common Firebase error codes', () => {
  const closed = mapAuthError({ code: 'auth/popup-closed-by-user' });
  assert.equal(closed.cancelled, true);

  const unauthorized = mapAuthError({ code: 'auth/unauthorized-domain' });
  assert.equal(unauthorized.cancelled, false);
  assert.ok(unauthorized.message.includes('not yet authorized'));

  const blocked = mapAuthError({ code: 'auth/popup-blocked' });
  assert.equal(blocked.cancelled, false);
  assert.ok(blocked.message.includes('blocked'));

  const network = mapAuthError({ code: 'auth/network-request-failed' });
  assert.equal(network.cancelled, false);
  assert.ok(network.message.includes('guest access'));

  const fallback = mapAuthError(new Error('Unexpected failure'));
  assert.equal(fallback.code, 'auth/unknown');
  assert.equal(fallback.cancelled, false);
  assert.equal(fallback.message, 'Unexpected failure');
});
