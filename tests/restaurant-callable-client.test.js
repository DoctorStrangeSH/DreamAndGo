import test from 'node:test';
import assert from 'node:assert/strict';
import { RestaurantCallableClient } from '../js/core/restaurant-callable-client.js';
function setup({ check = {}, backendReady = true, response = { restaurants: [] } } = {}) {
    const calls = [];
    const client = new RestaurantCallableClient({
        firebaseApp: {}, check, backendReady,
        functionsFactory: (_app, region) => { calls.push({ type: 'functions', region }); return {}; },
        callableFactory: (_functions, name) => async payload => { calls.push({ type: 'callable', name, payload }); return { data: response }; }
    });
    return { client, calls };
}
test('restaurant client fails closed until App Check and backend readiness are present', async () => {
    const { client, calls } = setup({ check: null });
    await assert.rejects(client.list(), e => e.code === 'restaurant/backend-not-ready');
    assert.equal(calls.length, 0);
});
test('restaurant list calls the owner-scoped endpoint in europe-west3', async () => {
    const { client, calls } = setup({ response: { restaurants: [{ id: 'r1' }] } });
    assert.deepEqual(await client.list({ status: 'visited' }), [{ id: 'r1' }]);
    assert.deepEqual(calls, [
        { type: 'functions', region: 'europe-west3' },
        { type: 'callable', name: 'listMyRestaurantsV1', payload: { status: 'visited' } }
    ]);
});
test('restaurant get/create/update/delete never send a UID', async () => {
    const responses = [{ restaurant: { id: 'r1' } }, { success: true, id: 'r2' }, { success: true }, { success: true }];
    const calls = [];
    const client = new RestaurantCallableClient({
        firebaseApp: {}, check: {}, backendReady: true, functionsFactory: () => ({}),
        callableFactory: (_f, name) => async payload => { calls.push({ name, payload }); return { data: responses.shift() }; }
    });
    await client.get('r1'); await client.create({ name: 'Cafe' });
    await client.update('r1', { status: 'visited' }); await client.remove('r1');
    assert.deepEqual(calls, [
        { name: 'getMyRestaurantV1', payload: { restaurantId: 'r1' } },
        { name: 'createMyRestaurantV1', payload: { name: 'Cafe' } },
        { name: 'updateMyRestaurantV1', payload: { restaurantId: 'r1', updates: { status: 'visited' } } },
        { name: 'deleteMyRestaurantV1', payload: { restaurantId: 'r1' } }
    ]);
});
test('restaurant client rejects malformed callable responses', async () => {
    const { client } = setup({ response: { invalid: true } });
    await assert.rejects(client.list());
});
