export class TravelCallableClient {
    constructor({ firebaseApp, check, backendReady = false, functionsFactory, callableFactory }) {
        this.app = firebaseApp;
        this.appCheck = check;
        this.backendReady = backendReady === true;
        this.functionsFactory = functionsFactory;
        this.callableFactory = callableFactory;
    }

    get isReady() {
        return Boolean(this.app && this.appCheck && this.backendReady);
    }

    async invoke(name, payload = {}) {
        if (!this.isReady) {
            const error = new Error('Сервер путешествий пока не включён для этого окружения.');
            error.code = 'travel/backend-not-ready';
            throw error;
        }
        const functions = this.functionsFactory(this.app, 'europe-west3');
        const callable = this.callableFactory(functions, name);
        const result = await callable(payload);
        if (!result?.data || typeof result.data !== 'object') {
            throw new Error('Сервер вернул некорректный ответ путешествий.');
        }
        return result.data;
    }

    async list(filters = {}) {
        const result = await this.invoke('listMyTravelsV1', filters);
        if (!Array.isArray(result.travels)) throw new Error('Некорректный список путешествий.');
        return result.travels;
    }

    async get(travelId) {
        const result = await this.invoke('getMyTravelV1', { travelId });
        if (!result.travel || typeof result.travel !== 'object') throw new Error('Путешествие не найдено.');
        return result.travel;
    }

    async create(travel) {
        const result = await this.invoke('createMyTravelV1', travel);
        if (result.success !== true || typeof result.id !== 'string' || !result.travel) {
            throw new Error('Не удалось создать путешествие.');
        }
        return result;
    }

    async update(travelId, updates) {
        const result = await this.invoke('updateMyTravelV1', { travelId, updates });
        if (result.success !== true) throw new Error('Не удалось обновить путешествие.');
        return result;
    }

    async remove(travelId) {
        const result = await this.invoke('deleteMyTravelV1', { travelId });
        if (result.success !== true) throw new Error('Не удалось удалить путешествие.');
        return result;
    }
}
