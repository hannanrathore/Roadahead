import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  syncSignedInUserProfile,
  syncUserProfileWithStore,
  type StoredUserProfileRecord,
  type UserProfileStore,
} from '../src/services/community/userProfileService.ts';
import {
  isValidProfileUid,
  sanitizeUserProfileFields,
  USER_PROFILE_ALLOWED_KEYS,
} from '../src/services/community/userProfileValidation.ts';
import {
  buildFirestoreErrorInfo,
  OperationType,
  toUserFriendlyFirestoreError,
} from '../src/services/firebase/firestoreErrors.ts';

function createInMemoryProfileStore() {
  const docs = new Map<string, StoredUserProfileRecord>();
  let clock = 1000;
  const calls: Array<{ op: 'get' | 'create' | 'update'; uid: string }> = [];

  const nextIso = () => new Date(Date.UTC(2026, 11, 25, 0, 0, ++clock)).toISOString();

  const store: UserProfileStore = {
    async getProfile(uid) {
      calls.push({ op: 'get', uid });
      const found = docs.get(uid);
      return found ? { ...found } : null;
    },
    async createProfile(uid, fields) {
      calls.push({ op: 'create', uid });
      const now = nextIso();
      docs.set(uid, {
        uid,
        displayName: fields.displayName,
        email: fields.email,
        photoURL: fields.photoURL,
        createdAt: now,
        updatedAt: now,
      });
    },
    async updateProfile(uid, fields) {
      calls.push({ op: 'update', uid });
      const existing = docs.get(uid);
      if (!existing) {
        throw new Error('Document does not exist');
      }
      docs.set(uid, {
        uid: existing.uid,
        displayName: fields.displayName,
        email: fields.email,
        photoURL: fields.photoURL,
        createdAt: existing.createdAt,
        updatedAt: nextIso(),
      });
    },
  };

  return { docs, calls, store };
}

test('new Google user creates users/{uid} with exactly the 6 allowed fields', async () => {
  const { docs, calls, store } = createInMemoryProfileStore();

  const result = await syncUserProfileWithStore(
    {
      uid: 'user-alpha-123',
      displayName: '  Alex Traveller  ',
      email: 'alex@example.com',
      photoURL: 'https://lh3.googleusercontent.com/a/avatar.png',
    },
    'user-alpha-123',
    store
  );

  assert.equal(result.action, 'created');
  assert.equal(result.profile.uid, 'user-alpha-123');
  assert.equal(result.profile.displayName, 'Alex Traveller');
  assert.equal(result.profile.email, 'alex@example.com');
  assert.equal(result.profile.photoURL, 'https://lh3.googleusercontent.com/a/avatar.png');
  assert.ok(result.profile.createdAt);
  assert.equal(result.profile.createdAt, result.profile.updatedAt);

  const stored = docs.get('user-alpha-123');
  assert.ok(stored);
  assert.deepEqual(Object.keys(stored).sort(), [...USER_PROFILE_ALLOWED_KEYS].sort());
  assert.deepEqual(
    calls.map((c) => c.op),
    ['get', 'create', 'get']
  );
});

test('returning Google user updates profile fields and updatedAt without overwriting createdAt or uid', async () => {
  const { docs, calls, store } = createInMemoryProfileStore();

  const first = await syncUserProfileWithStore(
    {
      uid: 'user-beta-456',
      displayName: 'Jordan Old',
      email: 'jordan@example.com',
      photoURL: 'https://lh3.googleusercontent.com/a/old.png',
    },
    'user-beta-456',
    store
  );

  const second = await syncUserProfileWithStore(
    {
      uid: 'user-beta-456',
      displayName: 'Jordan Updated',
      email: 'jordan.new@example.com',
      photoURL: 'https://lh3.googleusercontent.com/a/new.png',
    },
    'user-beta-456',
    store
  );

  assert.equal(second.action, 'updated');
  assert.equal(second.profile.uid, first.profile.uid);
  assert.equal(second.profile.createdAt, first.profile.createdAt);
  assert.notEqual(second.profile.updatedAt, first.profile.updatedAt);
  assert.equal(second.profile.displayName, 'Jordan Updated');
  assert.equal(second.profile.email, 'jordan.new@example.com');
  assert.equal(second.profile.photoURL, 'https://lh3.googleusercontent.com/a/new.png');

  const stored = docs.get('user-beta-456');
  assert.ok(stored);
  assert.deepEqual(Object.keys(stored).sort(), [...USER_PROFILE_ALLOWED_KEYS].sort());
  assert.equal(calls.filter((c) => c.op === 'create').length, 1);
  assert.equal(calls.filter((c) => c.op === 'update').length, 1);
});

