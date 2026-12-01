import { recordVerifiedGamificationEvent } from './gamification-callables.js';
const REGION = 'europe-west3';
const TRAVEL_TYPES = new Set(['city', 'nature', 'mountains', 'beach', 'culture']);
const TRAVEL_STATUSES = new Set(['planned', 'visited']);
const CURRENCIES = new Set(['RUB', 'USD', 'EUR']);
const CREATE_FIELDS = new Set([
    'title', 'type', 'status', 'location', 'description',
    'budget', 'rating', 'notes', 'photos', 'isPublic'
]);
const UPDATE_FIELDS = CREATE_FIELDS;

function requireUid(request, HttpsError) {
    const uid = request.auth?.uid;
    if (typeof uid !== 'string' || !uid || uid.length > 128 || uid.includes('/')) {
        throw new HttpsError('unauthenticated', 'Требуется вход в аккаунт');
    }
    return uid;
}

function exactObject(value, allowed, HttpsError, message) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).some(key => !allowed.has(key))) {
        throw new HttpsError('invalid-argument', message);
    }
}

function boundedString(value, field, max, HttpsError, { required = false } = {}) {
    if (typeof value !== 'string' || value.length > max ||
        (required && !value.trim())) {
        throw new HttpsError('invalid-argument', `Некорректное поле: ${field}`);
    }
    return value.trim();
}

function validateTravelInput(data, HttpsError, { partial = false } = {}) {
    exactObject(data, partial ? UPDATE_FIELDS : CREATE_FIELDS, HttpsError, 'Переданы недопустимые поля путешествия');
    const result = {};
    const has = key => Object.prototype.hasOwnProperty.call(data, key);
    if (!partial || has('title')) result.title = boundedString(data.title, 'title', 120, HttpsError, { required: true });
    if (!partial || has('type')) {
        if (typeof data.type !== 'string' || !TRAVEL_TYPES.has(data.type)) throw new HttpsError('invalid-argument', 'Некорректный тип путешествия');
        result.type = data.type;
    }
    if (!partial || has('status')) {
        if (typeof data.status !== 'string' || !TRAVEL_STATUSES.has(data.status)) throw new HttpsError('invalid-argument', 'Некорректный статус путешествия');
        result.status = data.status;
    }
    for (const [field, max] of [['location', 120], ['description', 2000], ['notes', 5000]]) {
        if (!partial || has(field)) result[field] = boundedString(data[field] ?? '', field, max, HttpsError);
    }
    if (!partial || has('rating')) {
        const rating = data.rating ?? 0;
        if (!Number.isInteger(rating) || rating < 0 || rating > 10) throw new HttpsError('invalid-argument', 'Оценка должна быть целым числом от 0 до 10');
        result.rating = rating;
    }
    if (!partial || has('budget')) {
        const budget = data.budget ?? { spent: 0, planned: 0, currency: 'RUB' };
        exactObject(budget, new Set(['spent', 'planned', 'currency']), HttpsError, 'Некорректный бюджет');
        for (const field of ['spent', 'planned']) {
            if (!Number.isSafeInteger(budget[field] ?? 0) || (budget[field] ?? 0) < 0 || (budget[field] ?? 0) > 100000000) {
                throw new HttpsError('invalid-argument', 'Некорректная сумма бюджета');
            }
        }
        const currency = budget.currency ?? 'RUB';
        if (!CURRENCIES.has(currency)) throw new HttpsError('invalid-argument', 'Некорректная валюта');
        result.budget = { spent: budget.spent ?? 0, planned: budget.planned ?? 0, currency };
    }
    if (!partial || has('photos')) {
        const photos = data.photos ?? [];
        if (!Array.isArray(photos) || photos.length > 20 ||
            photos.some(url => typeof url !== 'string' || url.length > 2048 || !/^https:\/\//i.test(url))) {
            throw new HttpsError('invalid-argument', 'Некорректный список фотографий');
        }
        result.photos = [...photos];
    }
    if (!partial || has('isPublic')) {
        const isPublic = data.isPublic ?? true;
        if (typeof isPublic !== 'boolean') throw new HttpsError('invalid-argument', 'Некорректная настройка публикации');
        result.isPublic = isPublic;
    }
    return result;
}

function serializeTravel(snapshot) {
    const data = snapshot.data();
    const toIso = value => {
        if (value?.toDate) return value.toDate().toISOString();
        if (value instanceof Date) return value.toISOString();
        return value ?? null;
    };
    return {
        id: snapshot.id,
        ...data,
        createdAt: toIso(data.createdAt) || new Date().toISOString(),
        updatedAt: toIso(data.updatedAt)
    };
}

function validateTravelId(value, HttpsError) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value) || value === '_init') {
        throw new HttpsError('invalid-argument', 'Некорректный идентификатор путешествия');
    }
    return value;
}

async function refreshTravelStats(db, uid) {
    const travels = await db.collection('users').doc(uid).collection('travels').get();
    let planned = 0;
    let visited = 0;
    let total = 0;
    for (const snapshot of travels.docs) {
        if (snapshot.id === '_init') continue;
        total += 1;
        const status = snapshot.get('status');
        if (status === 'planned') planned += 1;
        if (status === 'visited') visited += 1;
    }
    await db.collection('users').doc(uid).set({
        stats: { travels: total, travelsPlanned: planned, travelsVisited: visited }
    }, { merge: true });
}

