import { recordVerifiedGamificationEvent } from './gamification-callables.js';
const REGION = 'europe-west3';
const CUISINES = new Set(['Итальянская', 'Японская', 'Русская', 'Французская', 'Мексиканская', 'Китайская', 'Индийская', 'Грузинская']);
const STATUSES = new Set(['visited', 'want_to_visit']);
const FIELDS = new Set(['name', 'cuisine', 'status', 'address', 'visitDate', 'avgBill', 'userRating', 'favoriteDishes', 'review', 'photos', 'isPublic']);

function requireUid(request, HttpsError) {
    const uid = request.auth?.uid;
    if (typeof uid !== 'string' || !uid || uid.length > 128 || uid.includes('/')) {
        throw new HttpsError('unauthenticated', 'Требуется вход в аккаунт');
    }
    return uid;
}
function exactObject(value, allowed, HttpsError, message) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.has(key))) {
        throw new HttpsError('invalid-argument', message);
    }
}
function stringValue(value, field, max, HttpsError, required = false) {
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
        throw new HttpsError('invalid-argument', `Некорректное поле: ${field}`);
    }
    return value.trim();
}
function validateRestaurant(data, HttpsError, partial = false) {
    exactObject(data, FIELDS, HttpsError, 'Переданы недопустимые поля ресторана');
    const has = key => Object.prototype.hasOwnProperty.call(data, key);
    const out = {};
    if (!partial || has('name')) out.name = stringValue(data.name, 'name', 120, HttpsError, true);
    if (!partial || has('cuisine')) {
        const cuisine = data.cuisine ?? '';
        if (typeof cuisine !== 'string' || (cuisine && !CUISINES.has(cuisine))) throw new HttpsError('invalid-argument', 'Некорректная кухня');
        out.cuisine = cuisine;
    }
    if (!partial || has('status')) {
        if (typeof data.status !== 'string' || !STATUSES.has(data.status)) throw new HttpsError('invalid-argument', 'Некорректный статус ресторана');
        out.status = data.status;
    }
    for (const [field, max] of [['address', 300], ['review', 3000], ['visitDate', 10]]) {
        if (!partial || has(field)) out[field] = stringValue(data[field] ?? '', field, max, HttpsError);
    }
    if (!partial || has('avgBill')) {
        const amount = data.avgBill ?? 0;
        if (!Number.isSafeInteger(amount) || amount < 0 || amount > 100000000) throw new HttpsError('invalid-argument', 'Некорректный средний чек');
        out.avgBill = amount;
    }
    if (!partial || has('userRating')) {
        const rating = data.userRating ?? 0;
        if (!Number.isInteger(rating) || rating < 0 || rating > 10) throw new HttpsError('invalid-argument', 'Оценка должна быть от 0 до 10');
        out.userRating = rating;
    }
    if (!partial || has('favoriteDishes')) {
        const dishes = data.favoriteDishes ?? [];
        if (!Array.isArray(dishes) || dishes.length > 30 || dishes.some(x => typeof x !== 'string' || !x.trim() || x.length > 100)) throw new HttpsError('invalid-argument', 'Некорректный список блюд');
        out.favoriteDishes = dishes.map(x => x.trim());
    }
    if (!partial || has('photos')) {
        const photos = data.photos ?? [];
        if (!Array.isArray(photos) || photos.length > 20 || photos.some(x => typeof x !== 'string' || x.length > 2048 || !/^https:\/\//i.test(x))) throw new HttpsError('invalid-argument', 'Некорректные фотографии');
        out.photos = [...photos];
    }
    if (!partial || has('isPublic')) {
        const isPublic = data.isPublic ?? true;
        if (typeof isPublic !== 'boolean') throw new HttpsError('invalid-argument', 'Некорректная настройка публикации');
        out.isPublic = isPublic;
    }
    return out;
}
function validateId(value, HttpsError) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value) || value === '_init') throw new HttpsError('invalid-argument', 'Некорректный идентификатор ресторана');
    return value;
}
function serialize(snapshot) {
    const data = snapshot.data();
    const iso = value => value?.toDate ? value.toDate().toISOString() : value instanceof Date ? value.toISOString() : value ?? null;
    return { id: snapshot.id, ...data, createdAt: iso(data.createdAt), updatedAt: iso(data.updatedAt) };
}
async function refreshStats(db, uid) {
    const collection = db.collection('users').doc(uid).collection('restaurants');
    const snapshot = await collection.get();
    let visited = 0, wantToVisit = 0, total = 0;
    for (const item of snapshot.docs) {
        if (item.id === '_init') continue;
        total++;
        if (item.get('status') === 'visited') visited++;
        if (item.get('status') === 'want_to_visit') wantToVisit++;
    }
    await db.collection('users').doc(uid).set({ stats: { restaurants: total, restaurantsVisited: visited, restaurantsWantToVisit: wantToVisit } }, { merge: true });
}
export function createRestaurantCallables({ onCall, HttpsError, getFirestore, FieldValue }) {
    const options = { region: REGION, enforceAppCheck: true };
    const db = getFirestore;
    const listMyRestaurantsV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        const filters = request.data ?? {};
        exactObject(filters, new Set(['cuisine', 'status', 'rating']), HttpsError, 'Некорректные фильтры ресторанов');
        if (filters.cuisine && filters.cuisine !== 'all' && !CUISINES.has(filters.cuisine)) throw new HttpsError('invalid-argument', 'Некорректная кухня');
        if (filters.status && filters.status !== 'all' && !STATUSES.has(filters.status)) throw new HttpsError('invalid-argument', 'Некорректный статус');
        if (filters.rating !== undefined && (!Number.isInteger(filters.rating) || filters.rating < 0 || filters.rating > 10)) throw new HttpsError('invalid-argument', 'Некорректный фильтр оценки');
        const snap = await db().collection('users').doc(uid).collection('restaurants').orderBy('createdAt', 'desc').get();
        const restaurants = snap.docs.filter(x => x.id !== '_init').map(serialize)
            .filter(x => !filters.cuisine || filters.cuisine === 'all' || x.cuisine === filters.cuisine)
            .filter(x => !filters.status || filters.status === 'all' || x.status === filters.status)
            .filter(x => !filters.rating || x.userRating >= filters.rating);
        return { restaurants };
    });
    const getMyRestaurantV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        exactObject(request.data, new Set(['restaurantId']), HttpsError, 'Некорректный запрос ресторана');
        const id = validateId(request.data.restaurantId, HttpsError);
        const snap = await db().collection('users').doc(uid).collection('restaurants').doc(id).get();
        if (!snap.exists) throw new HttpsError('not-found', 'Ресторан не найден');
        return { restaurant: serialize(snap) };
    });
    const createMyRestaurantV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        const input = validateRestaurant(request.data, HttpsError);
        const collection = db().collection('users').doc(uid).collection('restaurants');
        const ref = collection.doc();
        const now = FieldValue.serverTimestamp();
        await ref.create({ ...input, createdAt: now, updatedAt: now });
        await refreshStats(db(), uid);
        await recordVerifiedGamificationEvent(db(), uid, 'add_restaurant', `restaurant_${ref.id}`, FieldValue);
        return { success: true, id: ref.id };
    });
    const updateMyRestaurantV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        exactObject(request.data, new Set(['restaurantId', 'updates']), HttpsError, 'Некорректный запрос обновления ресторана');
        const id = validateId(request.data.restaurantId, HttpsError);
        const updates = validateRestaurant(request.data.updates, HttpsError, true);
        if (!Object.keys(updates).length) throw new HttpsError('invalid-argument', 'Нет полей для обновления');
        const ref = db().collection('users').doc(uid).collection('restaurants').doc(id);
        const snap = await ref.get();
        if (!snap.exists) throw new HttpsError('not-found', 'Ресторан не найден');
        await ref.update({ ...updates, updatedAt: FieldValue.serverTimestamp() });
        if (Number(updates.userRating) > 0 && !(Number(snap.get('userRating')) > 0)) {
            await recordVerifiedGamificationEvent(db(), uid, 'rate', `restaurant_rating_${id}`, FieldValue);
        }
        if (typeof updates.review === 'string' && updates.review.trim() && !(typeof snap.get('review') === 'string' && snap.get('review').trim())) {
            await recordVerifiedGamificationEvent(db(), uid, 'review', `restaurant_review_${id}`, FieldValue);
        }
        await refreshStats(db(), uid);
        return { success: true };
    });
    const deleteMyRestaurantV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        exactObject(request.data, new Set(['restaurantId']), HttpsError, 'Некорректный запрос удаления ресторана');
        const id = validateId(request.data.restaurantId, HttpsError);
        const ref = db().collection('users').doc(uid).collection('restaurants').doc(id);
        const snap = await ref.get();
        if (!snap.exists) throw new HttpsError('not-found', 'Ресторан не найден');
        await ref.delete();
        await refreshStats(db(), uid);
        return { success: true };
    });
    return Object.freeze({ listMyRestaurantsV1, getMyRestaurantV1, createMyRestaurantV1, updateMyRestaurantV1, deleteMyRestaurantV1 });
}
