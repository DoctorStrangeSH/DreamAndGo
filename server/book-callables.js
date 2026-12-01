import { recordVerifiedGamificationEvent } from './gamification-callables.js';
const REGION = 'europe-west3';
const STATUSES = new Set(['read', 'reading', 'want_to_read']);
const FIELDS = new Set(['title', 'author', 'status', 'genres', 'year', 'totalPages', 'currentPage', 'userRating', 'review', 'notes', 'quotes', 'isPublic']);
function requireUid(request, HttpsError) {
    const uid = request.auth?.uid;
    if (typeof uid !== 'string' || !uid || uid.length > 128 || uid.includes('/')) throw new HttpsError('unauthenticated', 'Требуется вход в аккаунт');
    return uid;
}
function exactObject(value, allowed, HttpsError, message) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.has(key))) throw new HttpsError('invalid-argument', message);
}
function str(value, field, max, HttpsError, required = false) {
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new HttpsError('invalid-argument', `Некорректное поле: ${field}`);
    return value.trim();
}
function integer(value, field, min, max, HttpsError) {
    if (!Number.isSafeInteger(value) || value < min || value > max) throw new HttpsError('invalid-argument', `Некорректное поле: ${field}`);
    return value;
}
function validateBook(data, HttpsError, partial = false) {
    exactObject(data, FIELDS, HttpsError, 'Переданы недопустимые поля книги');
    const has = key => Object.prototype.hasOwnProperty.call(data, key);
    const out = {};
    for (const [field, max, required] of [['title', 250, true], ['author', 250, true], ['review', 5000, false], ['notes', 5000, false]]) {
        if (!partial || has(field)) out[field] = str(data[field] ?? '', field, max, HttpsError, required);
    }
    if (!partial || has('status')) {
        if (typeof data.status !== 'string' || !STATUSES.has(data.status)) throw new HttpsError('invalid-argument', 'Некорректный статус книги');
        out.status = data.status;
    }
    if (!partial || has('genres')) {
        const genres = data.genres ?? [];
        if (!Array.isArray(genres) || genres.length > 20 || genres.some(g => typeof g !== 'string' || !g.trim() || g.length > 80)) throw new HttpsError('invalid-argument', 'Некорректные жанры');
        out.genres = [...new Set(genres.map(g => g.trim()))];
    }
    for (const [field, min, max, fallback] of [['year', 0, 3000, 0], ['totalPages', 0, 10000000, 0], ['currentPage', 0, 10000000, 0], ['userRating', 0, 10, 0]]) {
        if (!partial || has(field)) out[field] = integer(data[field] ?? fallback, field, min, max, HttpsError);
    }
    if (out.totalPages !== undefined && out.currentPage !== undefined && out.currentPage > out.totalPages && out.totalPages > 0) throw new HttpsError('invalid-argument', 'Текущая страница не может превышать количество страниц');
    if (!partial || has('quotes')) {
        const quotes = data.quotes ?? [];
        if (!Array.isArray(quotes) || quotes.length > 100 || quotes.some(q => typeof q !== 'string' || !q.trim() || q.length > 2000)) throw new HttpsError('invalid-argument', 'Некорректные цитаты');
        out.quotes = quotes.map(q => q.trim());
    }
    if (!partial || has('isPublic')) {
        const value = data.isPublic ?? true;
        if (typeof value !== 'boolean') throw new HttpsError('invalid-argument', 'Некорректная настройка публикации');
        out.isPublic = value;
    }
    return out;
}
function validateId(value, HttpsError) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value) || value === '_init') throw new HttpsError('invalid-argument', 'Некорректный идентификатор книги');
    return value;
}
function serialize(snapshot) {
    const data = snapshot.data();
    const iso = value => value?.toDate ? value.toDate().toISOString() : value instanceof Date ? value.toISOString() : value ?? null;
    return { id: snapshot.id, ...data, createdAt: iso(data.createdAt), updatedAt: iso(data.updatedAt) };
}
async function refreshStats(db, uid) {
    const snap = await db.collection('users').doc(uid).collection('books').get();
    let read = 0, reading = 0, wantToRead = 0, total = 0;
    for (const item of snap.docs) {
        if (item.id === '_init') continue;
        total++;
        if (item.get('status') === 'read') read++;
        if (item.get('status') === 'reading') reading++;
        if (item.get('status') === 'want_to_read') wantToRead++;
    }
    await db.collection('users').doc(uid).set({ stats: { books: total, booksRead: read, booksReading: reading, booksWantToRead: wantToRead } }, { merge: true });
}
export function createBookCallables({ onCall, HttpsError, getFirestore, FieldValue }) {
    const options = { region: REGION, enforceAppCheck: true };
    const listMyBooksV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        const filters = request.data ?? {};
        exactObject(filters, new Set(['status', 'genre', 'rating']), HttpsError, 'Некорректные фильтры книг');
        if (filters.status && filters.status !== 'all' && !STATUSES.has(filters.status)) throw new HttpsError('invalid-argument', 'Некорректный статус');
        if (filters.genre && filters.genre !== 'all' && typeof filters.genre !== 'string') throw new HttpsError('invalid-argument', 'Некорректный жанр');
        if (filters.rating !== undefined && (!Number.isInteger(filters.rating) || filters.rating < 0 || filters.rating > 10)) throw new HttpsError('invalid-argument', 'Некорректная оценка');
        const snap = await getFirestore().collection('users').doc(uid).collection('books').orderBy('createdAt', 'desc').get();
        const books = snap.docs.filter(x => x.id !== '_init').map(serialize)
            .filter(x => !filters.status || filters.status === 'all' || x.status === filters.status)
            .filter(x => !filters.genre || filters.genre === 'all' || (x.genres || []).includes(filters.genre))
            .filter(x => !filters.rating || x.userRating >= filters.rating);
        return { books };
    });
    const getMyBookV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        exactObject(request.data, new Set(['bookId']), HttpsError, 'Некорректный запрос книги');
        const id = validateId(request.data.bookId, HttpsError);
        const snap = await getFirestore().collection('users').doc(uid).collection('books').doc(id).get();
        if (!snap.exists) throw new HttpsError('not-found', 'Книга не найдена');
        return { book: serialize(snap) };
    });
    const createMyBookV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        const input = validateBook(request.data, HttpsError);
        const ref = getFirestore().collection('users').doc(uid).collection('books').doc();
        const now = FieldValue.serverTimestamp();
        await ref.create({ ...input, createdAt: now, updatedAt: now });
        await refreshStats(getFirestore(), uid);
        await recordVerifiedGamificationEvent(getFirestore(), uid, 'add_book', `book_${ref.id}`, FieldValue);
        return { success: true, id: ref.id };
    });
    const updateMyBookV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        exactObject(request.data, new Set(['bookId', 'updates']), HttpsError, 'Некорректный запрос обновления книги');
        const id = validateId(request.data.bookId, HttpsError);
        const updates = validateBook(request.data.updates, HttpsError, true);
        if (!Object.keys(updates).length) throw new HttpsError('invalid-argument', 'Нет полей для обновления');
        const ref = getFirestore().collection('users').doc(uid).collection('books').doc(id);
        const snap = await ref.get();
        if (!snap.exists) throw new HttpsError('not-found', 'Книга не найдена');
        await ref.update({ ...updates, updatedAt: FieldValue.serverTimestamp() });
        if (Number(updates.userRating) > 0 && !(Number(snap.get('userRating')) > 0)) {
            await recordVerifiedGamificationEvent(getFirestore(), uid, 'rate', `book_rating_${id}`, FieldValue);
        }
        if (typeof updates.review === 'string' && updates.review.trim() && !(typeof snap.get('review') === 'string' && snap.get('review').trim())) {
            await recordVerifiedGamificationEvent(getFirestore(), uid, 'review', `book_review_${id}`, FieldValue);
        }
        await refreshStats(getFirestore(), uid);
        return { success: true };
    });
    const deleteMyBookV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        exactObject(request.data, new Set(['bookId']), HttpsError, 'Некорректный запрос удаления книги');
        const id = validateId(request.data.bookId, HttpsError);
        const ref = getFirestore().collection('users').doc(uid).collection('books').doc(id);
        const snap = await ref.get();
        if (!snap.exists) throw new HttpsError('not-found', 'Книга не найдена');
        await ref.delete();
        await refreshStats(getFirestore(), uid);
        return { success: true };
    });
    return Object.freeze({ listMyBooksV1, getMyBookV1, createMyBookV1, updateMyBookV1, deleteMyBookV1 });
}
