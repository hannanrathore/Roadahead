import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  setLogLevel,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { USER_PROFILE_LIMITS } from '../../src/services/community/userProfileValidation.ts';

const PROJECT_ID = 'demo-roadahead-rules';
const ALICE_UID = 'alice_uid_001';
const BOB_UID = 'bob_uid_002';

let testEnv: RulesTestEnvironment;

function parseEmulatorHost(): { host: string; port: number } {
  const raw = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8180';
  const [host, portStr] = raw.split(':');
  return {
    host: host || '127.0.0.1',
    port: Number.parseInt(portStr || '8180', 10),
  };
}

function makeVerifiedContext(uid: string, email = `${uid}@example.com`) {
  return testEnv.authenticatedContext(uid, {
    email,
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  });
}

function validCreatePayload(uid: string, overrides: Record<string, unknown> = {}) {
  return {
    uid,
    displayName: 'Alex Traveller',
    email: 'alex@example.com',
    photoURL: 'https://lh3.googleusercontent.com/a/avatar.png',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

async function seedExistingProfile(uid: string, createdAtMs = Date.UTC(2026, 0, 1, 12, 0, 0)) {
  const createdAt = Timestamp.fromMillis(createdAtMs);
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', uid), {
      uid,
      displayName: 'Original Traveller',
      email: 'original@example.com',
      photoURL: 'https://lh3.googleusercontent.com/a/original.png',
      createdAt,
      updatedAt: createdAt,
    });
  });
  return createdAt;
}

