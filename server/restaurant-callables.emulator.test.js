import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { createRestaurantCallables } from './restaurant-callables.js';
const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
const available = Boolean(emulatorHost);
const projectId = process.env.GCLOUD_PROJECT || 'demo-dream-and-go';
let app, db, endpoints;
const createdUids = [];
class EmulatorHttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
const token = () => randomBytes(8).toString('hex');
before(async () => {
    if (!available) return;
    assert.match(emulatorHost, /^(127\.0\.0\.1|localhost):\d+$/);
    app = initializeApp({ projectId }, `restaurant-emulator-${process.pid}`);
    db = getFirestore(app);
    const registrations = [];
    endpoints = createRestaurantCallables({
        onCall(options, handler) { registrations.push({ options, handler }); return handler; },
        HttpsError: EmulatorHttpsError, getFirestore: () => db, FieldValue
    });
    assert.equal(registrations.length, 5);
    assert.ok(registrations.every(x => x.options.region === 'europe-west3' && x.options.enforceAppCheck === true));
});
after(async () => {
    if (!db) return;
    await Promise.all(createdUids.map(uid => db.collection('users').doc(uid).delete().catch(() => {})));
    if (app) await deleteApp(app);
});
test('Firestore Emulator restaurant CRUD is owner-scoped and keeps stats server-owned', { skip: !available }, async () => {
    const owner = `restaurant-owner-${token()}`, other = `restaurant-other-${token()}`;
    createdUids.push(owner, other);
    await Promise.all([
        db.collection('users').doc(owner).set({ stats: { xp: 75, restaurants: 0 } }),
        db.collection('users').doc(other).set({ stats: { xp: 20, restaurants: 0 } })
    ]);
    const created = await endpoints.createMyRestaurantV1({ auth: { uid: owner }, data: {
        name: 'Cafe Roma', cuisine: 'Итальянская', status: 'want_to_visit', address: 'Rome',
        visitDate: '', avgBill: 50, userRating: 8, favoriteDishes: ['Pasta'], review: 'Great',
        photos: [], isPublic: true
    }});
    assert.equal(created.success, true);
    const ownerList = await endpoints.listMyRestaurantsV1({ auth: { uid: owner }, data: {} });
    assert.equal(ownerList.restaurants.length, 1);
    assert.equal(ownerList.restaurants[0].name, 'Cafe Roma');
    assert.deepEqual((await endpoints.listMyRestaurantsV1({ auth: { uid: other }, data: {} })).restaurants, []);
    await assert.rejects(endpoints.getMyRestaurantV1({ auth: { uid: other }, data: { restaurantId: created.id } }), e => e.code === 'not-found');
    await endpoints.updateMyRestaurantV1({ auth: { uid: owner }, data: { restaurantId: created.id, updates: { status: 'visited', userRating: 10 } } });
    const updated = await endpoints.getMyRestaurantV1({ auth: { uid: owner }, data: { restaurantId: created.id } });
    assert.equal(updated.restaurant.status, 'visited');
    assert.deepEqual((await db.collection('users').doc(owner).get()).get('stats'), {
        xp: 105, level: 1, restaurants: 1, restaurantsVisited: 1, restaurantsWantToVisit: 0
    });
    assert.deepEqual((await db.collection('users').doc(other).get()).get('stats'), { xp: 20, restaurants: 0 });
    await endpoints.deleteMyRestaurantV1({ auth: { uid: owner }, data: { restaurantId: created.id } });
    assert.equal((await db.collection('users').doc(owner).get()).get('stats.restaurants'), 0);
});
test('Firestore Emulator rejects forged UID and invalid restaurant fields', { skip: !available }, async () => {
    const uid = `restaurant-validation-${token()}`; createdUids.push(uid);
    await db.collection('users').doc(uid).set({ stats: {} });
    await assert.rejects(endpoints.createMyRestaurantV1({ auth: { uid }, data: { uid: 'other', name: 'Cafe', status: 'visited' } }), e => e.code === 'invalid-argument');
    await assert.rejects(endpoints.createMyRestaurantV1({ auth: { uid }, data: { name: 'Cafe', status: 'visited', admin: true } }), e => e.code === 'invalid-argument');
    assert.deepEqual((await db.collection('users').doc(uid).get()).get('stats'), {});
});
