import { app, appCheck } from '../config/firebase.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-functions.js';
import { TravelCallableClient } from '../core/travel-callable-client.js';

function isTravelBackendReady() {
    return document.querySelector('meta[name="firebase-functions-backend-ready"]')
        ?.content?.trim().toLowerCase() === 'true';
}

function deserializeTravel(travel) {
    return {
        ...travel,
        createdAt: travel.createdAt ? new Date(travel.createdAt) : new Date(),
        updatedAt: travel.updatedAt ? new Date(travel.updatedAt) : null
    };
}

export class TravelService {
    constructor() {
        this.cache = new Map();
        this.client = new TravelCallableClient({
            firebaseApp: app,
            check: appCheck,
            backendReady: isTravelBackendReady(),
            functionsFactory: getFunctions,
            callableFactory: httpsCallable
        });
    }

    async getTravels(userId, filters = {}) {
        // UID scopes only the in-memory cache; the server always derives identity from Auth.
        const cacheKey = `${userId || 'current'}_${JSON.stringify(filters || {})}`;
        const cached = this.cache.get(cacheKey);
        if (cached && Date.now() - cached.timestamp < 30000) return cached.data;
        try {
            const travels = (await this.client.list(filters)).map(deserializeTravel);
            this.cache.set(cacheKey, { data: travels, timestamp: Date.now() });
            return travels;
        } catch (error) {
            console.error('Ошибка загрузки путешествий:', error);
            return [];
        }
    }

    async addTravel(_userId, travelData) {
        try {
            const result = await this.client.create(travelData);
            this.clearCache();
            return {
                success: true,
                id: result.id,
                travel: deserializeTravel(result.travel)
            };
        } catch (error) {
            console.error('Ошибка добавления путешествия:', error);
            return { success: false, error: error.message };
        }
    }

    async updateTravel(_userId, travelId, updates) {
        try {
            await this.client.update(travelId, updates);
            this.clearCache();
            return { success: true };
        } catch (error) {
            console.error('Ошибка обновления путешествия:', error);
            return { success: false, error: error.message };
        }
    }

    async deleteTravel(_userId, travelId) {
        try {
            await this.client.remove(travelId);
            this.clearCache();
            return { success: true };
        } catch (error) {
            console.error('Ошибка удаления путешествия:', error);
            return { success: false, error: error.message };
        }
    }

    async getTravel(_userId, travelId) {
        try {
            return deserializeTravel(await this.client.get(travelId));
        } catch (error) {
            console.error('Ошибка загрузки путешествия:', error);
            return null;
        }
    }

    // Aggregate counters are maintained by trusted server operations.
    async updateUserStats() {
        return true;
    }

    clearCache() {
        this.cache.clear();
    }
}
