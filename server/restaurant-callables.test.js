import test from 'node:test';
import assert from 'node:assert/strict';
import { createRestaurantCallables } from './restaurant-callables.js';
class TestHttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
function setup() {
    const registrations = [];
    const endpoints = createRestaurantCallables({
        onCall(options, handler) { registrations.push({ options, handler }); return handler; },
        HttpsError: TestHttpsError,
        getFirestore() { throw new Error('Database must not be accessed for invalid requests'); },
        FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' }
    });
    return { registrations, endpoints };
}
test('restaurant callables enforce App Check in europe-west3', () => {
    const { registrations } = setup();
    assert.equal(registrations.length, 5);
    assert.ok(registrations.every(x => x.options.region === 'europe-west3' && x.options.enforceAppCheck === true));
});
test('restaurant endpoints reject unauthenticated callers', async () => {
    const { endpoints } = setup();
    for (const endpoint of Object.values(endpoints)) await assert.rejects(endpoint({ data: {} }), e => e.code === 'unauthenticated');
});
test('restaurant create rejects forged UID and unknown fields', async () => {
    const { endpoints } = setup();
    await assert.rejects(endpoints.createMyRestaurantV1({ auth: { uid: 'user-a' }, data: { uid: 'user-b', name: 'Cafe', status: 'visited' } }), e => e.code === 'invalid-argument');
});
test('restaurant filters and identifiers are strictly validated', async () => {
    const { endpoints } = setup();
    await assert.rejects(endpoints.listMyRestaurantsV1({ auth: { uid: 'user-a' }, data: { status: 'admin' } }), e => e.code === 'invalid-argument');
    await assert.rejects(endpoints.getMyRestaurantV1({ auth: { uid: 'user-a' }, data: { restaurantId: '../user-b' } }), e => e.code === 'invalid-argument');
});
test('restaurant payload validates cuisine, status, bounds and allowlist', async () => {
    const { endpoints } = setup();
    const base = { name: 'Cafe', cuisine: 'Итальянская', status: 'visited' };
    for (const data of [
        { ...base, cuisine: 'Unknown' }, { ...base, status: 'admin' }, { ...base, name: ' ' },
        { ...base, name: 'x'.repeat(121) }, { ...base, userRating: 11 },
        { ...base, avgBill: -1 }, { ...base, favoriteDishes: ['x'.repeat(101)] },
        { ...base, photos: ['javascript:alert(1)'] }, { ...base, extra: true }
    ]) await assert.rejects(endpoints.createMyRestaurantV1({ auth: { uid: 'user-a' }, data }), e => e.code === 'invalid-argument');
});
test('restaurant update rejects empty and immutable updates', async () => {
    const { endpoints } = setup();
    await assert.rejects(endpoints.updateMyRestaurantV1({ auth: { uid: 'user-a' }, data: { restaurantId: 'r1', updates: {} } }), e => e.code === 'invalid-argument');
    await assert.rejects(endpoints.updateMyRestaurantV1({ auth: { uid: 'user-a' }, data: { restaurantId: 'r1', updates: { createdAt: 'forged' } } }), e => e.code === 'invalid-argument');
});
