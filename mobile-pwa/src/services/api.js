import axios from 'axios';
import { enqueue, isOrderAdd } from '../utils/offlineQueue';

const api = axios.create({
    baseURL: import.meta.env.VITE_API_URL || 'http://localhost:5500/api'
});

api.interceptors.request.use((config) => {
    const token = localStorage.getItem('token');
    if (token) config.headers.Authorization = `Bearer ${token}`;
    if (isOrderAdd(config.url, config.method)) {
        const data = config.data && typeof config.data === 'object' ? { ...config.data } : {};
        if (!data.client_request_id) data.client_request_id = crypto.randomUUID();
        config.data = data;
    }
    return config;
});

api.interceptors.response.use(
    (response) => response,
    (error) => {
        const url = error.config?.url || '';
        if (error.response?.status === 401 && !url.includes('/auth/login')) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            if (window.location.hash && window.location.hash !== '#/' && window.location.hash !== '#') {
                window.location.hash = '#/';
            }
        }
        if (!error.config?.skipOfflineQueue && isOrderAdd(url, error.config?.method) && !error.response) {
            try {
                const raw = error.config?.data;
                const data = typeof raw === 'string' ? JSON.parse(raw) : (raw || {});
                enqueue({
                    url: String(url).includes('/orders/') ? String(url).slice(String(url).indexOf('/orders/')) : url,
                    data,
                    createdAt: new Date().toISOString()
                });
                error.code = 'OFFLINE_QUEUED';
                error.message = 'Bağlantı yok. Sipariş sıraya alındı.';
            } catch (queueError) {
                if (queueError.code === 'OFFLINE_QUEUE_FULL') {
                    error.code = queueError.code;
                    error.message = queueError.message;
                }
            }
        }
        return Promise.reject(error);
    }
);

export default api;