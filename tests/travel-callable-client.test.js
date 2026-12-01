import test from 'node:test';
import assert from 'node:assert/strict';
import { TravelCallableClient } from '../js/core/travel-callable-client.js';

function setup({ check = {}, backendReady = true, response = { travels: [] } } = {}) {
    const calls = [];
    const client = new TravelCallableClient({
        firebaseApp: {},
        check,
        backendReady,
        functionsFactory: (app, region) => { calls.push({ type: 'functions', region }); return {}; },
        callableFactory: (functions, name) => {
            calls.push({ type: 'callable', name });
            return async payload => { calls.push({ type: 'invoke', payload }); return { data: response }; };
        }
    });
    return { client, calls };
}

test('travel client fails closed until App Check and backend readiness are present', async () => {
    const { client, calls } = setup({ check: null });
    await assert.rejects(client.list(), error => error.code === 'travel/backend-not-ready');
    assert.equal(calls.length, 0);
});

test('travel list uses owner-scoped callable and europe-west3', async () => {
    const { client, calls } = setup({ response: { travels: [{ id: 'trip-1' }] } });
    assert.deepEqual(await client.list({ status: 'visited' }), [{ id: 'trip-1' }]);
    assert.deepEqual(calls, [
        { type: 'functions', region: 'europe-west3' },
        { type: 'callable', name: 'listMyTravelsV1' },
        { type: 'invoke', payload: { status: 'visited' } }
    ]);
});

test('travel get/create/update/delete use callable endpoints without accepting a UID', async () => {
    const responses = [
        { travel: { id: 'trip-1' } },
        { success: true, id: 'trip-2', travel: { id: 'trip-2' } },
        { success: true },
        { success: true }
    ];
    const calls = [];
    const client = new TravelCallableClient({
        firebaseApp: {}, check: {}, backendReady: true,
        functionsFactory: () => ({}),
        callableFactory: (_functions, name) => async payload => {
            calls.push({ name, payload });
            return { data: responses.shift() };
        }
    });
    await client.get('trip-1');
    await client.create({ title: 'Rome' });
    await client.update('trip-1', { status: 'visited' });
    await client.remove('trip-1');
    assert.deepEqual(calls, [
        { name: 'getMyTravelV1', payload: { travelId: 'trip-1' } },
        { name: 'createMyTravelV1', payload: { title: 'Rome' } },
        { name: 'updateMyTravelV1', payload: { travelId: 'trip-1', updates: { status: 'visited' } } },
        { name: 'deleteMyTravelV1', payload: { travelId: 'trip-1' } }
    ]);
});

test('travel client rejects malformed callable responses', async () => {
    const { client } = setup({ response: { unexpected: true } });
    await assert.rejects(client.list());
});
