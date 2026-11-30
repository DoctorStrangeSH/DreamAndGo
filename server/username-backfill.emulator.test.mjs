import test from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { runUsernameReservationBackfill } from './username-backfill.js';

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Must run against Firestore emulator only');
const projectId = process.env.GCLOUD_PROJECT || 'demo-dream-and-go';
const app = initializeApp({ projectId }, 'username-backfill-tests');
const db = getFirestore(app);
const timestamp = () => FieldValue.serverTimestamp();
const collections = {
    usersCollection: 'migrationTestUsers',
    reservationsCollection: 'migrationTestReservations',
    registryCollection: 'system',
    registryDocument: 'usernameRegistryBackfillTest'
};
const runBackfill = options => runUsernameReservationBackfill(db, { ...collections, ...options });
const registry = db.collection('system').doc(collections.registryDocument);

test('dry-run is read-only and apply creates only missing reservations without opening registry', async () => {
    const control = registry;
    await control.set({ ready: false, schemaVersion: 1, legacyBackfillComplete: false });
    await db.collection(collections.usersCollection).doc('backfill-user-a').set({ username: 'Backfill_Alice' });
    await db.collection(collections.usersCollection).doc('backfill-user-b').set({ username: 'Backfill_Bob' });
    await db.collection(collections.reservationsCollection).doc('backfill_alice').set({
        uid: 'backfill-user-a', username: 'Backfill_Alice'
    });

    const dryRun = await runBackfill();
    assert.equal(dryRun.safe, true);
    assert.equal(dryRun.missingReservations, 1);
    assert.equal(dryRun.applied, false);
    assert.equal((await db.collection(collections.reservationsCollection).doc('backfill_bob').get()).exists, false);

    await assert.rejects(
        runBackfill({ apply: true, registrationFrozen: false, backupVerified: true, serverTimestamp: timestamp }),
        /verified backup, frozen registration window/
    );
    await assert.rejects(
        runBackfill({ apply: true, registrationFrozen: true, serverTimestamp: timestamp }),
        /verified backup, frozen registration window/
    );
    const applied = await runBackfill({
        apply: true, registrationFrozen: true, backupVerified: true, serverTimestamp: timestamp
    });
    assert.equal(applied.safe, true);
    assert.equal(applied.created, 1);
    assert.equal(applied.postflightVerified, true);
    assert.equal(applied.registryActivated, false);
    assert.equal((await db.collection(collections.reservationsCollection).doc('backfill_bob').get()).get('uid'), 'backfill-user-b');
    assert.equal((await control.get()).get('ready'), false);

    const repeated = await runBackfill({
        apply: true, registrationFrozen: true, backupVerified: true, serverTimestamp: timestamp
    });
    assert.equal(repeated.missingReservations, 0);
    assert.equal(repeated.created, 0);
    assert.equal(repeated.postflightVerified, true);
    assert.equal((await control.get()).get('ready'), false);
});

test('case-insensitive legacy collisions block every write and keep registry closed', async () => {
    const control = registry;
    await control.set({ ready: false, schemaVersion: 1, legacyBackfillComplete: false });
    await db.collection(collections.usersCollection).doc('backfill-collision-a').set({ username: 'Collision_Name' });
    await db.collection(collections.usersCollection).doc('backfill-collision-b').set({ username: 'collision_name' });

    const result = await runBackfill({
        apply: true, registrationFrozen: true, backupVerified: true, serverTimestamp: timestamp
    });
    assert.equal(result.safe, false);
    assert.equal(result.reason, 'preflight-blocked');
    assert.equal(result.applied, false);
    assert.equal((await db.collection(collections.reservationsCollection).doc('collision_name').get()).exists, false);
    assert.equal((await control.get()).get('ready'), false);
});

test('partial apply failure is safely resumable without duplicating existing reservations', async () => {
    const partialCollections = {
        usersCollection: 'migrationPartialUsers',
        reservationsCollection: 'migrationPartialReservations',
        registryCollection: 'system',
        registryDocument: 'usernameRegistryPartialTest'
    };
    const partialRegistry = db.collection('system').doc(partialCollections.registryDocument);
    await partialRegistry.set({ ready: false, schemaVersion: 1, legacyBackfillComplete: false });
    await db.collection(partialCollections.usersCollection).doc('backfill-partial-a').set({ username: 'Partial_Alice' });
    await db.collection(partialCollections.usersCollection).doc('backfill-partial-b').set({ username: 'Partial_Bob' });

    let injected = false;
    const flakyDb = {
        collection(name) {
            const collectionRef = db.collection(name);
            if (name !== partialCollections.reservationsCollection) return collectionRef;
            return {
                ...collectionRef,
                doc(id) {
                    const documentRef = collectionRef.doc(id);
                    if (id !== 'partial_bob') return documentRef;
                    return {
                        ...documentRef,
                        async create(data) {
                            if (!injected) {
                                injected = true;
                                throw new Error('injected transient write failure');
                            }
                            return documentRef.create(data);
                        },
                        get: (...args) => documentRef.get(...args)
                    };
                },
                get: (...args) => collectionRef.get(...args)
            };
        }
    };

    await assert.rejects(
        runUsernameReservationBackfill(flakyDb, {
            ...partialCollections,
            apply: true,
            registrationFrozen: true,
            backupVerified: true,
            serverTimestamp: timestamp
        }),
        /injected transient write failure/
    );
    assert.equal((await db.collection(partialCollections.reservationsCollection).doc('partial_alice').get()).get('uid'), 'backfill-partial-a');
    assert.equal((await db.collection(partialCollections.reservationsCollection).doc('partial_bob').get()).exists, false);

    const resumed = await runUsernameReservationBackfill(db, {
        ...partialCollections,
        apply: true,
        registrationFrozen: true,
        backupVerified: true,
        serverTimestamp: timestamp
    });
    assert.equal(resumed.safe, true);
    assert.equal(resumed.created, 1);
    assert.equal(resumed.missingReservations, 2);
    assert.equal(resumed.postflightVerified, true);
    assert.equal((await db.collection(partialCollections.reservationsCollection).doc('partial_alice').get()).get('uid'), 'backfill-partial-a');
    assert.equal((await db.collection(partialCollections.reservationsCollection).doc('partial_bob').get()).get('uid'), 'backfill-partial-b');
    assert.equal((await partialRegistry.get()).get('ready'), false);
});

test('active registry prevents a backfill from running', async () => {
    await registry.set({
        ready: true, schemaVersion: 1, legacyBackfillComplete: true
    });
    await assert.rejects(
        runBackfill({
            apply: true, registrationFrozen: true, backupVerified: true, serverTimestamp: timestamp
        }),
        /already active/
    );
});

test.after(async () => {
    for (const collection of [collections.usersCollection, collections.reservationsCollection, 'migrationPartialUsers', 'migrationPartialReservations']) {
        const snapshot = await db.collection(collection).get();
        if (!snapshot.empty) {
            const batch = db.batch();
            snapshot.docs.forEach(document => batch.delete(document.ref));
            await batch.commit();
        }
    }
    await registry.delete();
    await db.collection('system').doc('usernameRegistryPartialTest').delete();
    await deleteApp(app);
});
