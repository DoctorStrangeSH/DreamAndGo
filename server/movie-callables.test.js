import test from 'node:test';
import assert from 'node:assert/strict';
import { createMovieCallables } from './movie-callables.js';
class TestHttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
function setup() {
    const registrations = [];
    const endpoints = createMovieCallables({
        onCall(options, handler) { registrations.push({ options, handler }); return handler; },
        HttpsError: TestHttpsError,
        getFirestore() { throw new Error('Database must not be accessed for invalid requests'); },
        FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' }
    });
    return { registrations, endpoints };
}
test('movie callables enforce App Check in europe-west3', () => {
    const { registrations } = setup();
    assert.equal(registrations.length, 5);
    assert.ok(registrations.every(x => x.options.region === 'europe-west3' && x.options.enforceAppCheck === true));
});
test('movie endpoints reject unauthenticated callers', async () => {
    const { endpoints } = setup();
    for (const endpoint of Object.values(endpoints)) await assert.rejects(endpoint({ data: {} }), e => e.code === 'unauthenticated');
});
test('movie create rejects forged UID and unknown fields', async () => {
    const { endpoints } = setup();
    await assert.rejects(endpoints.createMyMovieV1({ auth: { uid: 'user-a' }, data: { uid: 'user-b', movieId: 11, title: 'Film', status: 'watched' } }), e => e.code === 'invalid-argument');
});
test('movie filters and identifiers are strictly validated', async () => {
    const { endpoints } = setup();
    await assert.rejects(endpoints.listMyMoviesV1({ auth: { uid: 'user-a' }, data: { status: 'admin' } }), e => e.code === 'invalid-argument');
    await assert.rejects(endpoints.listMyMoviesV1({ auth: { uid: 'user-a' }, data: { genre: 'bad' } }), e => e.code === 'invalid-argument');
    await assert.rejects(endpoints.getMyMovieV1({ auth: { uid: 'user-a' }, data: { movieId: '../user-b' } }), e => e.code === 'invalid-argument');
});
test('movie payload validates metadata, ratings, URLs, arrays and allowlist', async () => {
    const { endpoints } = setup();
    const base = { movieId: 550, title: 'Fight Club', status: 'to_watch' };
    for (const data of [
        { ...base, status: 'admin' }, { ...base, title: ' ' }, { ...base, title: 'x'.repeat(251) },
        { ...base, userRating: 6 }, { ...base, voteAverage: 11 }, { ...base, runtime: -1 },
        { ...base, budget: 1.5 }, { ...base, poster: 'javascript:alert(1)' },
        { ...base, genreIds: ['18'] }, { ...base, productionCountries: [{ iso_3166_1: 'US', name: 'USA', forged: true }] },
        { ...base, extra: true }
    ]) await assert.rejects(endpoints.createMyMovieV1({ auth: { uid: 'user-a' }, data }), e => e.code === 'invalid-argument');
});
test('movie update rejects empty and immutable updates', async () => {
    const { endpoints } = setup();
    await assert.rejects(endpoints.updateMyMovieV1({ auth: { uid: 'user-a' }, data: { movieId: 'm1', updates: {} } }), e => e.code === 'invalid-argument');
    await assert.rejects(endpoints.updateMyMovieV1({ auth: { uid: 'user-a' }, data: { movieId: 'm1', updates: { createdAt: 'forged' } } }), e => e.code === 'invalid-argument');
});
