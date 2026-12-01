import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { createTravelCallables } from './travel-callables.js';

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
const available = Boolean(emulatorHost);
const projectId = process.env.GCLOUD_PROJECT || 'demo-dream-and-go';
let app;
let db;
let endpoints;
const createdUids = [];

class EmulatorHttpsError extends Error {
    constructor(code, message) { super(message); this.code = code; }
}

function token() {
    return randomBytes(8).toString('hex');
}

before(async () => {
    if (!available) return;
    assert.match(emulatorHost, /^(127\.0\.0\.1|localhost):\d+$/);
    app = initializeApp({ projectId }, `travel-emulator-${process.pid}`);
    db = getFirestore(app);
    const registrations = [];
    endpoints = createTravelCallables({
        onCall(options, handler) { registrations.push({ options, handler }); return handler; },
        HttpsError: EmulatorHttpsError,
        getFirestore: () => db,
        FieldValue
    });
    assert.equal(registrations.length, 5);
    assert.ok(registrations.every(item => item.options.enforceAppCheck === true));
    assert.ok(registrations.every(item => item.options.region === 'europe-west3'));
});

after(async () => {
    if (!db) return;
    await Promise.all(createdUids.map(uid => db.collection('users').doc(uid).delete().catch(() => {})));
    if (app) await deleteApp(app);
});

test('Firestore Emulator travel CRUD is owner-scoped and keeps stats server-owned', { skip: !available }, async () => {
    const ownerUid = `travel-owner-${token()}`;
    const otherUid = `travel-other-${token()}`;
    createdUids.push(ownerUid, otherUid);
    await Promise.all([
        db.collection('users').doc(ownerUid).set({ stats: { xp: 75, travels: 0 } }),
        db.collection('users').doc(otherUid).set({ stats: { xp: 20, travels: 0 } })
    ]);

    const created = await endpoints.createMyTravelV1({
        auth: { uid: ownerUid },
        data: {
            title: 'Париж', type: 'city', status: 'planned', location: 'France',
            description: 'First trip', rating: 9,
            budget: { spent: 100, planned: 200, currency: 'EUR' },
            notes: 'Keep this note', photos: [], isPublic: true
        }
    });
    assert.equal(created.success, true);
    assert.equal(typeof created.id, 'string');
    assert.equal(created.travel.title, 'Париж');
    assert.equal(typeof created.travel.createdAt, 'string');

    const ownerList = await endpoints.listMyTravelsV1({ auth: { uid: ownerUid }, data: {} });
    assert.equal(ownerList.travels.length, 1);
    assert.equal(ownerList.travels[0].id, created.id);

    const otherList = await endpoints.listMyTravelsV1({ auth: { uid: otherUid }, data: {} });
    assert.deepEqual(otherList.travels, []);

    await assert.rejects(endpoints.getMyTravelV1({
        auth: { uid: otherUid }, data: { travelId: created.id }
    }), error => error.code === 'not-found');

    const updated = await endpoints.updateMyTravelV1({
        auth: { uid: ownerUid },
        data: { travelId: created.id, updates: { status: 'visited', rating: 10 } }
    });
    assert.equal(updated.success, true);
    const fetched = await endpoints.getMyTravelV1({ auth: { uid: ownerUid }, data: { travelId: created.id } });
    assert.equal(fetched.travel.status, 'visited');
    assert.equal(fetched.travel.rating, 10);

    const ownerProfile = await db.collection('users').doc(ownerUid).get();
    const otherProfile = await db.collection('users').doc(otherUid).get();
    assert.deepEqual(ownerProfile.get('stats'), { xp: 125, level: 1, travels: 1, travelsPlanned: 0, travelsVisited: 1 });
    assert.deepEqual(otherProfile.get('stats'), { xp: 20, travels: 0 });

    const removed = await endpoints.deleteMyTravelV1({
        auth: { uid: ownerUid }, data: { travelId: created.id }
    });
    assert.equal(removed.success, true);
    const afterDelete = await db.collection('users').doc(ownerUid).get();
    assert.equal(afterDelete.get('stats.travels'), 0);
    assert.equal(afterDelete.get('stats.travelsVisited'), 0);
});

test('Firestore Emulator rejects caller-selected UID and unknown travel fields', { skip: !available }, async () => {
    const uid = `travel-validation-${token()}`;
    createdUids.push(uid);
    await db.collection('users').doc(uid).set({ stats: {} });
    await assert.rejects(endpoints.createMyTravelV1({
        auth: { uid },
        data: { uid: 'another-user', title: 'Forged', type: 'city', status: 'planned' }
    }), error => error.code === 'invalid-argument');
    await assert.rejects(endpoints.createMyTravelV1({
        auth: { uid },
        data: { title: 'Forged', type: 'city', status: 'planned', stats: { xp: 9999 } }
    }), error => error.code === 'invalid-argument');
    const profile = await db.collection('users').doc(uid).get();
    assert.deepEqual(profile.get('stats'), {});
});
