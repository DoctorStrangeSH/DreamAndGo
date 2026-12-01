import test from 'node:test';
import assert from 'node:assert/strict';
import { MovieCallableClient } from '../js/core/movie-callable-client.js';
function setup({ check = {}, backendReady = true, response = { movies: [] } } = {}) {
    const calls = [];
    const client = new MovieCallableClient({
        firebaseApp: {}, check, backendReady,
        functionsFactory: (_app, region) => { calls.push({ type: 'functions', region }); return {}; },
        callableFactory: (_functions, name) => async payload => { calls.push({ type: 'callable', name, payload }); return { data: response }; }
    });
    return { client, calls };
}
test('movie client fails closed until App Check and backend readiness are present', async () => {
    const { client, calls } = setup({ check: null });
    await assert.rejects(client.list(), e => e.code === 'movie/backend-not-ready');
    assert.equal(calls.length, 0);
});
test('movie list calls owner-scoped endpoint in europe-west3', async () => {
    const { client, calls } = setup({ response: { movies: [{ id: 'm1' }] } });
    assert.deepEqual(await client.list({ status: 'watched' }), [{ id: 'm1' }]);
    assert.deepEqual(calls, [
        { type: 'functions', region: 'europe-west3' },
        { type: 'callable', name: 'listMyMoviesV1', payload: { status: 'watched' } }
    ]);
});
test('movie get/create/update/delete never send a UID', async () => {
    const responses = [{ movie: { id: 'm1' } }, { success: true, id: 'm2' }, { success: true }, { success: true }];
    const calls = [];
    const client = new MovieCallableClient({
        firebaseApp: {}, check: {}, backendReady: true, functionsFactory: () => ({}),
        callableFactory: (_f, name) => async payload => { calls.push({ name, payload }); return { data: responses.shift() }; }
    });
    await client.get('m1'); await client.create({ movieId: 12, title: 'Film' });
    await client.update('m1', { status: 'watched' }); await client.remove('m1');
    assert.deepEqual(calls, [
        { name: 'getMyMovieV1', payload: { movieId: 'm1' } },
        { name: 'createMyMovieV1', payload: { movieId: 12, title: 'Film' } },
        { name: 'updateMyMovieV1', payload: { movieId: 'm1', updates: { status: 'watched' } } },
        { name: 'deleteMyMovieV1', payload: { movieId: 'm1' } }
    ]);
});
test('movie client rejects malformed callable responses', async () => {
    const { client } = setup({ response: { invalid: true } });
    await assert.rejects(client.list());
});
