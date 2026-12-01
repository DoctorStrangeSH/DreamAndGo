const REGION = 'europe-west3';
export class MovieCallableClient {
    constructor({ firebaseApp, check, backendReady = false, functionsFactory, callableFactory }) {
        this.app = firebaseApp; this.appCheck = check; this.backendReady = backendReady === true;
        this.functionsFactory = functionsFactory; this.callableFactory = callableFactory;
    }
    get isReady() { return Boolean(this.app && this.appCheck && this.backendReady); }
    async invoke(name, payload = {}) {
        if (!this.isReady) {
            const error = new Error('Сервер фильмов пока не включён для этого окружения.');
            error.code = 'movie/backend-not-ready'; throw error;
        }
        const callable = this.callableFactory(this.functionsFactory(this.app, REGION), name);
        const result = await callable(payload);
        if (!result?.data || typeof result.data !== 'object') throw new Error('Сервер вернул некорректный ответ фильмов.');
        return result.data;
    }
    async list(filters = {}) {
        const result = await this.invoke('listMyMoviesV1', filters);
        if (!Array.isArray(result.movies)) throw new Error('Некорректный список фильмов.');
        return result.movies;
    }
    async get(movieId) {
        const result = await this.invoke('getMyMovieV1', { movieId });
        if (!result.movie || typeof result.movie !== 'object') throw new Error('Фильм не найден.');
        return result.movie;
    }
    async create(data) {
        const result = await this.invoke('createMyMovieV1', data);
        if (result.success !== true || typeof result.id !== 'string') throw new Error('Не удалось добавить фильм.');
        return result;
    }
    async update(movieId, updates) {
        const result = await this.invoke('updateMyMovieV1', { movieId, updates });
        if (result.success !== true) throw new Error('Не удалось обновить фильм.');
        return result;
    }
    async remove(movieId) {
        const result = await this.invoke('deleteMyMovieV1', { movieId });
        if (result.success !== true) throw new Error('Не удалось удалить фильм.');
        return result;
    }
}
