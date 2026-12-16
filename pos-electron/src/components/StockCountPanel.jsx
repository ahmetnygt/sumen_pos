import React, { useEffect, useMemo, useRef, useState } from 'react';
import api from '../services/api';

function when(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
}

function money(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return '';
    return amount.toFixed(2);
}

function signed(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return '—';
    return `${amount > 0 ? '+' : ''}${amount.toFixed(2)}`;
}

function diffClass(value) {
    const amount = Number(value);
    if (amount < 0) return 'diff-neg';
    if (amount > 0) return 'diff-pos';
    return '';
}

export default function StockCountPanel({ ingredients = [], mode = 'entry' }) {
    const entry = mode === 'entry';
    const [session, setSession] = useState(null);
    const [catalog, setCatalog] = useState([]);
    const [history, setHistory] = useState([]);
    const [past, setPast] = useState(null);
    const [drafts, setDrafts] = useState({});
    const [zone, setZone] = useState('');
    const [note, setNote] = useState('');
    const [query, setQuery] = useState('');
    const [chip, setChip] = useState('Tümü');
    const [listTab, setListTab] = useState('all');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState(null);
    const [confirm, setConfirm] = useState(null);
    const chipReady = useRef(false);

    const startZones = useMemo(() => {
        const names = new Set();
        ingredients.forEach(row => { if (row.zone) names.add(row.zone); });
        return [...names];
    }, [ingredients]);

    const zoneNames = useMemo(() => {
        const names = new Set();
        catalog.forEach(row => { if (row.zone) names.add(row.zone); });
        return ['Tümü', ...names];
    }, [catalog]);

    const load = async () => {
        const [activeRes, listRes] = await Promise.all([
            api.get('/stock-counts/active'),
            api.get('/stock-counts')
        ]);
        const current = activeRes.data?.count || null;
        const rows = activeRes.data?.ingredients || [];
        setSession(current);
        setCatalog(rows);
        setHistory((listRes.data || []).filter(row => row.status === 'Tamamlandı' || row.status === 'İptal'));
        setDrafts(prev => {
            const next = {};
            rows.forEach(row => {
                if (row.item) {
                    next[row.id] = {
                        counted_amount: row.item.counted_amount,
                        pack_count: row.item.pack_count ?? '',
                        open_amount: row.item.open_amount ?? ''
                    };
                } else {
                    next[row.id] = prev[row.id] || { counted_amount: '', pack_count: '', open_amount: '' };
                }
            });
            return next;
        });
        if (current?.zone && !chipReady.current) {
            chipReady.current = true;
            setChip(current.zone);
        }
    };

    useEffect(() => {
        load().catch(error => setNotice({
            title: 'Sayım alınamadı',
            message: error.response?.data?.message || 'Sayım alınamadı.'
        }));
    }, []);

    useEffect(() => {
        if (!notice && !confirm && !past) return undefined;
        const onKey = (event) => {
            if (event.key !== 'Escape') return;
            if (notice) setNotice(null);
            else if (confirm) setConfirm(null);
            else setPast(null);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [notice, confirm, past]);

    const visible = useMemo(() => {
        const text = query.trim().toLocaleLowerCase('tr');
        return catalog.filter(row => {
            if (listTab === 'open' && row.item) return false;
            if (listTab === 'done' && !row.item) return false;
            if (chip !== 'Tümü' && (row.zone || '') !== chip) return false;
            if (text && !row.name.toLocaleLowerCase('tr').includes(text)) return false;
            return true;
        });
    }, [catalog, query, chip, listTab]);

    const counted = catalog.filter(row => row.item).length;

    const start = async (event) => {
        event.preventDefault();
        setBusy(true);
        try {
            await api.post('/stock-counts', { zone: zone || null, note });
            setZone('');
            setNote('');
            chipReady.current = false;
            await load();
        } catch (error) {
            setNotice({ title: 'Sayım açılamadı', message: error.response?.data?.message || 'Sayım açılamadı.' });
        } finally {
            setBusy(false);
        }
    };

    const saveRow = async (row) => {
        const draft = drafts[row.id] || {};
        if (!row.pack_size && (draft.counted_amount === '' || draft.counted_amount == null)) {
            setNotice({ title: 'Miktar girin', message: 'Bu satır için sayılan miktarı yaz.' });
            return;
        }
        const body = { ingredient_id: row.id };
        if (row.pack_size) {
            body.pack_count = draft.pack_count === '' ? 0 : draft.pack_count;
            body.open_amount = draft.open_amount === '' ? 0 : draft.open_amount;
        } else {
            body.counted_amount = draft.counted_amount;
        }
        setBusy(true);
        try {
            await api.put(`/stock-counts/${session.id}/items`, body);
            await load();
        } catch (error) {
            setNotice({ title: 'Kalem kaydedilemedi', message: error.response?.data?.message || 'Kalem kaydedilemedi.' });
        } finally {
            setBusy(false);
        }
    };

    const runAct = async (path) => {
        setConfirm(null);
        setBusy(true);
        try {
            await api.post(`/stock-counts/${session.id}/${path}`);
            setPast(null);
            await load();
        } catch (error) {
            setNotice({ title: 'İşlem yapılamadı', message: error.response?.data?.message || 'İşlem yapılamadı.' });
        } finally {
            setBusy(false);
        }
    };

    const act = (path, ask) => {
        if (!ask) {
            runAct(path);
            return;
        }
        setConfirm({ ...ask, run: () => runAct(path) });
    };

    const openPast = async (row) => {
        try {
            const res = await api.get(`/stock-counts/${row.id}/review`);
            setPast(res.data);
        } catch (error) {
            setNotice({ title: 'Sayım detayı alınamadı', message: error.response?.data?.message || 'Sayım detayı alınamadı.' });
        }
    };

    const setDraft = (id, patch) => {
        setDrafts(prev => ({ ...prev, [id]: { ...prev[id], ...patch } }));
    };

    const preview = (row) => {
        const draft = drafts[row.id] || {};
        const packEmpty = draft.pack_count === '' || draft.pack_count == null;
        const openEmpty = draft.open_amount === '' || draft.open_amount == null;
        if (packEmpty && openEmpty) return null;
        return Number(draft.pack_count || 0) * Number(row.pack_size) + Number(draft.open_amount || 0);
    };

    const drafting = entry && session?.status === 'Taslak';
    const waiting = entry && session && session.status !== 'Taslak';

    return (
        <div className="count-desk">
            {entry && !session && (
                <form className="count-start" onSubmit={start}>
                    <h3>Sayım Başlat</h3>
                    <p>Tek taslak açılır, kalem buradan veya telefondan girilir. Bölge başlangıç filtresidir. Onay stoğu fark kadar değiştirir.</p>
                    <div className="count-start-row">
                        <select value={zone} onChange={event => setZone(event.target.value)}>
                            <option value="">Tüm bölgeler</option>
                            {startZones.map(name => <option key={name} value={name}>{name}</option>)}
                        </select>
                        <input value={note} maxLength={200} placeholder="Not (opsiyonel)" onChange={event => setNote(event.target.value)} />
                        <button type="submit" className="add-btn" disabled={busy}>Sayım Başlat</button>
                    </div>
                </form>
            )}

            {waiting && (
                <section className="count-card">
                    <h3>{session.status}</h3>
                    <p>Sayım onay bekliyor.</p>
                </section>
            )}

            {!entry && !session && (
                <section className="count-card">
                    <h3>Açık sayım yok</h3>
                </section>
            )}

            {(drafting || (!entry && session)) && (
                <section className="count-card">
                    <div className="count-head">
                        <div>
                            <h3>{session.status}</h3>
                            <p>
                                {session.started_by_name || 'Personel'}
                                {session.zone ? ` · ${session.zone}` : ''}
                                {session.note ? ` · ${session.note}` : ''}
                                {session.started_at ? ` · ${when(session.started_at)}` : ''}
                            </p>
                        </div>
                        <div className="count-actions">
                            {drafting && (
                                <button type="button" className="primary" disabled={busy || counted < 1} onClick={() => act('submit', { title: 'Onaya gönder', message: 'Sayım yönetici incelemesine gider. Onaylanana veya taslağa dönene kadar personel düzenleyemez.', confirmLabel: 'Onaya Gönder' })}>Onaya Gönder</button>
                            )}
                            {!entry && session.status === 'Onay Bekliyor' && (
                                <button type="button" disabled={busy} onClick={() => act('reopen')}>Tekrar Sayıma Gönder</button>
                            )}
                            {(drafting || !entry) && (
                                <button type="button" className="danger" disabled={busy} onClick={() => act('cancel', { title: 'Sayımı iptal et', message: 'Taslak kapanır. Stok değişmez.', confirmLabel: 'İptal Et', danger: true })}>İptal Et</button>
                            )}
                            {!entry && session.status === 'Onay Bekliyor' && (
                                <button type="button" className="primary" disabled={busy || counted < 1} onClick={() => act('approve', { title: 'Stoka işle', message: 'Farklar mevcut stoka eklenir. Sayılan miktar stoğun yerine yazılmaz.', confirmLabel: 'Onayla ve Stoka İşle' })}>Onayla ve Stoka İşle</button>
                            )}
                        </div>
                    </div>
                    <div className="count-filters">
                        <input value={query} placeholder="Hammadde ara" onChange={event => setQuery(event.target.value)} />
                        <div className="count-chips">
                            {zoneNames.map(name => (
                                <button type="button" key={name} className={chip === name ? 'on' : ''} onClick={() => setChip(name)}>{name}</button>
                            ))}
                        </div>
                        <div className="count-chips">
                            <button type="button" className={listTab === 'open' ? 'on' : ''} onClick={() => setListTab('open')}>Sayılmayanlar</button>
                            <button type="button" className={listTab === 'done' ? 'on' : ''} onClick={() => setListTab('done')}>Sayılanlar</button>
                            <button type="button" className={listTab === 'all' ? 'on' : ''} onClick={() => setListTab('all')}>Tümü</button>
                        </div>
                    </div>
                    <div className="count-table-wrap">
                        <table className="luxury-table count-table count-entry">
                            <thead>
                                <tr>
                                    <th>Hammadde</th>
                                    <th>Bölge</th>
                                    <th>Sayan</th>
                                    <th>Beklenen</th>
                                    <th>Sayılan</th>
                                    <th>Fark</th>
                                    {drafting && <th></th>}
                                </tr>
                            </thead>
                            <tbody>
                                {visible.map(row => {
                                    const draft = drafts[row.id] || {};
                                    const expected = row.item ? row.item.expected_amount : row.stock_amount;
                                    return (
                                        <tr key={row.id}>
                                            <td>{row.name}<span className="count-unit">{row.unit}</span></td>
                                            <td>{row.zone || '—'}</td>
                                            <td>{row.item?.counted_by_name || '—'}</td>
                                            <td>{money(expected)}</td>
                                            <td>
                                                {drafting && row.pack_size ? (
                                                    <span className="count-pack">
                                                        <input type="number" min="0" step="0.01" value={draft.pack_count} onChange={event => setDraft(row.id, { pack_count: event.target.value })} />
                                                        <span>x {money(row.pack_size)}</span>
                                                        <input type="number" min="0" step="0.01" value={draft.open_amount} onChange={event => setDraft(row.id, { open_amount: event.target.value })} />
                                                        <b>{preview(row) == null ? '' : money(preview(row))}</b>
                                                    </span>
                                                ) : drafting ? (
                                                    <input type="number" min="0" step="0.01" value={draft.counted_amount ?? ''} onChange={event => setDraft(row.id, { counted_amount: event.target.value })} />
                                                ) : (
                                                    row.item ? money(row.item.counted_amount) : '—'
                                                )}
                                            </td>
                                            <td className={diffClass(row.item?.diff_amount)}>{row.item ? signed(row.item.diff_amount) : '—'}</td>
                                            {drafting && <td><button type="button" disabled={busy} onClick={() => saveRow(row)}>Kaydet</button></td>}
                                        </tr>
                                    );
                                })}
                                {visible.length === 0 && (
                                    <tr><td colSpan={drafting ? 7 : 6}>Bu filtrede hammadde yok.</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </section>
            )}

            {!entry && (
            <section className="count-card">
                <h3>Geçmiş Sayımlar</h3>
                <div className="count-table-wrap">
                    <table className="luxury-table count-table">
                        <thead>
                            <tr>
                                <th>Tarih</th>
                                <th>Durum</th>
                                <th>Bölge</th>
                                <th>Not</th>
                                <th>Kalem</th>
                                <th>Başlatan</th>
                            </tr>
                        </thead>
                        <tbody>
                            {history.map(row => (
                                <tr key={row.id} className="count-history-row" onClick={() => openPast(row)}>
                                    <td>{when(row.completed_at || row.started_at)}</td>
                                    <td>{row.status}</td>
                                    <td>{row.zone || '—'}</td>
                                    <td>{row.note || '—'}</td>
                                    <td>{row.item_count}</td>
                                    <td>{row.started_by_name || '—'}</td>
                                </tr>
                            ))}
                            {history.length === 0 && <tr><td colSpan="6">Geçmiş sayım yok.</td></tr>}
                        </tbody>
                    </table>
                </div>
            </section>
            )}

            {past && (
                <div className="modal-overlay" onClick={() => setPast(null)}>
                    <div className="modal-box count-review-box" onClick={event => event.stopPropagation()}>
                        <button type="button" className="close-modal" onClick={() => setPast(null)}>✖</button>
                        <h3>{past.count?.status}</h3>
                        <p className="count-review-meta">
                            {when(past.count?.completed_at || past.count?.started_at)}
                            {past.count?.zone ? ` · ${past.count.zone}` : ''}
                            {past.count?.started_by_name ? ` · ${past.count.started_by_name}` : ''}
                            {past.count?.note ? ` · ${past.count.note}` : ''}
                        </p>
                        <div className="count-review-scroll">
                            <table className="luxury-table count-table">
                                <thead>
                                    <tr>
                                        <th>Hammadde</th>
                                        <th>Bölge</th>
                                        <th>Sayan</th>
                                        <th>Beklenen</th>
                                        <th>Sayılan</th>
                                        <th>Fark</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {(past.items || []).map(row => (
                                        <tr key={row.ingredient_id}>
                                            <td>{row.name}</td>
                                            <td>{row.zone || '—'}</td>
                                            <td>{row.counted_by_name || '—'}</td>
                                            <td>{money(row.expected_amount)}</td>
                                            <td>{money(row.counted_amount)}</td>
                                            <td className={diffClass(row.diff_amount)}>{signed(row.diff_amount)}</td>
                                        </tr>
                                    ))}
                                    {(past.items || []).length === 0 && <tr><td colSpan="6">Bu sayımda kalem yok.</td></tr>}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {(confirm || notice) && (
                <div className="modal-overlay" onClick={() => (notice ? setNotice(null) : setConfirm(null))}>
                    <div className="modal-box count-ask-box" onClick={event => event.stopPropagation()}>
                        <h3>{(notice || confirm).title}</h3>
                        <p>{(notice || confirm).message}</p>
                        <div className="count-ask-actions">
                            {notice ? (
                                <button type="button" className="go" onClick={() => setNotice(null)}>Tamam</button>
                            ) : (
                                <>
                                    <button type="button" className="ghost" onClick={() => setConfirm(null)}>Vazgeç</button>
                                    <button type="button" className={confirm.danger ? 'danger' : 'go'} onClick={confirm.run}>{confirm.confirmLabel}</button>
                                </>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
