import { useEffect, useState } from 'react';
import { subscribeConnection } from '../utils/connectionBus';
import './ConnectionBar.css';

export default function ConnectionBar() {
    const [link, setLink] = useState({ offline: typeof navigator !== 'undefined' && !navigator.onLine, socketDown: false });

    useEffect(() => subscribeConnection(setLink), []);

    const alert = link.offline || link.socketDown;
    useEffect(() => {
        document.documentElement.classList.toggle('connection-alert', alert);
        return () => document.documentElement.classList.remove('connection-alert');
    }, [alert]);

    if (!alert) return null;

    return (
        <div className="connection-bar" role="status">
            {link.offline ? 'İnternet bağlantısı yok' : 'Sunucu bağlantısı koptu'}
        </div>
    );
}
