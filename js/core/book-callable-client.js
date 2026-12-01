const REGION = 'europe-west3';
export class BookCallableClient {
    constructor({ firebaseApp, check, backendReady = false, functionsFactory, callableFactory }) {
        this.app = firebaseApp; this.appCheck = check; this.backendReady = backendReady === true;
        this.functionsFactory = functionsFactory; this.callableFactory = callableFactory;
    }
    get isReady() { return Boolean(this.app && this.appCheck && this.backendReady); }
    async invoke(name, payload = {}) {
        if (!this.isReady) {
            const error = new Error('Сервер книг пока не включён для этого окружения.');
            error.code = 'book/backend-not-ready'; throw error;
        }
        const result = await this.callableFactory(this.functionsFactory(this.app, REGION), name)(payload);
        if (!result?.data || typeof result.data !== 'object') throw new Error('Сервер вернул некорректный ответ книг.');
        return result.data;
    }
    async list(filters = {}) {
        const result = await this.invoke('listMyBooksV1', filters);
        if (!Array.isArray(result.books)) throw new Error('Некорректный список книг.');
        return result.books;
    }
    async get(bookId) {
        const result = await this.invoke('getMyBookV1', { bookId });
        if (!result.book || typeof result.book !== 'object') throw new Error('Книга не найдена.');
        return result.book;
    }
    async create(data) {
        const result = await this.invoke('createMyBookV1', data);
        if (result.success !== true || typeof result.id !== 'string') throw new Error('Не удалось добавить книгу.');
        return result;
    }
    async update(bookId, updates) {
        const result = await this.invoke('updateMyBookV1', { bookId, updates });
        if (result.success !== true) throw new Error('Не удалось обновить книгу.');
        return result;
    }
    async remove(bookId) {
        const result = await this.invoke('deleteMyBookV1', { bookId });
        if (result.success !== true) throw new Error('Не удалось удалить книгу.');
        return result;
    }
}
