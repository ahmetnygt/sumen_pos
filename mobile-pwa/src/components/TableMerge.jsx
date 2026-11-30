import { useState } from 'react';
import api from '../services/api';
import './TableMerge.css';

export default function TableMerge({ source, picked, onClose, onBack, onDone }) {
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const run = async (mode) => {
        if (!picked || busy) return;
        setBusy(true);
        setError('');
        try {
            const res = await api.post(`/orders/table/${source.id}/merge`, {
                targetTableId: picked.id,
                mode
            });
            onDone(res.data);
        } catch (err) {
            setError(err.response?.data?.message || 'Birleştirilemedi.');
            setBusy(false);
        }
    };

    return (
        <div className="merge-modal" onClick={onClose}>
            <div className="merge-card" onClick={(event) => event.stopPropagation()} role="dialog" aria-label="Masa birleştir">
                <div className="merge-head">
                    <h3>{source.name} ve {picked.name}</h3>
                    <button type="button" onClick={onClose}>Vazgeç</button>
                </div>
                {error && <p className="merge-error">{error}</p>}
                <div className="merge-choices">
                    <button type="button" disabled={busy} onClick={() => run('here')}>{source.name} masasında topla</button>
                    <button type="button" disabled={busy} onClick={() => run('there')}>{picked.name} masasında topla</button>
                    <button type="button" disabled={busy} onClick={() => run('both')}>İkisi de dolu kalsın</button>
                    <button type="button" className="merge-back" disabled={busy} onClick={onBack}>Geri</button>
                </div>
            </div>
        </div>
    );
}
