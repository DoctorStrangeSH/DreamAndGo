import { recordVerifiedGamificationEvent } from './gamification-callables.js';
const REGION = 'europe-west3';
const STATUSES = new Set(['watched', 'to_watch']);
const FIELDS = new Set(['movieId', 'title', 'originalTitle', 'overview', 'poster', 'backdrop', 'voteAverage', 'voteCount', 'rating', 'releaseDate', 'genreIds', 'runtime', 'tagline', 'budget', 'productionCountries', 'status', 'userRating', 'review']);
function requireUid(request, HttpsError) {
    const uid = request.auth?.uid;
    if (typeof uid !== 'string' || !uid || uid.length > 128 || uid.includes('/')) throw new HttpsError('unauthenticated', 'Требуется вход в аккаунт');
    return uid;
}
function exactObject(value, allowed, HttpsError, message) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.has(key))) throw new HttpsError('invalid-argument', message);
}
function boundedString(value, field, max, HttpsError, required = false) {
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new HttpsError('invalid-argument', `Некорректное поле: ${field}`);
    return value.trim();
}
function boundedNumber(value, field, min, max, HttpsError, integer = false) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isSafeInteger(value))) throw new HttpsError('invalid-argument', `Некорректное поле: ${field}`);
    return value;
}
function validateMovie(data, HttpsError, partial = false) {
    exactObject(data, FIELDS, HttpsError, 'Переданы недопустимые поля фильма');
    const has = key => Object.prototype.hasOwnProperty.call(data, key);
    const out = {};
    const str = (key, max, required = false) => { if (!partial || has(key)) out[key] = boundedString(data[key] ?? '', key, max, HttpsError, required); };
    const num = (key, min, max, integer = false) => { if (!partial || has(key)) out[key] = boundedNumber(data[key] ?? 0, key, min, max, HttpsError, integer); };
    if (!partial || has('movieId')) num('movieId', 1, 2147483647, true);
    str('title', 250, true); str('originalTitle', 250); str('overview', 10000);
    for (const key of ['poster', 'backdrop']) {
        if (!partial || has(key)) {
            const value = boundedString(data[key] ?? '', key, 2048, HttpsError);
            if (value && !/^https:\/\//i.test(value)) throw new HttpsError('invalid-argument', `Некорректный URL: ${key}`);
            out[key] = value;
        }
    }
    num('voteAverage', 0, 10); num('voteCount', 0, 1000000000, true); num('rating', 0, 10);
    str('releaseDate', 10); str('tagline', 500);
    num('runtime', 0, 1000, true); num('budget', 0, 1000000000000, true);
    if (!partial || has('genreIds')) {
        const ids = data.genreIds ?? [];
        if (!Array.isArray(ids) || ids.length > 50 || ids.some(id => !Number.isSafeInteger(id) || id < 0 || id > 100000)) throw new HttpsError('invalid-argument', 'Некорректные жанры');
        out.genreIds = [...new Set(ids)];
    }
    if (!partial || has('productionCountries')) {
        const countries = data.productionCountries ?? [];
        if (!Array.isArray(countries) || countries.length > 100 || countries.some(c => !c || typeof c !== 'object' || Array.isArray(c) || typeof c.iso_3166_1 !== 'string' || c.iso_3166_1.length > 8 || typeof c.name !== 'string' || c.name.length > 120 || Object.keys(c).some(k => !['iso_3166_1', 'name'].includes(k)))) throw new HttpsError('invalid-argument', 'Некорректные страны производства');
        out.productionCountries = countries.map(c => ({ iso_3166_1: c.iso_3166_1, name: c.name }));
    }
    if (!partial || has('status')) {
        if (typeof data.status !== 'string' || !STATUSES.has(data.status)) throw new HttpsError('invalid-argument', 'Некорректный статус фильма');
        out.status = data.status;
    }
    num('userRating', 0, 5);
    str('review', 5000);
    return out;
}
function validateId(value, HttpsError) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value) || value === '_init') throw new HttpsError('invalid-argument', 'Некорректный идентификатор фильма');
    return value;
}
function serialize(snapshot) {
    const data = snapshot.data();
    const iso = value => value?.toDate ? value.toDate().toISOString() : value instanceof Date ? value.toISOString() : value ?? null;
    return { id: snapshot.id, ...data, createdAt: iso(data.createdAt), updatedAt: iso(data.updatedAt) };
}
async function refreshStats(db, uid) {
    const snap = await db.collection('users').doc(uid).collection('movies').get();
    let watched = 0, toWatch = 0, total = 0;
    for (const item of snap.docs) {
        if (item.id === '_init') continue;
        total++;
        if (item.get('status') === 'watched') watched++;
        if (item.get('status') === 'to_watch') toWatch++;
    }
    await db.collection('users').doc(uid).set({ stats: { movies: total, moviesWatched: watched, moviesToWatch: toWatch } }, { merge: true });
}
export function createMovieCallables({ onCall, HttpsError, getFirestore, FieldValue }) {
    const options = { region: REGION, enforceAppCheck: true };
    const listMyMoviesV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        const filters = request.data ?? {};
        exactObject(filters, new Set(['status', 'genre']), HttpsError, 'Некорректные фильтры фильмов');
        if (filters.status && filters.status !== 'all' && !STATUSES.has(filters.status)) throw new HttpsError('invalid-argument', 'Некорректный статус');
        if (filters.genre !== undefined && filters.genre !== 'all' && (!Number.isSafeInteger(Number(filters.genre)) || Number(filters.genre) < 0)) throw new HttpsError('invalid-argument', 'Некорректный жанр');
        const snap = await getFirestore().collection('users').doc(uid).collection('movies').orderBy('createdAt', 'desc').get();
        const movies = snap.docs.filter(x => x.id !== '_init').map(serialize)
            .filter(x => !filters.status || filters.status === 'all' || x.status === filters.status)
            .filter(x => filters.genre === undefined || filters.genre === 'all' || (x.genreIds || []).includes(Number(filters.genre)));
        return { movies };
    });
    const getMyMovieV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        exactObject(request.data, new Set(['movieId']), HttpsError, 'Некорректный запрос фильма');
        const id = validateId(request.data.movieId, HttpsError);
        const snap = await getFirestore().collection('users').doc(uid).collection('movies').doc(id).get();
        if (!snap.exists) throw new HttpsError('not-found', 'Фильм не найден');
        return { movie: serialize(snap) };
    });
    const createMyMovieV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        const input = validateMovie(request.data, HttpsError);
        const ref = getFirestore().collection('users').doc(uid).collection('movies').doc();
        const now = FieldValue.serverTimestamp();
        await ref.create({ ...input, createdAt: now, updatedAt: now });
        await refreshStats(getFirestore(), uid);
        await recordVerifiedGamificationEvent(getFirestore(), uid, 'add_movie', `movie_${ref.id}`, FieldValue);
        return { success: true, id: ref.id };
    });
    const updateMyMovieV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        exactObject(request.data, new Set(['movieId', 'updates']), HttpsError, 'Некорректный запрос обновления фильма');
        const id = validateId(request.data.movieId, HttpsError);
        const updates = validateMovie(request.data.updates, HttpsError, true);
        if (!Object.keys(updates).length) throw new HttpsError('invalid-argument', 'Нет полей для обновления');
        const ref = getFirestore().collection('users').doc(uid).collection('movies').doc(id);
        const snap = await ref.get();
        if (!snap.exists) throw new HttpsError('not-found', 'Фильм не найден');
        await ref.update({ ...updates, updatedAt: FieldValue.serverTimestamp() });
        if (Number(updates.userRating) > 0 && !(Number(snap.get('userRating')) > 0)) {
            await recordVerifiedGamificationEvent(getFirestore(), uid, 'rate', `movie_rating_${id}`, FieldValue);
        }
        if (typeof updates.review === 'string' && updates.review.trim() && !(typeof snap.get('review') === 'string' && snap.get('review').trim())) {
            await recordVerifiedGamificationEvent(getFirestore(), uid, 'review', `movie_review_${id}`, FieldValue);
        }
        await refreshStats(getFirestore(), uid);
        return { success: true };
    });
    const deleteMyMovieV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        exactObject(request.data, new Set(['movieId']), HttpsError, 'Некорректный запрос удаления фильма');
        const id = validateId(request.data.movieId, HttpsError);
        const ref = getFirestore().collection('users').doc(uid).collection('movies').doc(id);
        const snap = await ref.get();
        if (!snap.exists) throw new HttpsError('not-found', 'Фильм не найден');
        await ref.delete();
        await refreshStats(getFirestore(), uid);
        return { success: true };
    });
    return Object.freeze({ listMyMoviesV1, getMyMovieV1, createMyMovieV1, updateMyMovieV1, deleteMyMovieV1 });
}
