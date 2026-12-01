import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { createMovieCallables } from './movie-callables.js';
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
    app = initializeApp({ projectId }, `movie-emulator-${process.pid}`);
    db = getFirestore(app);
    const registrations = [];
    endpoints = createMovieCallables({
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
test('Firestore Emulator movie CRUD is owner-scoped and keeps stats server-owned', { skip: !available }, async () => {
    const owner = `movie-owner-${token()}`, other = `movie-other-${token()}`;
    createdUids.push(owner, other);
    await Promise.all([
        db.collection('users').doc(owner).set({ stats: { xp: 75, movies: 0 } }),
        db.collection('users').doc(other).set({ stats: { xp: 20, movies: 0 } })
    ]);
    const created = await endpoints.createMyMovieV1({ auth: { uid: owner }, data: {
        movieId: 550, title: 'Fight Club', originalTitle: 'Fight Club', overview: 'A story',
        poster: 'https://image.example/poster.jpg', backdrop: '', voteAverage: 8.8, voteCount: 1000,
        rating: 4, releaseDate: '1999-10-15', genreIds: [18, 53], runtime: 139, tagline: '',
        budget: 63000000, productionCountries: [{ iso_3166_1: 'US', name: 'United States' }],
        status: 'to_watch', userRating: 4, review: ''
    }});
    assert.equal(created.success, true);
    const ownerList = await endpoints.listMyMoviesV1({ auth: { uid: owner }, data: { genre: 18 } });
    assert.equal(ownerList.movies.length, 1);
    assert.equal(ownerList.movies[0].title, 'Fight Club');
    assert.deepEqual((await endpoints.listMyMoviesV1({ auth: { uid: other }, data: {} })).movies, []);
    await assert.rejects(endpoints.getMyMovieV1({ auth: { uid: other }, data: { movieId: created.id } }), e => e.code === 'not-found');
    await endpoints.updateMyMovieV1({ auth: { uid: owner }, data: { movieId: created.id, updates: { status: 'watched', userRating: 5 } } });
    const updated = await endpoints.getMyMovieV1({ auth: { uid: owner }, data: { movieId: created.id } });
    assert.equal(updated.movie.status, 'watched');
    assert.deepEqual((await db.collection('users').doc(owner).get()).get('stats'), {
        xp: 95, level: 1, movies: 1, moviesWatched: 1, moviesToWatch: 0
    });
    assert.deepEqual((await db.collection('users').doc(other).get()).get('stats'), { xp: 20, movies: 0 });
    await endpoints.deleteMyMovieV1({ auth: { uid: owner }, data: { movieId: created.id } });
    assert.equal((await db.collection('users').doc(owner).get()).get('stats.movies'), 0);
});
test('Firestore Emulator rejects forged UID and invalid movie fields', { skip: !available }, async () => {
    const uid = `movie-validation-${token()}`; createdUids.push(uid);
    await db.collection('users').doc(uid).set({ stats: {} });
    await assert.rejects(endpoints.createMyMovieV1({ auth: { uid }, data: { uid: 'other', movieId: 12, title: 'Film', status: 'watched' } }), e => e.code === 'invalid-argument');
    await assert.rejects(endpoints.createMyMovieV1({ auth: { uid }, data: { movieId: 12, title: 'Film', status: 'watched', admin: true } }), e => e.code === 'invalid-argument');
    assert.deepEqual((await db.collection('users').doc(uid).get()).get('stats'), {});
});
