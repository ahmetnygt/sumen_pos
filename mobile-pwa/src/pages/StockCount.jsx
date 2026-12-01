import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';
import { useNumpadKeys } from '../utils/numpadKeys';
import './StockCount.css';

function readUser() {
    try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch (error) { return null; }
}

export default function StockCount() {
    const navigate = useNavigate();
    const user = readUser();
    const back = user?.role === 'Mutfak' ? '/kitchen-dashboard' : '/waiter-dashboard';
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [count, setCount] = useState(null);
    const [ingredients, setIngredients] = useState([]);
    const [query, setQuery] = useState('');
    const [zone, setZone] = useState('Tümü');
    const [tab, setTab] = useState('all');
    const [startZone, setStartZone] = useState('');
    const [note, setNote] = useState('');
    const [sheet, setSheet] = useState(null);
    const [sheetOn, setSheetOn] = useState(false);
    const [field, setField] = useState('amount');
    const [values, setValues] = useState({ amount: '', pack: '', open: '' });
    const [saving, setSaving] = useState(false);
    const [askSubmit, setAskSubmit] = useState(false);
    const fieldRef = useRef('amount');
    const zoneSet = useRef(false);
    const sheetTimer = useRef(null);
    const sheetGen = useRef(0);

    const load = useCallback(async () => {
        const res = await api.get('/stock-counts/active', { params: { blind: true } });
        const next = res.data?.count || null;
        setCount(next);
        setIngredients(res.data?.ingredients || []);
        if (next?.zone && !zoneSet.current) {
            zoneSet.current = true;
            setZone(next.zone);
        }
        return res.data;
    }, []);

    useEffect(() => {
        let gone = false;
        load()
            .catch(err => { if (!gone) setError(err.response?.data?.message || 'Sayım alınamadı.'); })
            .finally(() => { if (!gone) setLoading(false); });
        return () => { gone = true; };
    }, [load]);

    const zones = useMemo(() => {
        const names = new Set();
        ingredients.forEach(row => { if (row.zone) names.add(row.zone); });
        return ['Tümü', ...names];
    }, [ingredients]);

    const filtered = useMemo(() => {
        const text = query.trim().toLocaleLowerCase('tr');
        return ingredients.filter(row => {
            if (tab === 'open' && row.item) return false;
            if (tab === 'done' && !row.item) return false;
            if (zone !== 'Tümü' && (row.zone || '') !== zone) return false;
            if (text && !row.name.toLocaleLowerCase('tr').includes(text)) return false;
            return true;
        });
    }, [ingredients, query, tab, zone]);

    const counted = ingredients.filter(row => row.item).length;

    const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const openLine = (row, keepOpen = false) => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        const nextField = row.pack_size ? 'pack' : 'amount';
        fieldRef.current = nextField;
        setField(nextField);
        setValues({
            amount: row.pack_size || !row.item ? '' : String(row.item.counted_amount),
            pack: row.item?.pack_count == null ? '' : String(row.item.pack_count),
            open: row.item?.open_amount == null ? '' : String(row.item.open_amount)
        });
        setSheet(row);
        setError('');
        if (keepOpen && sheetOn) return;
        clearTimeout(sheetTimer.current);
        if (reducedMotion()) {
            setSheetOn(true);
            return;
        }
        setSheetOn(false);
        const gen = ++sheetGen.current;
        requestAnimationFrame(() => requestAnimationFrame(() => {
            if (sheetGen.current === gen) setSheetOn(true);
        }));
    };

    const closeSheet = () => {
        sheetGen.current += 1;
        if (!sheet) return;
        const finish = () => {
            setSheetOn(false);
            setSheet(null);
        };
        if (!sheetOn || reducedMotion()) {
            clearTimeout(sheetTimer.current);
            finish();
            return;
        }
        setSheetOn(false);
        clearTimeout(sheetTimer.current);
        sheetTimer.current = setTimeout(finish, 360);
    };

    const onDigit = useCallback((digit) => {
        setValues(prev => {
            const key = fieldRef.current;
            const current = prev[key] || '';
            if (current.length >= 8) return prev;
            return { ...prev, [key]: current + digit };
        });
    }, []);

    const onDot = useCallback(() => {
        setValues(prev => {
            const key = fieldRef.current;
            const current = prev[key] || '';
            if (current.includes('.')) return prev;
            return { ...prev, [key]: current ? `${current}.` : '0.' };
        });
    }, []);

    const onBackspace = useCallback(() => {
        setValues(prev => {
            const key = fieldRef.current;
            return { ...prev, [key]: (prev[key] || '').slice(0, -1) };
        });
    }, []);

    const onClear = useCallback(() => {
        setValues(prev => ({ ...prev, [fieldRef.current]: '' }));
    }, []);

    useNumpadKeys(Boolean(sheet) && sheetOn, { onDigit, onDot, onBackspace, onClear });

    useEffect(() => () => clearTimeout(sheetTimer.current), []);

    useEffect(() => {
        if (!askSubmit) return undefined;
        const onKey = (event) => {
            if (event.key === 'Escape') setAskSubmit(false);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [askSubmit]);

    useEffect(() => {
        if (!sheet) return undefined;
        const onKey = (event) => {
            if (event.key === 'Escape') closeSheet();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [sheet, sheetOn]);

    const total = sheet?.pack_size
        ? (Number(values.pack || 0) * Number(sheet.pack_size)) + Number(values.open || 0)
        : Number(values.amount || 0);

    const persist = async (andNext) => {
        if (!count || !sheet) return;
        if (!sheet.pack_size && values.amount === '') {
            setError('Miktar girin.');
            return;
        }
        const body = { ingredient_id: sheet.id };
        if (sheet.pack_size) {
            body.pack_count = values.pack === '' ? 0 : values.pack;
            body.open_amount = values.open === '' ? 0 : values.open;
        } else {
            body.counted_amount = values.amount;
        }
        const list = filtered;
        const index = list.findIndex(row => row.id === sheet.id);
        const next = list.slice(index + 1).find(row => !row.item)
            || list.find(row => row.id !== sheet.id && !row.item);
        setSaving(true);
        setError('');
        try {
            await api.put(`/stock-counts/${count.id}/items`, body, { params: { blind: true } });
            await load();
            if (andNext && next) openLine(next, true);
            else closeSheet();
        } catch (err) {
            setError(err.response?.data?.message || 'Kalem kaydedilemedi.');
        } finally {
            setSaving(false);
        }
    };

    const start = async () => {
        setSaving(true);
        setError('');
        try {
            await api.post('/stock-counts', { zone: startZone || null, note });
            zoneSet.current = false;
            if (startZone) {
                zoneSet.current = true;
                setZone(startZone);
            }
            await load();
        } catch (err) {
            setError(err.response?.data?.message || 'Sayım açılamadı.');
        } finally {
            setSaving(false);
        }
    };

    const submit = async () => {
        if (!count || counted < 1) return;
        setAskSubmit(false);
        setSaving(true);
        setError('');
        try {
            await api.post(`/stock-counts/${count.id}/submit`);
            await load();
        } catch (err) {
            setError(err.response?.data?.message || 'Onaya gönderilemedi.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="sc-page">
            <header className="sc-top">
                <button type="button" onClick={() => navigate(back)}>Geri</button>
                <h1>Stok Sayımı</h1>
            </header>

            {loading && <p className="sc-info">Sayım hazırlanıyor</p>}
            {!loading && error && !sheet && <p className="sc-error">{error}</p>}

            {!loading && !count && (
                <section className="sc-start">
                    <h2>Sayım Başlat</h2>
                    <p>Tek taslak açılır. Bölge başlangıç filtresidir. Boş satırlar durur; stok onaydan sonra fark kadar değişir.</p>
                    <label>
                        Bölge
                        <select value={startZone} onChange={event => setStartZone(event.target.value)}>
                            <option value="">Tümü</option>
                            {zones.filter(name => name !== 'Tümü').map(name => <option key={name} value={name}>{name}</option>)}
                        </select>
                    </label>
                    <label>
                        Not
                        <input value={note} maxLength={200} placeholder="Opsiyonel" onChange={event => setNote(event.target.value)} />
                    </label>
                    <button type="button" className="sc-primary" disabled={saving} onClick={start}>Sayım Başlat</button>
                </section>
            )}

            {!loading && count?.status === 'Onay Bekliyor' && (
                <section className="sc-start">
                    <h2>Onay bekliyor</h2>
                    <p>Bu sayım yönetici incelemesine gönderildi. Onaylanana veya taslağa dönene kadar düzenlenemez.</p>
                    {count.note && <p>{count.note}</p>}
                </section>
            )}

            {!loading && count?.status === 'Taslak' && (
                <>
                    <div className="sc-tools">
                        <input className="sc-search" value={query} placeholder="Hammadde ara" onChange={event => setQuery(event.target.value)} />
                        <div className="sc-filters">
                            <div className="sc-tabs">
                                <button type="button" className={tab === 'open' ? 'on' : ''} onClick={() => setTab('open')}>Sayılmayanlar</button>
                                <button type="button" className={tab === 'done' ? 'on' : ''} onClick={() => setTab('done')}>Sayılanlar</button>
                                <button type="button" className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>Tümü</button>
                            </div>
                            <div className="sc-chips">
                                {zones.map(name => (
                                    <button type="button" key={name} className={zone === name ? 'on' : ''} onClick={() => setZone(name)}>{name}</button>
                                ))}
                            </div>
                        </div>
                    </div>
                    <div className="sc-list">
                        {filtered.map(row => (
                            <button type="button" key={row.id} className="sc-row" onClick={() => openLine(row)}>
                                <span>
                                    <strong>{row.name}</strong>
                                    <em>{row.unit}{row.zone ? ` · ${row.zone}` : ''}</em>
                                </span>
                                {row.item ? (
                                    <span className="sc-done">
                                        <b>{Number(row.item.counted_amount).toFixed(2)}</b>
                                        <small>{row.item.counted_by_name}</small>
                                    </span>
                                ) : <span className="sc-slot" />}
                            </button>
                        ))}
                        {filtered.length === 0 && <p className="sc-info">Bu filtrede hammadde yok.</p>}
                    </div>
                    <footer className="sc-bar">
                        <span>{counted} kalem sayıldı</span>
                        <button type="button" disabled={saving || counted < 1} onClick={() => setAskSubmit(true)}>Onaya Gönder</button>
                    </footer>
                </>
            )}

            {askSubmit && (
                <div className="sc-dialog" onClick={() => setAskSubmit(false)}>
                    <div className="sc-dialog-card" onClick={event => event.stopPropagation()}>
                        <h2>Onaya gönder</h2>
                        <p>Sayım yönetici incelemesine gider. Onaylanana veya taslağa dönene kadar düzenlenemez.</p>
                        <div className="sc-dialog-actions">
                            <button type="button" onClick={() => setAskSubmit(false)}>Vazgeç</button>
                            <button type="button" className="on" disabled={saving} onClick={submit}>Onaya Gönder</button>
                        </div>
                    </div>
                </div>
            )}

            {sheet && (
                <div className={`sc-sheet-backdrop${sheetOn ? ' open' : ''}`} onClick={closeSheet}>
                    <div className="sc-sheet" onClick={event => event.stopPropagation()}>
                        <div className="sc-sheet-head">
                            <div>
                                <h2>{sheet.name}</h2>
                                <p>{sheet.unit}{sheet.zone ? ` · ${sheet.zone}` : ''}</p>
                            </div>
                            <button type="button" onClick={closeSheet}>Kapat</button>
                        </div>
                        {sheet.pack_size ? (
                            <div className="sc-fields">
                                <button type="button" className={field === 'pack' ? 'on' : ''} onClick={() => { fieldRef.current = 'pack'; setField('pack'); }}>
                                    <span>Kapalı Adet</span>
                                    <em>× {Number(sheet.pack_size)} {sheet.unit}</em>
                                    <b>{values.pack || '0'}</b>
                                </button>
                                <button type="button" className={field === 'open' ? 'on' : ''} onClick={() => { fieldRef.current = 'open'; setField('open'); }}>
                                    <span>Açık Miktar</span>
                                    <b>{values.open || '0'}</b>
                                </button>
                            </div>
                        ) : (
                            <button type="button" className="sc-single on" onClick={() => { fieldRef.current = 'amount'; setField('amount'); }}>
                                <span>Miktar ({sheet.unit})</span>
                                <b>{values.amount || '0'}</b>
                            </button>
                        )}
                        <p className="sc-total">Toplam {Number.isFinite(total) ? total.toFixed(2) : '0.00'} {sheet.unit}</p>
                        {error && <p className="sc-error">{error}</p>}
                        <div className="sc-pad">
                            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'C'].map(key => (
                                <button
                                    type="button"
                                    key={key}
                                    onClick={() => {
                                        if (key === 'C') onClear();
                                        else if (key === '.') onDot();
                                        else onDigit(key);
                                    }}
                                >{key}</button>
                            ))}
                        </div>
                        <div className="sc-save">
                            <button type="button" disabled={saving} onClick={() => persist(false)}>Kaydet</button>
                            <button type="button" className="on" disabled={saving} onClick={() => persist(true)}>Kaydet ve Sonraki</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
