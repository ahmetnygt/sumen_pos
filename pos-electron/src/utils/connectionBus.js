const states = new Map();
const listeners = new Set();
let browserOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

function snapshot() {
    const tracked = [...states.values()];
    const socketDown = tracked.some(state => state === 'down') && !tracked.some(state => state === 'up');
    return { offline: !browserOnline, socketDown };
}

function emit() {
    const next = snapshot();
    listeners.forEach(listener => listener(next));
}

if (typeof window !== 'undefined') {
    window.addEventListener('online', () => { browserOnline = true; emit(); });
    window.addEventListener('offline', () => { browserOnline = false; emit(); });
}

export function watchSocket(socket) {
    const id = Symbol('socket');
    const mark = (state) => { states.set(id, state); emit(); };
    states.set(id, 'pending');
    const onConnect = () => mark('up');
    const onDisconnect = () => mark('down');
    const onError = () => mark('down');
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onError);
    return () => {
        socket.off('connect', onConnect);
        socket.off('disconnect', onDisconnect);
        socket.off('connect_error', onError);
        states.delete(id);
        emit();
    };
}

export function subscribeConnection(listener) {
    listeners.add(listener);
    listener(snapshot());
    return () => listeners.delete(listener);
}
