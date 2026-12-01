import { app, appCheck } from '../config/firebase.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-functions.js';
import { BookCallableClient } from '../core/book-callable-client.js';

function deserializeBook(book) {
    return { ...book, createdAt: book.createdAt ? new Date(book.createdAt) : new Date(), updatedAt: book.updatedAt ? new Date(book.updatedAt) : null };
}
export class BookService {
    constructor() {
        this.cache = new Map();
        this.client = new BookCallableClient({
            firebaseApp: app, check: appCheck,
            backendReady: document.querySelector('meta[name="firebase-functions-backend-ready"]')?.content?.trim().toLowerCase() === 'true',
            functionsFactory: getFunctions, callableFactory: httpsCallable
        });
    }
    async getBooks(userId, filters = {}) {
        const key = `${userId || 'current'}_${JSON.stringify(filters || {})}`;
        const cached = this.cache.get(key);
        if (cached && Date.now() - cached.timestamp < 30000) return cached.data;
        try {
            const books = (await this.client.list(filters)).map(deserializeBook);
            this.cache.set(key, { data: books, timestamp: Date.now() });
            return books;
        } catch (error) {
            console.error('Ошибка загрузки книг:', error);
            return [];
        }
    }
    async addBook(_userId, data) {
        try {
            const result = await this.client.create({ ...data, userRating: data.userRating || 0, review: data.review || '', notes: data.notes || '', quotes: data.quotes || [], isPublic: data.isPublic !== false });
            this.cache.clear();
            return { success: true, id: result.id };
        } catch (error) { console.error('Ошибка добавления книги:', error); return { success: false, error: error.message }; }
    }
    async updateBook(_userId, bookId, updates) {
        try { await this.client.update(bookId, updates); this.cache.clear(); return { success: true }; }
        catch (error) { console.error('Ошибка обновления книги:', error); return { success: false, error: error.message }; }
    }
    async deleteBook(_userId, bookId) {
        try { await this.client.remove(bookId); this.cache.clear(); return { success: true }; }
        catch (error) { console.error('Ошибка удаления книги:', error); return { success: false, error: error.message }; }
    }
    async getBook(_userId, bookId) {
        try { return deserializeBook(await this.client.get(bookId)); }
        catch (error) { console.error('Ошибка загрузки книги:', error); return null; }
    }
    async updateUserStats() { return true; }
}
