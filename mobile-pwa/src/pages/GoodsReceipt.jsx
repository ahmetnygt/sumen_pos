import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';
import './GoodsReceipt.css';

function money(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return '';
    return amount.toFixed(2);
}

function cost(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return '';
    return amount.toFixed(4);
}

function readUser() {
    try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch { return null; }
}

function homePath() {
    return readUser()?.role === 'Mutfak' ? '/kitchen-dashboard' : '/waiter-dashboard';
}

function today() {
    const date = new Date();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}

function shortDate(value) {
    const match = String(value || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return '';
    return `${match[3]}.${match[2]}.${match[1]}`;
}

function ingredientLabel(item) {
    if (!item) return '';
    const size = item.pack_size ? `${item.pack_size} ${item.unit}` : item.unit;
    return `${item.name} (${size})`;
}

function previewMath(ingredient, packCount, packPrice) {
    const size = ingredient?.pack_size == null ? null : Number(ingredient.pack_size);
    if (size > 0) {
        return {
            qty: Math.round((packCount * size + Number.EPSILON) * 100) / 100,
            unitCost: Math.round(((packPrice / size) + Number.EPSILON) * 10000) / 10000
        };
    }
    return {
        qty: Math.round((packCount + Number.EPSILON) * 100) / 100,
        unitCost: Math.round((packPrice + Number.EPSILON) * 10000) / 10000
    };
}

function headerSignature(value) {
    return JSON.stringify({
        supplier_name: String(value.supplier_name || '').trim(),
        document_no: String(value.document_no || '').trim(),
        document_date: String(value.document_date || '').slice(0, 10)
    });
}

function lineSignature(value) {
    return JSON.stringify(value.map(row => ({
        ingredient_id: Number(row.ingredient_id),
        pack_count: Number(row.pack_count),
        pack_price: Number(row.pack_price)
    })));
}

function linesFromReceipt(data) {
    return (data.lines || []).map(row => ({ ...row, key: String(row.id) }));
}

const emptyHeader = { supplier_name: '', document_no: '', document_date: '' };
const emptyLine = { ingredient_id: '', pack_count: '', pack_price: '' };

function IngredientPick({ ingredients, value, taken, disabled, onChange }) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const rootRef = useRef(null);
    const selected = ingredients.find(item => String(item.id) === String(value));
    const needle = query.trim().toLocaleLowerCase('tr-TR');
    const matches = ingredients.filter(item => {
        if (taken.has(Number(item.id))) return false;
        return String(item.name || '').toLocaleLowerCase('tr-TR').includes(needle);
    });

    useEffect(() => {
        if (!open) return undefined;
        const close = (event) => {
            if (!rootRef.current?.contains(event.target)) setOpen(false);
        };
        document.addEventListener('mousedown', close);
        document.addEventListener('touchstart', close);
        return () => {
            document.removeEventListener('mousedown', close);
            document.removeEventListener('touchstart', close);
        };
    }, [open]);

    return (
        <div className="gr-pick" ref={rootRef}>
            <input
                value={open ? query : (selected ? ingredientLabel(selected) : '')}
                disabled={disabled}
                placeholder="Ara"
                onMouseDown={() => { if (!disabled) setOpen(true); }}
                onFocus={() => {
                    if (disabled) return;
                    setOpen(true);
                    setQuery('');
                }}
                onChange={(event) => {
                    setQuery(event.target.value);
                    setOpen(true);
                    if (value) onChange('');
                }}
            />
            {open && !disabled && (
                <div className="gr-pick-list">
                    {matches.length === 0 ? <p>Hammadde yok.</p> : matches.map(item => (
                        <button
                            type="button"
                            key={item.id}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => {
                                onChange(String(item.id));
                                setQuery('');
                                setOpen(false);
                            }}
                        >
                            {ingredientLabel(item)}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

export default function GoodsReceipt() {
    const navigate = useNavigate();
    const [rows, setRows] = useState([]);
    const [ingredients, setIngredients] = useState([]);
    const [receipt, setReceipt] = useState(null);
    const [header, setHeader] = useState(emptyHeader);
    const [lines, setLines] = useState([]);
    const [saved, setSaved] = useState(null);
    const [adding, setAdding] = useState(false);
    const [line, setLine] = useState(emptyLine);
    const [dialog, setDialog] = useState(null);
    const [busy, setBusy] = useState(false);
    const [ready, setReady] = useState(false);

    const loadList = async () => {
        const res = await api.get('/goods-receipts');
        setRows(res.data || []);
    };

    useEffect(() => {
        if (readUser()?.role !== 'Admin') {
            navigate(homePath(), { replace: true });
            return undefined;
        }
        loadList().catch(error => setDialog({
            title: 'Belgeler alınamadı',
            message: error.response?.data?.message || 'Belgeler alınamadı.'
        })).finally(() => setReady(true));
        api.get('/inventory/ingredients').then(res => setIngredients(res.data || [])).catch(() => setIngredients([]));
        return undefined;
    }, [navigate]);

    const applySaved = (data) => {
        const nextHeader = {
            supplier_name: data.supplier_name || '',
            document_no: data.document_no || '',
            document_date: String(data.document_date || '').slice(0, 10)
        };
        const nextLines = linesFromReceipt(data);
        setReceipt(data);
        setHeader(nextHeader);
        setLines(nextLines);
        setSaved({ header: headerSignature(nextHeader), lines: lineSignature(nextLines) });
        setAdding(false);
        setLine(emptyLine);
    };

    const openReceipt = async (id) => {
        try {
            const res = await api.get(`/goods-receipts/${id}`);
            applySaved(res.data);
        } catch (error) {
            setDialog({ title: 'Belge açılamadı', message: error.response?.data?.message || 'Belge açılamadı.' });
        }
    };

    const startNew = () => {
        setReceipt({ id: null, status: 'Taslak', lines: [], total: 0, line_count: 0 });
        setHeader({ supplier_name: '', document_no: '', document_date: today() });
        setLines([]);
        setSaved(null);
        setAdding(false);
        setLine(emptyLine);
    };

    const back = () => {
        if (receipt) {
            setReceipt(null);
            setLines([]);
            setSaved(null);
            setAdding(false);
            loadList().catch(() => setRows([]));
            return;
        }
        navigate(homePath());
    };

    const fail = (error, title) => setDialog({
        title,
        message: error.response?.data?.message || title
    });

    const saveAll = async (event) => {
        event.preventDefault();
        setBusy(true);
        try {
            const payload = {
                ...header,
                lines: lines.map(row => ({
                    ingredient_id: row.ingredient_id,
                    pack_count: row.pack_count,
                    pack_price: row.pack_price
                }))
            };
            const res = receipt?.id
                ? await api.put(`/goods-receipts/${receipt.id}`, payload)
                : await api.post('/goods-receipts', payload);
            applySaved(res.data);
        } catch (error) {
            fail(error, 'Kaydedilemedi');
        } finally {
            setBusy(false);
        }
    };

    const addLocalLine = (event) => {
        event.preventDefault();
        const ingredient = ingredients.find(item => String(item.id) === String(line.ingredient_id));
        if (!ingredient) {
            setDialog({ title: 'Satır eklenemedi', message: 'Hammadde seçin.' });
            return;
        }
        if (lines.some(row => Number(row.ingredient_id) === Number(ingredient.id))) {
            setDialog({ title: 'Satır eklenemedi', message: 'Bu hammadde belgede zaten var.' });
            return;
        }
        const packCount = Number(String(line.pack_count).replace(',', '.'));
        const packPrice = line.pack_price === '' ? NaN : Number(String(line.pack_price).replace(',', '.'));
        if (!Number.isFinite(packCount) || packCount <= 0) {
            setDialog({ title: 'Satır eklenemedi', message: 'Paket adedi pozitif olmalıdır.' });
            return;
        }
        if (!Number.isFinite(packPrice) || packPrice < 0) {
            setDialog({ title: 'Satır eklenemedi', message: 'Paket fiyatı yazın.' });
            return;
        }
        const math = previewMath(ingredient, packCount, packPrice);
        setLines(current => [...current, {
            key: `local-${Date.now()}`,
            ingredient_id: ingredient.id,
            name: ingredient.name,
            unit: ingredient.unit,
            pack_count: packCount,
            pack_price: packPrice,
            qty: math.qty,
            unit_cost: math.unitCost,
            line_total: Math.round((packCount * packPrice + Number.EPSILON) * 100) / 100
        }]);
        setLine(emptyLine);
        setAdding(false);
    };

    const runDialog = async () => {
        const job = dialog?.run;
        setDialog(null);
        if (job) await job();
    };

    const ask = (title, message, confirmLabel, danger, path) => {
        setDialog({
            title,
            message,
            confirmLabel,
            danger,
            run: async () => {
                setBusy(true);
                try {
                    const res = await api.post(`/goods-receipts/${receipt.id}/${path}`);
                    applySaved(res.data);
                } catch (error) {
                    fail(error, 'İşlem yapılamadı');
                } finally {
                    setBusy(false);
                }
            }
        });
    };

    const draft = receipt?.status === 'Taslak';
    const approved = receipt?.status === 'Onaylandı';
    const clean = Boolean(saved)
        && saved.header === headerSignature(header)
        && saved.lines === lineSignature(lines);
    const canApprove = Boolean(receipt?.id) && lines.length > 0 && clean;
    const total = lines.reduce((sum, row) => sum + Number(row.line_total || 0), 0);
    const taken = new Set(lines.map(row => Number(row.ingredient_id)));

    return (
        <div className={`gr-page${receipt ? ' gr-open' : ''}`}>
            <header className="gr-top">
                <button type="button" onClick={back}>Geri</button>
                <h1>Mal Kabul</h1>
            </header>

            {!receipt && ready && (
                <>
                    <div className="gr-actions">
                        <button type="button" className="gr-new" onClick={startNew}>+ Yeni Belge</button>
                    </div>
                    {rows.length === 0 ? (
                        <p className="gr-empty">Henüz bir mal girişi yapılmadı.</p>
                    ) : (
                        <div className="gr-list">
                            {rows.map(row => (
                                <button type="button" key={row.id} className="gr-card" onClick={() => openReceipt(row.id)}>
                                    <span>
                                        <strong>{row.supplier_name}</strong>
                                        <em>{shortDate(row.document_date)} · {row.document_no}</em>
                                    </span>
                                    <span className="gr-card-side">
                                        <b>{row.status}</b>
                                        <small>{money(row.total)} TL</small>
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}
                </>
            )}

            {receipt && (
                <>
                    <form id="gr-save" className="gr-form" onSubmit={saveAll}>
                        <label>
                            Tedarikçi
                            <input value={header.supplier_name} disabled={!draft || busy} onChange={event => setHeader({ ...header, supplier_name: event.target.value })} required />
                        </label>
                        <label>
                            Belge no
                            <input value={header.document_no} disabled={!draft || busy} onChange={event => setHeader({ ...header, document_no: event.target.value })} required />
                            <small>Aynı tedarikçi ve tarihte bir kez.</small>
                        </label>
                        <label>
                            Tarih
                            <input type="date" value={header.document_date} disabled={!draft || busy} onChange={event => setHeader({ ...header, document_date: event.target.value })} required />
                        </label>
                    </form>

                    <div className="gr-lines">
                        {lines.map(row => (
                            <article key={row.key} className="gr-line">
                                <span>
                                    <strong>{row.name}</strong>
                                    <em>{money(row.pack_count)} paket · {money(row.qty)} {row.unit} · birim {cost(row.unit_cost)}</em>
                                </span>
                                <span className="gr-line-side">
                                    <b>{money(row.line_total)} TL</b>
                                    {draft && (
                                        <button type="button" disabled={busy} onClick={() => setLines(current => current.filter(item => item.key !== row.key))}>✕</button>
                                    )}
                                </span>
                            </article>
                        ))}
                        {lines.length === 0 && <p className="gr-muted">Satır yok.</p>}
                    </div>

                    {draft && !adding && (
                        <button type="button" className="gr-add" disabled={busy} onClick={() => setAdding(true)}>+ Satır</button>
                    )}

                    {draft && adding && (
                        <form className="gr-form gr-add-form" onSubmit={addLocalLine}>
                            <div className="gr-field">
                                <span>Hammadde</span>
                                <IngredientPick
                                    ingredients={ingredients}
                                    value={line.ingredient_id}
                                    taken={taken}
                                    disabled={busy}
                                    onChange={ingredientId => setLine({ ...line, ingredient_id: ingredientId })}
                                />
                                <small>Belgede bir kez.</small>
                            </div>
                            <label>
                                Paket
                                <input inputMode="decimal" value={line.pack_count} onChange={event => setLine({ ...line, pack_count: event.target.value })} required />
                                <small>Gelen paket adedi.</small>
                            </label>
                            <label>
                                Paket fiyatı
                                <input inputMode="decimal" value={line.pack_price} onChange={event => setLine({ ...line, pack_price: event.target.value })} required />
                                <small>KDV dahil.</small>
                            </label>
                            <div className="gr-add-actions">
                                <button type="button" disabled={busy} onClick={() => { setAdding(false); setLine(emptyLine); }}>Vazgeç</button>
                                <button type="submit" className="on" disabled={busy}>Ekle</button>
                            </div>
                        </form>
                    )}

                    <footer className="gr-bar">
                        <span>{lines.length} kalem · {money(total)} TL</span>
                        <div>
                            {draft && <button type="submit" form="gr-save" disabled={busy}>Kaydet</button>}
                            {draft && (
                                <button type="button" className="on" disabled={busy || !canApprove} onClick={() => ask(
                                    'Belgeyi onayla',
                                    'Belge stoğa işlenir. Miktar mevcut stoğa eklenir.',
                                    'Onayla',
                                    false,
                                    'approve'
                                )}>Onayla</button>
                            )}
                            {approved && (
                                <button type="button" className="danger" disabled={busy} onClick={() => ask(
                                    'Belgeyi geri al',
                                    'Miktar stoktan düşer. Şube fiyatı bu giriş hiç olmamış gibi yeniden hesaplanır.',
                                    'Geri al',
                                    true,
                                    'reverse'
                                )}>Geri al</button>
                            )}
                        </div>
                    </footer>
                </>
            )}

            {dialog && (
                <div className="gr-dialog" onClick={() => setDialog(null)}>
                    <div className="gr-dialog-card" onClick={event => event.stopPropagation()}>
                        <h2>{dialog.title}</h2>
                        <p>{dialog.message}</p>
                        <div className="gr-dialog-actions">
                            {dialog.run ? (
                                <>
                                    <button type="button" onClick={() => setDialog(null)}>Vazgeç</button>
                                    <button type="button" className={dialog.danger ? 'danger' : 'on'} onClick={runDialog}>{dialog.confirmLabel}</button>
                                </>
                            ) : (
                                <button type="button" className="on" onClick={() => setDialog(null)}>Tamam</button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