test('signed-out guest never triggers profile read or write', async () => {
  const { calls, store } = createInMemoryProfileStore();

  await assert.rejects(
    () => syncUserProfileWithStore(null, 'user-alpha-123', store),
    /Authentication is required/
  );
  assert.equal(calls.length, 0);

  const safeOutcome = await syncSignedInUserProfile(null);
  assert.equal(safeOutcome.ok, false);
  assert.equal(safeOutcome.action, null);
  assert.equal(safeOutcome.profile, null);
  assert.equal(safeOutcome.errorMessage, null);
});

test('user cannot read or modify another user profile', async () => {
  const { calls, store } = createInMemoryProfileStore();

  await assert.rejects(
    () =>
      syncUserProfileWithStore(
        {
          uid: 'user-owner-1',
          displayName: 'Owner',
          email: 'owner@example.com',
          photoURL: null,
        },
        'user-other-2',
        store
      ),
    /only access or modify their own profile/
  );
  assert.equal(calls.length, 0);
});

test('sanitization rejects non-HTTPS photo URLs, malformed emails, and oversized strings', () => {
  const sanitized = sanitizeUserProfileFields({
    displayName: 'A'.repeat(200),
    email: 'not-an-email',
    photoURL: 'javascript:alert(1)',
  });

  assert.equal(sanitized.displayName?.length, 120);
  assert.equal(sanitized.email, null);
  assert.equal(sanitized.photoURL, null);

  assert.equal(isValidProfileUid('valid_UID-123'), true);
  assert.equal(isValidProfileUid('bad/path'), false);
  assert.equal(isValidProfileUid(''), false);
  assert.equal(isValidProfileUid('x'.repeat(129)), false);
});

test('Firestore unavailable or permission-denied fails gracefully without throwing in safe sync', async () => {
  const outcome = await syncSignedInUserProfile({
    uid: 'user-offline-1',
    displayName: 'Offline Traveller',
    email: 'offline@example.com',
    photoURL: null,
    providerId: 'google.com',
  });

  assert.equal(outcome.ok, false);
  assert.equal(outcome.profile, null);
  assert.ok(outcome.errorMessage);
  assert.ok(outcome.errorMessage.includes('remain signed in') || outcome.errorMessage.includes('Guest access'));

  const permissionMsg = toUserFriendlyFirestoreError(
    Object.assign(new Error('Missing or insufficient permissions'), { code: 'permission-denied' })
  );
  assert.ok(permissionMsg.includes('remain signed in'));

  const quotaMsg = toUserFriendlyFirestoreError(
    Object.assign(new Error('Quota exceeded'), { code: 'resource-exhausted' })
  );
  assert.ok(quotaMsg.includes('remain signed in'));

  const errInfo = buildFirestoreErrorInfo(new Error('denied'), OperationType.GET, 'users/abc');
  assert.equal(errInfo.operationType, OperationType.GET);
  assert.equal(errInfo.path, 'users/abc');
  assert.equal(errInfo.error, 'denied');
});

test('firestore.rules and firebase-blueprint.json stay synchronized and enforce strict owner-only access', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
  const rules = fs.readFileSync(rulesPath, 'utf8');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
    entities: { UserProfile: { required: string[]; properties: Record<string, unknown> } };
    firestore: Record<string, unknown>;
  };

  assert.deepEqual(
    Object.keys(blueprint.entities.UserProfile.properties).sort(),
    [...USER_PROFILE_ALLOWED_KEYS].sort()
  );
  assert.deepEqual(
    [...blueprint.entities.UserProfile.required].sort(),
    [...USER_PROFILE_ALLOWED_KEYS].sort()
  );
  assert.ok('/users/{uid}' in blueprint.firestore);

  assert.ok(rules.includes("rules_version = '2';"));
  assert.ok(rules.includes('allow read, write: if false;'));
  assert.ok(rules.includes('match /users/{uid}'));
  assert.ok(rules.includes('allow get: if isVerifiedUser() && isValidId(uid) && isOwner(uid);'));
  assert.ok(rules.includes('allow list: if false;'));
  assert.ok(rules.includes('allow delete: if false;'));
  assert.ok(rules.includes('incoming().uid == existing().uid'));
  assert.ok(rules.includes('incoming().createdAt == existing().createdAt'));
  assert.ok(rules.includes('incoming().createdAt == request.time'));
  assert.ok(rules.includes('incoming().updatedAt == request.time'));
  assert.ok(rules.includes('data.keys().hasAll(['));
  assert.ok(rules.includes('data.keys().hasOnly(['));
  assert.ok(rules.includes('affectedKeys().hasOnly(['));
  assert.ok(rules.includes('isValidUserProfile(incoming(), uid)'));
  assert.ok(rules.includes("request.auth.token.email_verified == true"));
  assert.ok(rules.includes('val == request.auth.token.email'));
  assert.ok(!rules.includes('allow read: if isSignedIn();'));
  assert.ok(!rules.includes('allow write: if isSignedIn();'));
});
