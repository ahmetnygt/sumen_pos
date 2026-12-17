import { useEffect, useRef, useState } from 'react';
import api from '../services/api';
import { MenuGlyph, ProductMark } from './menuIcons';
import StockWarn, { shortagesFor, stockShortages } from './StockWarn';
import './FastSaleDesk.css';

function shortageText(rows) {
    return (rows || []).map(row => row.name).filter(Boolean).join(', ');
}

function parseOptions(value) {
    let current = value;
    for (let i = 0; i < 2 && typeof current === 'string'; i += 1) {
        try { current = JSON.parse(current); } catch (error) { return []; }
    }
    return Array.isArray(current) ? current : [];
}

function money(value) {
    return `${Number(value || 0).toFixed(2)} ₺`;
}

function emptyTicket() {
    return { OrderItems: [], total_amount: 0, paid_amount: 0, discount_amount: 0 };
}

function totalsOf(order) {
    const total = Number(order?.total_amount || 0);
    const discount = Number(order?.discount_amount || 0);
    const paid = Number(order?.paid_amount || 0);
    const remaining = Math.max(0, total - discount - paid);
    return { total, discount, paid, remaining };
}

export default function FastSaleDesk({ page = false, stacked = false, onClose, onPaid }) {
    const busy = useRef(false);
    const [menu, setMenu] = useState([]);
    const [availability, setAvailability] = useState({ products: {}, options: {} });
    const [categoryId, setCategoryId] = useState(null);
    const [order, setOrder] = useState(emptyTicket());
    const [loading, setLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    const [product, setProduct] = useState(null);
    const [activeOptions, setActiveOptions] = useState([]);
    const [stockWarn, setStockWarn] = useState(null);
    const [payOpen, setPayOpen] = useState(false);
    const [discountType, setDiscountType] = useState('amount');
    const [discountValue, setDiscountValue] = useState('');
    const [payAmount, setPayAmount] = useState('');
    const [payError, setPayError] = useState('');
    const [notice, setNotice] = useState(null);

    const loadTicket = async () => {
        const res = await api.get('/orders/fast-sale');
        setOrder(res.data?.id ? res.data : emptyTicket());
    };

    useEffect(() => {
        let live = true;
        Promise.all([
            api.get('/menu'),
            api.get('/menu/availability').catch(() => ({ data: { products: {}, options: {} } })),
            api.get('/orders/fast-sale')
        ]).then(([menuRes, availRes, ticketRes]) => {
            if (!live) return;
            const rows = menuRes.data || [];
            setMenu(rows);
            setAvailability(availRes.data || { products: {}, options: {} });
            if (rows.length) setCategoryId(rows[0].id);
            setOrder(ticketRes.data?.id ? ticketRes.data : emptyTicket());
        }).catch(() => {
            if (live) setNotice({ text: 'Hızlı satış açılamadı.' });
        }).finally(() => {
            if (live) setLoading(false);
        });
        return () => { live = false; };
    }, []);

    const items = order?.OrderItems || [];
    const { total, discount, paid, remaining } = totalsOf(order);
    const category = menu.find(row => row.id === categoryId);
    const products = category?.Products || [];

    const postItems = async (productRow, selectedOptions, confirmShortage) => {
        const res = await api.post('/orders/fast-sale/items', {
            items: [{
                productId: productRow.id,
                quantity: 1,
                optionIds: (selectedOptions || []).map(opt => opt.id)
            }],
            confirmShortage
        });
        setOrder(res.data.order?.id ? res.data.order : emptyTicket());
    };

    const stage = async (productRow, selectedOptions = [], confirmShortage = false) => {
        if (!confirmShortage) {
            const rows = shortagesFor(availability, productRow, selectedOptions);
            if (rows.length) {
                setStockWarn({ product: productRow, selectedOptions, rows });
                return;
            }
        }
        if (busy.current) return;
        busy.current = true;
        try {
            await postItems(productRow, selectedOptions, confirmShortage);
        } catch (error) {
            const rows = stockShortages(error);
            if (rows) {
                setStockWarn({
                    product: productRow,
                    selectedOptions,
                    rows,
                    sale: () => stage(productRow, selectedOptions, true)
                });
                return;
            }
            setNotice({ text: error.code === 'OFFLINE_QUEUED' || error.code === 'OFFLINE_QUEUE_FULL' ? error.message : (error.response?.data?.message || 'Ürün eklenemedi.') });
        } finally {
            busy.current = false;
        }
    };

    const acceptStockWarn = () => {
        const warn = stockWarn;
        setStockWarn(null);
        if (!warn) return;
        if (warn.sale) warn.sale();
        else stage(warn.product, warn.selectedOptions, true);
    };

    const openProduct = (row) => {
        if (row.ProductOptionGroups && row.ProductOptionGroups.length > 0) {
            setProduct(row);
            setActiveOptions([]);
            setShowModal(true);
            return;
        }
        stage(row, []);
    };

    const chooseOption = (group, opt) => {
        if (group.type === 'secim') {
            const ids = group.ProductOptions.map(row => row.id);
            setActiveOptions([...activeOptions.filter(row => !ids.includes(row.id)), opt]);
            return;
        }
        const exists = activeOptions.find(row => row.id === opt.id);
        setActiveOptions(exists ? activeOptions.filter(row => row.id !== opt.id) : [...activeOptions, opt]);
    };

    const optionsReady = () => {
        if (!product) return false;
        return product.ProductOptionGroups.filter(group => group.type === 'secim').every(group => (
            group.ProductOptions.some(opt => activeOptions.some(row => row.id === opt.id))
        ));
    };

    const finishPaid = (result) => {
        setOrder(result.order?.id ? result.order : emptyTicket());
        if (result.isFullyPaid) setNotice({ text: 'Tahsilat alındı.', paid: true });
    };

    const payRest = async (method) => {
        if (busy.current || !order.id) return;
        busy.current = true;
        try {
            const res = await api.post('/orders/fast-sale/pay', {
                pay_amount: Math.round(remaining * 100) / 100,
                payment_method: method
            });
            finishPaid(res.data);
        } catch (error) {
            setNotice({ text: error.response?.data?.message || 'Tahsilat alınamadı.' });
        } finally {
            busy.current = false;
        }
    };

    const decrease = async (itemId) => {
        if (busy.current) return;
        busy.current = true;
        try {
            const res = await api.post(`/orders/fast-sale/items/${itemId}/decrease`);
            finishPaid(res.data);
        } catch (error) {
            setNotice({ text: error.response?.data?.message || 'Ürün düşülemedi.' });
        } finally {
            busy.current = false;
        }
    };

    const openPay = () => {
        setDiscountType('amount');
        setDiscountValue('');
        setPayAmount(remaining.toFixed(2));
        setPayError('');
        setPayOpen(true);
    };

    const submitPay = async (method) => {
        if (busy.current || !order.id) return;
        busy.current = true;
        setPayError('');
        try {
            let ticket = order;
            if (discountValue !== '') {
                const discounted = await api.post('/orders/fast-sale/discount', { type: discountType, value: discountValue });
                ticket = discounted.data.order;
            }
            const nextRemaining = totalsOf(ticket).remaining;
            const wanted = Number(String(payAmount).replace(',', '.'));
            if (!Number.isFinite(wanted) || wanted < 0) throw new Error('Geçerli bir tutar girin.');
            const amount = Math.min(wanted, nextRemaining);
            if (amount > 0 || nextRemaining <= 0.009) {
                const res = await api.post('/orders/fast-sale/pay', {
                    pay_amount: Math.round((nextRemaining <= 0.009 ? 0 : amount) * 100) / 100,
                    payment_method: method
                });
                setPayOpen(false);
                finishPaid(res.data);
                return;
            }
            setOrder(ticket?.id ? ticket : emptyTicket());
            setPayOpen(false);
        } catch (error) {
            setPayError(error.response?.data?.message || error.message || 'Tahsilat alınamadı.');
            try { await loadTicket(); } catch (loadError) { /* fiş yenilenemedi */ }
        } finally {
            busy.current = false;
        }
    };

    const closeNotice = () => {
        const done = notice?.paid;
        setNotice(null);
        if (done) onPaid?.();
    };

    return (
        <div className={`fast-sale-desk${page ? ' page' : ''}${stacked ? ' stacked' : ''}`}>
            <div className="fast-menu">
                <div className="fast-cats">
                    {menu.map(cat => (
                        <button key={cat.id} type="button" className={cat.id === categoryId ? 'active' : ''} onClick={() => setCategoryId(cat.id)}>
                            <MenuGlyph name={cat.icon} />
                            {cat.name}
                        </button>
                    ))}
                </div>
                <div className="fast-products">
                    {products.map(row => (
                        <button key={row.id} type="button" className="fast-product" onClick={() => openProduct(row)}>
                            <span className="fast-visual">
                                <ProductMark photo={row.photo} icon={category?.icon} />
                            </span>
                            <span className="fast-name">{row.name}</span>
                            <span className="fast-price">{money(row.price)}</span>
                            {shortageText(availability.products?.[row.id]) && (
                                <span className="fast-short">Stok yok: {shortageText(availability.products[row.id])}</span>
                            )}
                        </button>
                    ))}
                </div>
            </div>

            <aside className="fast-receipt">
                <header>
                    <h2>HIZLI SATIŞ</h2>
                    {onClose && <button type="button" className="fast-leave" onClick={onClose}>Kapat</button>}
                </header>
                <div className="fast-lines">
                    {loading && <p className="fast-empty">Yükleniyor...</p>}
                    {!loading && items.length === 0 && <p className="fast-empty">Sepet boş.</p>}
                    {items.map(item => {
                        const options = parseOptions(item.selected_options);
                        const sum = Number(item.price || 0) * (item.quantity || 1);
                        const paid = item.status === 'Ödendi';
                        return (
                            <div key={item.id} className={`fast-line${paid ? ' paid' : ''}`}>
                                <div>
                                    <strong className={paid ? 'struck' : ''}>{item.quantity}x {item.Product?.name || 'Ürün'}</strong>
                                    {options.length > 0 && <span>{options.map(opt => opt.name).join(', ')}</span>}
                                </div>
                                <div className="fast-line-side">
                                    {paid ? (
                                        <span className="badge-paid">ÖDENDİ</span>
                                    ) : (
                                        <>
                                            <b>{money(sum)}</b>
                                            <button type="button" onClick={() => decrease(item.id)} aria-label="Bir adet düş">-</button>
                                        </>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
                <footer>
                    <div><span>Toplam</span><b>{money(total)}</b></div>
                    {discount > 0 && <div><span>İskonto</span><b>{money(discount)}</b></div>}
                    {paid > 0 && <div><span>Ödenen</span><b>{money(paid)}</b></div>}
                    <div className="fast-due"><span>Kalan</span><b>{money(remaining)}</b></div>
                    {order.id && items.length > 0 && (
                        <div className="fast-actions">
                            <button type="button" className="cash" onClick={() => payRest('Nakit')}>Nakit</button>
                            <button type="button" className="card" onClick={() => payRest('Kredi Kartı')}>Kart</button>
                            <button type="button" className="settle" onClick={openPay}>Tahsilat</button>
                        </div>
                    )}
                </footer>
            </aside>

            {showModal && product && (
                <div className="fast-modal">
                    <div className="fast-modal-card">
                        <h3>{product.name}</h3>
                        <p>Lütfen tercihlerinizi belirleyin</p>
                        <div className="fast-modal-scroll">
                            {product.ProductOptionGroups.map(group => (
                                <section key={group.id}>
                                    <h4>{group.name} · {group.type === 'secim' ? 'Zorunlu' : 'İsteğe bağlı'}</h4>
                                    <div className="fast-options">
                                        {group.ProductOptions.map(opt => {
                                            const selected = activeOptions.some(row => row.id === opt.id);
                                            return (
                                                <button key={opt.id} type="button" className={selected ? 'selected' : ''} onClick={() => chooseOption(group, opt)}>
                                                    <span>{opt.name}{shortageText(availability.options?.[opt.id]) ? ` · Stok yok: ${shortageText(availability.options[opt.id])}` : ''}</span>
                                                    <em>{Number(opt.price_diff) > 0 ? `+${money(opt.price_diff)}` : money(0)}</em>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </section>
                            ))}
                        </div>
                        <div className="fast-modal-actions">
                            <button type="button" className="ghost" onClick={() => setShowModal(false)}>İptal</button>
                            <button
                                type="button"
                                disabled={!optionsReady()}
                                onClick={() => { setShowModal(false); stage(product, activeOptions); }}
                            >
                                {optionsReady() ? 'Siparişe ekle' : 'Seçimleri tamamlayın'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {payOpen && (
                <div className="fast-modal">
                    <div className="fast-modal-card fast-pay-card">
                        <h3>Tahsilat</h3>
                        {payError && <p className="fast-pay-error">{payError}</p>}
                        <div className="fast-discount-type">
                            <button type="button" className={discountType === 'amount' ? 'selected' : ''} onClick={() => setDiscountType('amount')}>Tutar</button>
                            <button type="button" className={discountType === 'percent' ? 'selected' : ''} onClick={() => setDiscountType('percent')}>Yüzde</button>
                        </div>
                        <label>
                            İskonto
                            <input value={discountValue} onChange={(event) => setDiscountValue(event.target.value)} inputMode="decimal" placeholder={discountType === 'percent' ? '0-100' : '0.00'} />
                        </label>
                        <label>
                            Tahsil tutarı
                            <input value={payAmount} onChange={(event) => setPayAmount(event.target.value)} inputMode="decimal" />
                        </label>
                        <div className="fast-modal-actions">
                            <button type="button" className="ghost" onClick={() => setPayOpen(false)}>Vazgeç</button>
                            <button type="button" className="cash" onClick={() => submitPay('Nakit')}>Nakit</button>
                            <button type="button" className="card" onClick={() => submitPay('Kredi Kartı')}>Kart</button>
                        </div>
                    </div>
                </div>
            )}

            {notice && (
                <div className="fast-modal">
                    <div className="fast-modal-card fast-notice">
                        <h3>{notice.paid ? 'Tahsilat alındı' : 'Hızlı satış'}</h3>
                        {!notice.paid && <p>{notice.text}</p>}
                        <button type="button" onClick={closeNotice}>Tamam</button>
                    </div>
                </div>
            )}

            <StockWarn warn={stockWarn} onCancel={() => setStockWarn(null)} onConfirm={acceptStockWarn} />
        </div>
    );
}
