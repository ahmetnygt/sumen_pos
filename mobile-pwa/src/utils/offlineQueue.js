import { toast } from 'react-hot-toast';

const KEY = 'sumen-offline-orders';
const MAX = 30;
const listeners = new Set();

export function isOrderAdd(url, method) {
    if (String(method || 'get').toLowerCase() !== 'post') return false;
    const text = String(url || '');
    const marker = text.indexOf('/orders/');
    const path = (marker >= 0 ? text.slice(marker) : text).split('?')[0];
    if (path === '/orders/fast-sale/items') return true;
    return /^\/orders\/table\/[^/]+\/items$/.test(path);
}

function emit() {
    const count = readQueue().length;
    listeners.forEach(listener => listener(count));
}

export function readQueue() {
    try {
        const parsed = JSON.parse(localStorage.getItem(KEY) || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        return [];
    }
}

export function subscribeQueue(listener) {
    listeners.add(listener);
    listener(readQueue().length);
    return () => listeners.delete(listener);
}

export function enqueue(entry) {
    const list = readQueue();
    if (list.length >= MAX) {
        const error = new Error('Çevrimdışı sıra dolu. Bağlantıyı kontrol edin.');
        error.code = 'OFFLINE_QUEUE_FULL';
        throw error;
    }
    list.push(entry);
    localStorage.setItem(KEY, JSON.stringify(list));
    emit();
}

function keepForRetry(error) {
    if (!error.response) return true;
    const status = error.response.status;
    if (status === 401 || status >= 500) return true;
    return status === 409 && error.response.data?.code === 'IDEMPOTENT_PENDING';
}

let flushing = false;

export async function flushQueue(api) {
    if (flushing) return { sent: 0, kept: readQueue().length, dropped: 0, busy: true };
    flushing = true;
    let sent = 0;
    let dropped = 0;
    try {
        const list = readQueue();
        const keep = [];
        for (let index = 0; index < list.length; index += 1) {
            const entry = list[index];
            try {
                await api.post(entry.url, entry.data, { skipOfflineQueue: true });
                sent += 1;
            } catch (error) {
                if (keepForRetry(error)) {
                    keep.push(...list.slice(index));
                    break;
                }
                dropped += 1;
            }
        }
        localStorage.setItem(KEY, JSON.stringify(keep));
        emit();
        if (dropped > 0) {
            toast.error(dropped === 1 ? 'Bir sipariş gönderilemedi.' : `${dropped} sipariş gönderilemedi.`);
        }
        return { sent, kept: keep.length, dropped };
    } finally {
        flushing = false;
    }
}
