const listeners = new Set();
let browserOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
let socketState = 'idle';

function snapshot() {
    return { offline: !browserOnline, socketDown: socketState === 'down' };
}

function emit() {
    const next = snapshot();
    listeners.forEach(listener => listener(next));
}

if (typeof window !== 'undefined') {
    window.addEventListener('online', () => { browserOnline = true; emit(); });
    window.addEventListener('offline', () => { browserOnline = false; emit(); });
}

export function markSocket(state) {
    socketState = state;
    emit();
}

export function subscribeConnection(listener) {
    listeners.add(listener);
    listener(snapshot());
    return () => listeners.delete(listener);
}
