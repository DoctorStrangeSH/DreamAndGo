import test from 'node:test';
import assert from 'node:assert/strict';
import { createTravelCallables } from './travel-callables.js';

class TestHttpsError extends Error {
    constructor(code, message) { super(message); this.code = code; }
}

function setup() {
    const registrations = [];
    const endpoints = createTravelCallables({
        onCall(options, handler) { registrations.push({ options, handler }); return handler; },
        HttpsError: TestHttpsError,
        getFirestore() { throw new Error('Database must not be accessed for invalid requests'); },
        FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' }
    });
    return { registrations, endpoints };
}

test('all travel callables enforce App Check in europe-west3', () => {
    const { registrations } = setup();
    assert.equal(registrations.length, 5);
    for (const { options } of registrations) {
        assert.deepEqual(options, { region: 'europe-west3', enforceAppCheck: true });
    }
});

test('travel endpoints reject unauthenticated callers before database access', async () => {
    const { endpoints } = setup();
    for (const endpoint of Object.values(endpoints)) {
        await assert.rejects(endpoint({ data: {} }), error => error.code === 'unauthenticated');
    }
});

test('travel create rejects forged UID and unknown fields', async () => {
    const { endpoints } = setup();
    await assert.rejects(endpoints.createMyTravelV1({
        auth: { uid: 'user-a' },
        data: { uid: 'user-b', title: 'Paris', type: 'city', status: 'planned' }
    }), error => error.code === 'invalid-argument');
});

test('travel filters and identifiers are strictly validated', async () => {
    const { endpoints } = setup();
    await assert.rejects(endpoints.listMyTravelsV1({
        auth: { uid: 'user-a' }, data: { status: 'admin' }
    }), error => error.code === 'invalid-argument');
    await assert.rejects(endpoints.getMyTravelV1({
        auth: { uid: 'user-a' }, data: { travelId: '../user-b' }
    }), error => error.code === 'invalid-argument');
});

test('travel payload validates enums, bounded strings, budget and photo URLs', async () => {
    const { endpoints } = setup();
    const base = { title: 'Paris', type: 'city', status: 'planned' };
    for (const data of [
        { ...base, type: 'unknown' },
        { ...base, status: 'forged' },
        { ...base, title: ' ' },
        { ...base, title: 'x'.repeat(121) },
        { ...base, rating: 11 },
        { ...base, budget: { spent: -1, planned: 0, currency: 'EUR' } },
        { ...base, budget: { spent: 0, planned: 0, currency: 'BTC' } },
        { ...base, photos: ['javascript:alert(1)'] },
        { ...base, unexpected: true }
    ]) {
        await assert.rejects(endpoints.createMyTravelV1({
            auth: { uid: 'user-a' }, data
        }), error => error.code === 'invalid-argument');
    }
});

test('travel update rejects empty updates and immutable/unknown fields', async () => {
    const { endpoints } = setup();
    await assert.rejects(endpoints.updateMyTravelV1({
        auth: { uid: 'user-a' }, data: { travelId: 'trip-1', updates: {} }
    }), error => error.code === 'invalid-argument');
    await assert.rejects(endpoints.updateMyTravelV1({
        auth: { uid: 'user-a' }, data: { travelId: 'trip-1', updates: { createdAt: 'forged' } }
    }), error => error.code === 'invalid-argument');
});