before(async () => {
  setLogLevel('error');
  const { host, port } = parseEmulatorHost();
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host, port, rules },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

test('verified signed-in user can create their own profile with server timestamps and exact 6 fields', async () => {
  const aliceDb = makeVerifiedContext(ALICE_UID, 'alex@example.com').firestore();
  const ref = doc(aliceDb, 'users', ALICE_UID);

  await assertSucceeds(setDoc(ref, validCreatePayload(ALICE_UID)));

  const snap = await assertSucceeds(getDoc(ref));
  assert.equal(snap.exists(), true);
  const data = snap.data()!;
  assert.equal(data.uid, ALICE_UID);
  assert.equal(data.displayName, 'Alex Traveller');
  assert.equal(data.email, 'alex@example.com');
  assert.equal(data.photoURL, 'https://lh3.googleusercontent.com/a/avatar.png');
  assert.ok(data.createdAt instanceof Timestamp);
  assert.ok(data.updatedAt instanceof Timestamp);
  assert.equal(data.createdAt.toMillis(), data.updatedAt.toMillis());
});

test('verified user can create a profile when nullable fields are null', async () => {
  const aliceDb = makeVerifiedContext(ALICE_UID).firestore();
  const ref = doc(aliceDb, 'users', ALICE_UID);

  await assertSucceeds(
    setDoc(
      ref,
      validCreatePayload(ALICE_UID, {
        displayName: null,
        email: null,
        photoURL: null,
      })
    )
  );
});

test('unverified signed-in user cannot read, create, or update their profile', async () => {
  const unverifiedDb = testEnv
    .authenticatedContext(ALICE_UID, {
      email: 'alex@example.com',
      email_verified: false,
    })
    .firestore();

  await assertFails(setDoc(doc(unverifiedDb, 'users', ALICE_UID), validCreatePayload(ALICE_UID)));

  await seedExistingProfile(ALICE_UID);
  await assertFails(getDoc(doc(unverifiedDb, 'users', ALICE_UID)));
  await assertFails(
    updateDoc(doc(unverifiedDb, 'users', ALICE_UID), {
      displayName: 'Should Fail',
      email: 'alex@example.com',
      photoURL: null,
      updatedAt: serverTimestamp(),
    })
  );
});

test('user can read and update their own profile matching userProfileService.ts while preserving createdAt', async () => {
  const originalCreatedAt = await seedExistingProfile(ALICE_UID);
  const aliceDb = makeVerifiedContext(ALICE_UID, 'updated@example.com').firestore();
  const ref = doc(aliceDb, 'users', ALICE_UID);

  const beforeSnap = await assertSucceeds(getDoc(ref));
  assert.equal(beforeSnap.data()?.displayName, 'Original Traveller');

  // Exact payload shape emitted by src/services/community/userProfileService.ts updateProfile()
  await assertSucceeds(
    updateDoc(ref, {
      displayName: 'Updated Traveller',
      email: 'updated@example.com',
      photoURL: 'https://lh3.googleusercontent.com/a/updated.png',
      updatedAt: serverTimestamp(),
    })
  );

  const afterSnap = await assertSucceeds(getDoc(ref));
  const afterData = afterSnap.data()!;
  assert.equal(afterData.uid, ALICE_UID);
  assert.equal(afterData.displayName, 'Updated Traveller');
  assert.equal(afterData.email, 'updated@example.com');
  assert.equal(afterData.photoURL, 'https://lh3.googleusercontent.com/a/updated.png');
  assert.equal(afterData.createdAt.toMillis(), originalCreatedAt.toMillis());
  assert.ok(afterData.updatedAt instanceof Timestamp);
  assert.ok(afterData.updatedAt.toMillis() > originalCreatedAt.toMillis());
});

test('verified user cannot create or update their profile with another email address', async () => {
  const aliceDb = makeVerifiedContext(ALICE_UID, 'alex@example.com').firestore();
  const ref = doc(aliceDb, 'users', ALICE_UID);

  // Create with mismatched email denied
  await assertFails(
    setDoc(ref, validCreatePayload(ALICE_UID, { email: 'someone.else@example.com' }))
  );

  // Create with matching authenticated email succeeds
  await assertSucceeds(
    setDoc(ref, validCreatePayload(ALICE_UID, { email: 'alex@example.com' }))
  );

  // Update with mismatched email denied
  await assertFails(
    updateDoc(ref, {
      displayName: 'Alex Updated',
      email: 'someone.else@example.com',
      photoURL: null,
      updatedAt: serverTimestamp(),
    })
  );

  // Update with matching authenticated email succeeds
  await assertSucceeds(
    updateDoc(ref, {
      displayName: 'Alex Updated',
      email: 'alex@example.com',
      photoURL: null,
      updatedAt: serverTimestamp(),
    })
  );
});

test('user cannot read, create, update, or list another user profile', async () => {
  await seedExistingProfile(BOB_UID);
  const aliceDb = makeVerifiedContext(ALICE_UID).firestore();
  const bobRef = doc(aliceDb, 'users', BOB_UID);

  await assertFails(getDoc(bobRef));
  await assertFails(
    updateDoc(bobRef, {
      displayName: 'Hijacked',
      email: 'hijacked@example.com',
      photoURL: null,
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    setDoc(doc(aliceDb, 'users', 'new_other_user_999'), validCreatePayload(ALICE_UID))
  );
  await assertFails(
    setDoc(doc(aliceDb, 'users', 'new_other_user_999'), validCreatePayload('new_other_user_999'))
  );
  await assertFails(getDocs(collection(aliceDb, 'users')));
  await assertFails(
    getDocs(query(collection(aliceDb, 'users'), where('uid', '==', ALICE_UID)))
  );
});

test('uid and createdAt cannot be changed after creation', async () => {
  await seedExistingProfile(ALICE_UID);
  const aliceDb = makeVerifiedContext(ALICE_UID).firestore();
  const ref = doc(aliceDb, 'users', ALICE_UID);

  await assertFails(
    updateDoc(ref, {
      uid: BOB_UID,
      updatedAt: serverTimestamp(),
    })
  );

  await assertFails(
    updateDoc(ref, {
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  await assertFails(
    updateDoc(ref, {
      createdAt: Timestamp.fromMillis(Date.UTC(2020, 0, 1)),
      updatedAt: serverTimestamp(),
    })
  );
});

test('only the six approved fields are accepted on create and update; missing or extra fields are rejected', async () => {
  const aliceDb = makeVerifiedContext(ALICE_UID, 'alex@example.com').firestore();
  const ref = doc(aliceDb, 'users', ALICE_UID);

  // Missing required field
  await assertFails(
    setDoc(ref, {
      uid: ALICE_UID,
      displayName: 'Alex',
      email: 'alex@example.com',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Extra shadow / sensitive fields on create
  await assertFails(setDoc(ref, validCreatePayload(ALICE_UID, { role: 'admin' })));
  await assertFails(setDoc(ref, validCreatePayload(ALICE_UID, { accessToken: 'secret' })));
  await assertFails(setDoc(ref, validCreatePayload(ALICE_UID, { isVerified: true })));

  // Valid seed, then extra field on update
  await seedExistingProfile(ALICE_UID);
  await assertFails(
    updateDoc(ref, {
      displayName: 'Alex',
      isAdmin: true,
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(ref, {
      password: 'not-allowed',
      updatedAt: serverTimestamp(),
    })
  );
});

test('invalid field values and spoofed client timestamps are rejected', async () => {
  const aliceDb = makeVerifiedContext(ALICE_UID, 'alex@example.com').firestore();
  const ref = doc(aliceDb, 'users', ALICE_UID);

  // Oversized displayName
  await assertFails(
    setDoc(
      ref,
      validCreatePayload(ALICE_UID, {
        displayName: 'A'.repeat(USER_PROFILE_LIMITS.DISPLAY_NAME_MAX_LENGTH + 1),
      })
    )
  );
  // Non-string displayName
  await assertFails(setDoc(ref, validCreatePayload(ALICE_UID, { displayName: 42 })));
  // Malformed email
  await assertFails(setDoc(ref, validCreatePayload(ALICE_UID, { email: 'not-an-email' })));
  // Non-HTTPS photoURL
  await assertFails(
    setDoc(ref, validCreatePayload(ALICE_UID, { photoURL: 'http://example.com/pic.png' }))
  );
  await assertFails(
    setDoc(ref, validCreatePayload(ALICE_UID, { photoURL: 'javascript:alert(1)' }))
  );
  // Oversized photoURL
  await assertFails(
    setDoc(
      ref,
      validCreatePayload(ALICE_UID, {
        photoURL: `https://example.com/${'a'.repeat(USER_PROFILE_LIMITS.PHOTO_URL_MAX_LENGTH)}`,
      })
    )
  );
  // Client-forged timestamps rejected on create
  const pastTime = Timestamp.fromMillis(Date.UTC(2020, 0, 1));
  await assertFails(
    setDoc(ref, validCreatePayload(ALICE_UID, { createdAt: pastTime, updatedAt: pastTime }))
  );
  // Client-forged updatedAt rejected on update
  await seedExistingProfile(ALICE_UID);
  await assertFails(
    updateDoc(ref, {
      displayName: 'Alex',
      updatedAt: pastTime,
    })
  );
  // Invalid document UID format
  const badUid = 'bad uid with spaces';
  const badUidDb = makeVerifiedContext(badUid).firestore();
  await assertFails(setDoc(doc(badUidDb, 'users', badUid), validCreatePayload(badUid)));
});

test('delete operations are denied even for the profile owner', async () => {
  await seedExistingProfile(ALICE_UID);
  const aliceDb = makeVerifiedContext(ALICE_UID).firestore();
  await assertFails(deleteDoc(doc(aliceDb, 'users', ALICE_UID)));
});

test('unauthenticated users cannot access profiles', async () => {
  await seedExistingProfile(ALICE_UID);
  const guestDb = testEnv.unauthenticatedContext().firestore();
  const ref = doc(guestDb, 'users', ALICE_UID);

  await assertFails(getDoc(ref));
  await assertFails(getDocs(collection(guestDb, 'users')));
  await assertFails(setDoc(doc(guestDb, 'users', 'guest_doc'), validCreatePayload('guest_doc')));
  await assertFails(
    updateDoc(ref, {
      displayName: 'Guest Edit',
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(deleteDoc(ref));
});

test('access to unrelated collections and subcollections remains denied', async () => {
  const aliceDb = makeVerifiedContext(ALICE_UID).firestore();
  const guestDb = testEnv.unauthenticatedContext().firestore();

  const blockedPaths = [
    ['publicProfiles', ALICE_UID],
    ['savedRoutes', 'route_1'],
    ['reviews', 'rev_1'],
    ['admins', ALICE_UID],
    ['test', 'connection'],
    ['users', ALICE_UID, 'private', 'info'],
  ] as const;

  for (const segments of blockedPaths) {
    const aliceRef = doc(aliceDb, segments[0], ...segments.slice(1));
    const guestRef = doc(guestDb, segments[0], ...segments.slice(1));
    await assertFails(getDoc(aliceRef));
    await assertFails(setDoc(aliceRef, { test: true }));
    await assertFails(getDoc(guestRef));
    await assertFails(setDoc(guestRef, { test: true }));
  }
});