export function createTravelCallables({ onCall, HttpsError, getFirestore, FieldValue }) {
    if (typeof onCall !== 'function' || typeof HttpsError !== 'function' ||
        typeof getFirestore !== 'function' || typeof FieldValue?.serverTimestamp !== 'function') {
        throw new TypeError('Некорректная конфигурация путешествий');
    }
    const options = { region: REGION, enforceAppCheck: true };
    const db = getFirestore;

    const listMyTravelsV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        const data = request.data ?? {};
        exactObject(data, new Set(['status', 'type']), HttpsError, 'Некорректные фильтры путешествий');
        if (data.status !== undefined && data.status !== 'all' && !TRAVEL_STATUSES.has(data.status)) {
            throw new HttpsError('invalid-argument', 'Некорректный фильтр статуса');
        }
        if (data.type !== undefined && data.type !== 'all' && !TRAVEL_TYPES.has(data.type)) {
            throw new HttpsError('invalid-argument', 'Некорректный фильтр типа');
        }
        try {
            const snapshot = await db().collection('users').doc(uid).collection('travels').orderBy('createdAt', 'desc').get();
            const travels = snapshot.docs.filter(item => item.id !== '_init').map(serializeTravel)
                .filter(item => !data.status || data.status === 'all' || item.status === data.status)
                .filter(item => !data.type || data.type === 'all' || item.type === data.type);
            return { travels };
        } catch {
            throw new HttpsError('unavailable', 'Не удалось загрузить путешествия');
        }
    });

    const getMyTravelV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        exactObject(request.data, new Set(['travelId']), HttpsError, 'Некорректный запрос путешествия');
        const travelId = validateTravelId(request.data.travelId, HttpsError);
        try {
            const snapshot = await db().collection('users').doc(uid).collection('travels').doc(travelId).get();
            if (!snapshot.exists) throw new HttpsError('not-found', 'Путешествие не найдено');
            return { travel: serializeTravel(snapshot) };
        } catch (error) {
            if (error instanceof HttpsError) throw error;
            throw new HttpsError('unavailable', 'Не удалось загрузить путешествие');
        }
    });

    const createMyTravelV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        const input = validateTravelInput(request.data, HttpsError);
        try {
            const userTravels = db().collection('users').doc(uid).collection('travels');
            const reference = userTravels.doc();
            const now = FieldValue.serverTimestamp();
            await reference.create({ ...input, createdAt: now, updatedAt: now });
            await refreshTravelStats(db(), uid);
            await recordVerifiedGamificationEvent(db(), uid, 'add_travel', `travel_${reference.id}`, FieldValue);
            const created = await reference.get();
            return { success: true, id: reference.id, travel: serializeTravel(created) };
        } catch (error) {
            if (error instanceof HttpsError) throw error;
            throw new HttpsError('unavailable', 'Не удалось создать путешествие');
        }
    });

    const updateMyTravelV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        exactObject(request.data, new Set(['travelId', 'updates']), HttpsError, 'Некорректный запрос обновления путешествия');
        const travelId = validateTravelId(request.data.travelId, HttpsError);
        const updates = validateTravelInput(request.data.updates, HttpsError, { partial: true });
        if (!Object.keys(updates).length) throw new HttpsError('invalid-argument', 'Нет полей для обновления');
        try {
            const reference = db().collection('users').doc(uid).collection('travels').doc(travelId);
            const snapshot = await reference.get();
            if (!snapshot.exists) throw new HttpsError('not-found', 'Путешествие не найдено');
            await reference.update({ ...updates, updatedAt: FieldValue.serverTimestamp() });
        if (Number(updates.rating) > 0 && !(Number(snapshot.get('rating')) > 0)) {
            await recordVerifiedGamificationEvent(db(), uid, 'rate', `travel_rating_${travelId}`, FieldValue);
        }
        if (typeof updates.review === 'string' && updates.review.trim() && !(typeof snap.get('review') === 'string' && snap.get('review').trim())) {
            await recordVerifiedGamificationEvent(db(), uid, 'review', `travel_review_${id}`, FieldValue);
        }
            await refreshTravelStats(db(), uid);
            return { success: true };
        } catch (error) {
            if (error instanceof HttpsError) throw error;
            throw new HttpsError('unavailable', 'Не удалось обновить путешествие');
        }
    });

    const deleteMyTravelV1 = onCall(options, async request => {
        const uid = requireUid(request, HttpsError);
        exactObject(request.data, new Set(['travelId']), HttpsError, 'Некорректный запрос удаления путешествия');
        const travelId = validateTravelId(request.data.travelId, HttpsError);
        try {
            const reference = db().collection('users').doc(uid).collection('travels').doc(travelId);
            const snapshot = await reference.get();
            if (!snapshot.exists) throw new HttpsError('not-found', 'Путешествие не найдено');
            await reference.delete();
            await refreshTravelStats(db(), uid);
            return { success: true };
        } catch (error) {
            if (error instanceof HttpsError) throw error;
            throw new HttpsError('unavailable', 'Не удалось удалить путешествие');
        }
    });

    return Object.freeze({ listMyTravelsV1, getMyTravelV1, createMyTravelV1, updateMyTravelV1, deleteMyTravelV1 });
}
