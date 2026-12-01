import { APP_CONFIG } from '../config/constants.js';
import { app, appCheck } from '../config/firebase.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-functions.js';
import { MovieCallableClient } from '../core/movie-callable-client.js';

export class MovieService {
    constructor() {
        this.workerUrl = APP_CONFIG.CLOUDFLARE_WORKER_URL;
        this.cache = new Map();
        this.userMoviesCache = new Map();
        this.client = new MovieCallableClient({
            firebaseApp: app,
            check: appCheck,
            backendReady: document.querySelector('meta[name="firebase-functions-backend-ready"]')?.content?.trim().toLowerCase() === 'true',
            functionsFactory: getFunctions,
            callableFactory: httpsCallable
        });
    }

    async searchMovies(query, page = 1) {
        try {
            const cacheKey = `search_${query}_${page}`;
            
            if (this.cache.has(cacheKey)) {
                const cached = this.cache.get(cacheKey);
                if (Date.now() - cached.timestamp < 300000) {
                    return cached.data;
                }
            }

            const endpoint = `/proxy/search/movie?query=${encodeURIComponent(query)}&language=ru-RU&page=${page}`;
            const data = await this.fetchFromWorker(endpoint);
            
            if (!data || data.error) {
                throw new Error(data?.error || 'No data');
            }

            const movies = data.results.map(movie => ({
                id: movie.id,
                title: movie.title,
                originalTitle: movie.original_title,
                overview: movie.overview,
                poster: movie.poster_path ? `${this.workerUrl}/image/t/p/w500${movie.poster_path}` : null,
                backdrop: movie.backdrop_path ? `${this.workerUrl}/image/t/p/w1280${movie.backdrop_path}` : null,
                rating: Math.round(movie.vote_average / 2),
                releaseDate: movie.release_date,
                genreIds: movie.genre_ids,
                popularity: movie.popularity,
                voteAverage: movie.vote_average,
                voteCount: movie.vote_count
            }));

            const result = {
                movies,
                totalPages: data.total_pages,
                totalResults: data.total_results,
                page: data.page
            };

            this.cache.set(cacheKey, {
                data: result,
                timestamp: Date.now()
            });

            return result;
        } catch (error) {
            console.error('Ошибка поиска фильмов:', error);
            return { movies: [], totalPages: 0, totalResults: 0, page: 1 };
        }
    }

    async getPopularMovies(page = 1) {
        try {
            const cacheKey = `popular_${page}`;
            
            if (this.cache.has(cacheKey)) {
                const cached = this.cache.get(cacheKey);
                if (Date.now() - cached.timestamp < 300000) {
                    return cached.data;
                }
            }

            const endpoint = `/proxy/movie/popular?language=ru-RU&page=${page}`;
            const data = await this.fetchFromWorker(endpoint);
            
            if (!data || data.error) {
                throw new Error(data?.error || 'No data');
            }

            const movies = data.results.map(movie => ({
                id: movie.id,
                title: movie.title,
                originalTitle: movie.original_title,
                overview: movie.overview,
                poster: movie.poster_path ? `${this.workerUrl}/image/t/p/w500${movie.poster_path}` : null,
                backdrop: movie.backdrop_path ? `${this.workerUrl}/image/t/p/w1280${movie.backdrop_path}` : null,
                rating: Math.round(movie.vote_average / 2),
                releaseDate: movie.release_date,
                genreIds: movie.genre_ids,
                popularity: movie.popularity,
                voteAverage: movie.vote_average
            }));

            const result = {
                movies,
                totalPages: data.total_pages,
                page: data.page
            };

            this.cache.set(cacheKey, {
                data: result,
                timestamp: Date.now()
            });

            return result;
        } catch (error) {
            console.error('Ошибка загрузки популярных фильмов:', error);
            return { movies: [], totalPages: 0, page: 1 };
        }
    }

    async getMovieDetails(movieId) {
        try {
            const endpoint = `/proxy/movie/${movieId}?language=ru-RU`;
            const data = await this.fetchFromWorker(endpoint);
            
            if (!data || data.error) {
                throw new Error(data?.error || 'No data');
            }

            return {
                id: data.id,
                title: data.title,
                originalTitle: data.original_title,
                overview: data.overview,
                poster: data.poster_path ? `${this.workerUrl}/image/t/p/w500${data.poster_path}` : null,
                backdrop: data.backdrop_path ? `${this.workerUrl}/image/t/p/w1280${data.backdrop_path}` : null,
                rating: Math.round(data.vote_average / 2),
                releaseDate: data.release_date,
                genres: data.genres || [],
                runtime: data.runtime,
                budget: data.budget,
                revenue: data.revenue,
                tagline: data.tagline,
                status: data.status,
                voteAverage: data.vote_average,
                voteCount: data.vote_count,
                productionCountries: data.production_countries || []
            };
        } catch (error) {
            console.error('Ошибка загрузки деталей фильма:', error);
            return null;
        }
    }

    async fetchFromWorker(endpoint) {
        const url = `${this.workerUrl}${endpoint}`;
        
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);

        try {
            const response = await fetch(url, {
                signal: controller.signal,
                headers: {
                    'Accept': 'application/json'
                }
            });

            clearTimeout(timeout);

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            return await response.json();
        } catch (error) {
            clearTimeout(timeout);
            
            if (error.name === 'AbortError') {
                throw new Error('Сервер не отвечает');
            }
            
            throw error;
        }
    }

    async getUserMovies(userId, filters = {}) {
        // UID scopes only the in-memory cache; the server derives identity from Auth.
        const cacheKey = `${userId || 'current'}_${JSON.stringify(filters || {})}`;
        const cached = this.userMoviesCache.get(cacheKey);
        if (cached && Date.now() - cached.timestamp < 30000) return cached.data;
        try {
            const movies = (await this.client.list(filters)).map(movie => ({
                ...movie,
                createdAt: movie.createdAt ? new Date(movie.createdAt) : new Date(),
                updatedAt: movie.updatedAt ? new Date(movie.updatedAt) : null
            }));
            this.userMoviesCache.set(cacheKey, { data: movies, timestamp: Date.now() });
            return movies;
        } catch (error) {
            console.error('Ошибка загрузки фильмов пользователя:', error);
            return [];
        }
    }

    async addMovie(_userId, movieData) {
        try {
            const payload = {
                ...movieData,
                status: movieData.status || 'to_watch',
                userRating: movieData.userRating || 0,
                review: movieData.review || ''
            };
            const result = await this.client.create(payload);
            this.userMoviesCache.clear();
            return { success: true, id: result.id };
        } catch (error) {
            console.error('Ошибка добавления фильма:', error);
            return { success: false, error: error.message };
        }
    }

    async updateMovie(_userId, movieId, updates) {
        try {
            await this.client.update(movieId, updates);
            this.userMoviesCache.clear();
            return { success: true };
        } catch (error) {
            console.error('Ошибка обновления фильма:', error);
            return { success: false, error: error.message };
        }
    }

    async deleteMovie(_userId, movieId) {
        try {
            await this.client.remove(movieId);
            this.userMoviesCache.clear();
            return { success: true };
        } catch (error) {
            console.error('Ошибка удаления фильма:', error);
            return { success: false, error: error.message };
        }
    }

    async updateUserStats() { return true; }

    clearCache() {
        this.cache.clear();
    }
}