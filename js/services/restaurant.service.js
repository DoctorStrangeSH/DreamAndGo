import { app, appCheck } from '../config/firebase.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-functions.js';
import { RestaurantCallableClient } from '../core/restaurant-callable-client.js';

function isRestaurantBackendReady() {
    return document.querySelector('meta[name="firebase-functions-backend-ready"]')?.content?.trim().toLowerCase() === 'true';
}
function deserializeRestaurant(item) {
    return { ...item, createdAt: item.createdAt ? new Date(item.createdAt) : new Date(), updatedAt: item.updatedAt ? new Date(item.updatedAt) : null };
}
export class RestaurantService {
    constructor() {
        this.cache = new Map();
        this.client = new RestaurantCallableClient({
            firebaseApp: app, check: appCheck, backendReady: isRestaurantBackendReady(),
            functionsFactory: getFunctions, callableFactory: httpsCallable
        });
    }
    async getRestaurants(userId, filters = {}) {
        const key = `${userId || 'current'}_${JSON.stringify(filters || {})}`;
        const cached = this.cache.get(key);
        if (cached && Date.now() - cached.timestamp < 30000) return cached.data;
        try {
            const restaurants = (await this.client.list(filters)).map(deserializeRestaurant);
            this.cache.set(key, { data: restaurants, timestamp: Date.now() });
            return restaurants;
        } catch (error) {
            console.error('Ошибка загрузки ресторанов:', error);
            return [];
        }
    }
    async addRestaurant(_userId, data) {
        try {
            const result = await this.client.create(data); this.clearCache();
            return { success: true, id: result.id };
        } catch (error) {
            console.error('Ошибка добавления ресторана:', error);
            return { success: false, error: error.message };
        }
    }
    async updateRestaurant(_userId, id, updates) {
        try { await this.client.update(id, updates); this.clearCache(); return { success: true }; }
        catch (error) { console.error('Ошибка обновления ресторана:', error); return { success: false, error: error.message }; }
    }
    async deleteRestaurant(_userId, id) {
        try { await this.client.remove(id); this.clearCache(); return { success: true }; }
        catch (error) { console.error('Ошибка удаления ресторана:', error); return { success: false, error: error.message }; }
    }
    async getRestaurant(_userId, id) {
        try { return deserializeRestaurant(await this.client.get(id)); }
        catch (error) { console.error('Ошибка загрузки ресторана:', error); return null; }
    }
    async updateUserStats() { return true; }
    clearCache() { this.cache.clear(); }
}
