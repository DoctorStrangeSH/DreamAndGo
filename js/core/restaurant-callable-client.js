const REGION = 'europe-west3';
export class RestaurantCallableClient {
    constructor({ firebaseApp, check, backendReady = false, functionsFactory, callableFactory }) {
        this.app = firebaseApp; this.appCheck = check; this.backendReady = backendReady === true;
        this.functionsFactory = functionsFactory; this.callableFactory = callableFactory;
    }
    get isReady() { return Boolean(this.app && this.appCheck && this.backendReady); }
    async invoke(name, payload = {}) {
        if (!this.isReady) {
            const error = new Error('Сервер ресторанов пока не включён для этого окружения.');
            error.code = 'restaurant/backend-not-ready'; throw error;
        }
        const callable = this.callableFactory(this.functionsFactory(this.app, REGION), name);
        const result = await callable(payload);
        if (!result?.data || typeof result.data !== 'object') throw new Error('Сервер вернул некорректный ответ ресторанов.');
        return result.data;
    }
    async list(filters = {}) {
        const result = await this.invoke('listMyRestaurantsV1', filters);
        if (!Array.isArray(result.restaurants)) throw new Error('Некорректный список ресторанов.');
        return result.restaurants;
    }
    async get(restaurantId) {
        const result = await this.invoke('getMyRestaurantV1', { restaurantId });
        if (!result.restaurant || typeof result.restaurant !== 'object') throw new Error('Ресторан не найден.');
        return result.restaurant;
    }
    async create(data) {
        const result = await this.invoke('createMyRestaurantV1', data);
        if (result.success !== true || typeof result.id !== 'string') throw new Error('Не удалось создать ресторан.');
        return result;
    }
    async update(restaurantId, updates) {
        const result = await this.invoke('updateMyRestaurantV1', { restaurantId, updates });
        if (result.success !== true) throw new Error('Не удалось обновить ресторан.');
        return result;
    }
    async remove(restaurantId) {
        const result = await this.invoke('deleteMyRestaurantV1', { restaurantId });
        if (result.success !== true) throw new Error('Не удалось удалить ресторан.');
        return result;
    }
}
