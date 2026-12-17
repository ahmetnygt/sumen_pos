import { useEffect, useRef, useState } from 'react';
import api from '../services/api';
import { MenuGlyph, ProductMark } from './menuIcons';
import StockWarn, { shortagesFor, stockShortages } from './StockWarn';
import { useNumpadKeys } from '../utils/numpadKeys';
import { sendReceipt } from '../utils/receiptPayload';
import './FastSaleDesk.css';
import '../pages/Order.css';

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
    const [showCheckout, setShowCheckout] = useState(false);
    const [checkoutOpen, setCheckoutOpen] = useState(false);
    const checkoutTimer = useRef(null);
    const payGen = useRef(0);
    const [discountType, setDiscountType] = useState('amount');
    const [discountValue, setDiscountValue] = useState('');
    const [payAmount, setPayAmount] = useState('');
    const [selectedQuantities, setSelectedQuantities] = useState({});
    const [activeInput, setActiveInput] = useState('payAmount');
    const [modalError, setModalError] = useState('');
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

    useEffect(() => () => clearTimeout(checkoutTimer.current), []);

    const items = order?.OrderItems || [];
    const { total, discount, paid, remaining } = totalsOf(order);

    const ticketFrom = (source, paymentMethod) => {
        const rows = source?.OrderItems || [];
        const sums = totalsOf(source);
        return {
            subTotal: sums.total.toFixed(2),
            discount: sums.discount.toFixed(2),
            total: sums.remaining.toFixed(2),
            paymentMethod: paymentMethod || '',
            items: rows.map(item => ({
                name: item.Product?.name || 'Ürün',
                quantity: item.quantity || 1,
                lineTotal: (Number(item.price || 0) * (item.quantity || 1)).toFixed(2),
                options: parseOptions(item.selected_options).map(opt => opt.name).filter(Boolean).join(', ') || null
            }))
        };
    };

    const printTicket = async (ticket) => {
        if (!ticket?.items?.length) {
            window.alert('Yazdırılacak kalem yok.');
            return;
        }
        await sendReceipt(ticket);
    };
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
            setNotice({ text: error.response?.data?.message || 'Ürün eklenemedi.' });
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

    const finishPaid = (result, receipt) => {
        setOrder(result.order?.id ? result.order : emptyTicket());
        if (result.isFullyPaid) setNotice({ text: 'Tahsilat alındı.', paid: true, receipt: receipt || null });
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

    const openCheckout = () => {
        setDiscountType('amount');
        setDiscountValue('');
        setSelectedQuantities({});
        setPayAmount(remaining.toFixed(2));
        setModalError('');
        setActiveInput('payAmount');
        clearTimeout(checkoutTimer.current);
        setShowCheckout(true);
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            setCheckoutOpen(true);
            return;
        }
        setCheckoutOpen(false);
        const gen = ++payGen.current;
        requestAnimationFrame(() => requestAnimationFrame(() => {
            if (payGen.current === gen) setCheckoutOpen(true);
        }));
    };

    const closePay = (after) => {
        payGen.current += 1;
        if (!showCheckout) return;
        const finish = () => {
            setCheckoutOpen(false);
            setShowCheckout(false);
            after?.();
        };
        if (!checkoutOpen || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            clearTimeout(checkoutTimer.current);
            finish();
            return;
        }
        setCheckoutOpen(false);
        clearTimeout(checkoutTimer.current);
        checkoutTimer.current = setTimeout(finish, 360);
    };

    const handleQtyChange = (item, delta) => {
        const currentQty = selectedQuantities[item.id] || 0;
        let nextQty = currentQty + delta;
        if (nextQty < 0) nextQty = 0;
        if (nextQty > item.quantity) nextQty = item.quantity;
        const updated = { ...selectedQuantities, [item.id]: nextQty };
        setSelectedQuantities(updated);
        let sum = 0;
        items.forEach(row => { sum += (updated[row.id] || 0) * Number(row.price || 0); });
        setPayAmount(sum > 0 ? Math.min(sum, remaining).toFixed(2) : '');
        setActiveInput('payAmount');
    };

    const handleNumpad = (value) => {
        setModalError('');
        if (activeInput === 'discount') {
            setDiscountValue(prev => prev + value);
            return;
        }
        setPayAmount(prev => {
            const next = `${prev}${value}`;
            if (parseFloat(next) > remaining + 0.01) {
                setModalError('Kalan hesaptan fazla tahsilat yapamazsınız!');
                return prev;
            }
            return next;
        });
        setSelectedQuantities({});
    };

    const clearNumpad = () => {
        setModalError('');
        if (activeInput === 'discount') setDiscountValue('');
        else setPayAmount('');
    };

    const backspaceNumpad = () => {
        setModalError('');
        if (activeInput === 'discount') setDiscountValue(prev => prev.slice(0, -1));
        else setPayAmount(prev => prev.slice(0, -1));
    };

    useNumpadKeys(checkoutOpen, {
        onDigit: handleNumpad,
        onDot: () => handleNumpad('.'),
        onBackspace: backspaceNumpad,
        onClear: clearNumpad
    });

    const applyDiscount = async () => {
        setModalError('');
        const unpaidBase = total - paid;
        const val = parseFloat(discountValue);
        if (!val || val <= 0) { setModalError('Geçerli bir iskonto değeri girin!'); return; }
        let calculated = val;
        if (discountType === 'percent') {
            if (val > 100) { setModalError('İskonto yüzdesi 100’den büyük olamaz!'); return; }
            calculated = unpaidBase * (val / 100);
        }
        if (calculated <= 0 || calculated > unpaidBase + 0.01) {
            setModalError('İskonto tutarı ödenmemiş tutardan büyük olamaz!');
            return;
        }
        try {
            const res = await api.post('/orders/fast-sale/discount', { type: discountType, value: discountValue });
            const ticket = res.data.order?.id ? res.data.order : emptyTicket();
            setOrder(ticket);
            setDiscountValue('');
            setPayAmount(Math.max(0, totalsOf(ticket).remaining).toFixed(2));
        } catch (error) {
            setModalError(error.response?.data?.message || 'İskonto uygulanamadı!');
        }
    };

    const removeDiscount = async () => {
        try {
            const res = await api.post('/orders/fast-sale/discount', { type: 'amount', value: 0 });
            const ticket = res.data.order?.id ? res.data.order : emptyTicket();
            setOrder(ticket);
            setPayAmount(Math.max(0, totalsOf(ticket).remaining).toFixed(2));
        } catch (error) {
            setModalError(error.response?.data?.message || 'İskonto silinemedi!');
        }
    };

    const handlePayment = async (method) => {
        setModalError('');
        const closingZero = remaining <= 0.01;
        const amount = closingZero ? 0 : parseFloat(payAmount || remaining);
        if (!closingZero && (Number.isNaN(amount) || amount <= 0 || amount > remaining + 0.01)) {
            setModalError('Geçerli bir tutar giriniz!');
            return;
        }
        if (busy.current || !order.id) return;
        busy.current = true;
        const paidItems = Object.entries(selectedQuantities)
            .filter(([, qty]) => qty > 0)
            .map(([id, qty]) => ({ id: parseInt(id, 10), qty }));
        const receipt = ticketFrom(order, method);
        try {
            const res = await api.post('/orders/fast-sale/pay', {
                pay_amount: Math.round(amount * 100) / 100,
                payment_method: method,
                paidItems
            });
            if (res.data.isFullyPaid) {
                closePay(() => {
                    setOrder(emptyTicket());
                    setSelectedQuantities({});
                    setNotice({ paid: true, receipt, text: 'Tahsilat alındı.' });
                });
                return;
            }
            setOrder(res.data.order?.id ? res.data.order : emptyTicket());
            setSelectedQuantities({});
            setPayAmount(Number(res.data.remaining || 0).toFixed(2));
        } catch (error) {
            setModalError(error.response?.data?.message || 'Ödeme başarısız!');
        } finally {
            busy.current = false;
        }
    };

    const closeNotice = () => {
        const done = notice?.paid;
        setNotice(null);
        if (done) onPaid?.();
    };

    useEffect(() => {
        const onKey = (event) => {
            if (event.key !== 'Escape') return;
            if (showCheckout) { closePay(); return; }
            if (showModal) { setShowModal(false); return; }
            if (stockWarn) { setStockWarn(null); return; }
            if (notice) closeNotice();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [showCheckout, checkoutOpen, showModal, stockWarn, notice]);

    return (
        <div className={`fast-sale-desk${page ? ' page' : ''}${stacked ? ' stacked' : ''}`}>
            <div className="fast-menu">
                <div className="category-slider">
                    {menu.map(cat => (
                        <button key={cat.id} type="button" className={`cat-btn ${cat.id === categoryId ? 'active' : ''}`} onClick={() => setCategoryId(cat.id)}>
                            <MenuGlyph name={cat.icon} />
                            {cat.name}
                        </button>
                    ))}
                </div>
                <div className="product-grid">
                    {products.map(row => (
                        <button key={row.id} type="button" className="prod-btn" onClick={() => openProduct(row)}>
                            <span className="prod-visual">
                                <ProductMark photo={row.photo} icon={category?.icon} />
                            </span>
                            <span className="prod-name">{row.name}</span>
                            <span className="prod-price">₺{Number(row.price || 0).toFixed(2)}</span>
                            {shortageText(availability.products?.[row.id]) && (
                                <span style={{ color: '#ff6b6b', fontSize: '11px' }}>Stok yok: {shortageText(availability.products[row.id])}</span>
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
                    <div className="fast-actions">
                        <button type="button" className="print-btn" onClick={() => printTicket(ticketFrom(order))}>YAZDIR</button>
                        {order.id && items.some(row => row.status !== 'Ödendi') && (
                            <button type="button" className="checkout-btn" onClick={openCheckout}>ÖDEME AL</button>
                        )}
                    </div>
                </footer>
            </aside>

            {showModal && product && (
                <div className="modal-overlay">
                    <div className="modal-content" style={{ maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
                        <div className="modal-header">
                            <h3>{product.name}</h3>
                            <p>Lütfen tercihlerinizi belirleyin</p>
                        </div>
                        <div className="options-groups-container" style={{ overflowY: 'auto', padding: '10px 0', flex: 1 }}>
                            {(product.ProductOptionGroups || []).map(group => (
                                <div key={group.id} className="option-group-section" style={{ marginBottom: '20px', background: '#111', padding: '15px', borderRadius: '10px', border: '1px solid #333' }}>
                                    <h4 style={{ color: group.type === 'secim' ? '#ff4444' : '#00ffcc', margin: '0 0 15px 0', fontSize: '14px', borderBottom: '1px solid #222', paddingBottom: '8px', display: 'flex', justifyContent: 'space-between' }}>
                                        <span>{group.name.toUpperCase()}</span>
                                        <span style={{ fontSize: '11px', opacity: 0.8 }}>{group.type === 'secim' ? 'ZORUNLU (1 Seçim)' : 'İSTEĞE BAĞLI'}</span>
                                    </h4>
                                    <div className="options-grid">
                                        {(group.ProductOptions || []).map(opt => {
                                            const isSelected = activeOptions.some(row => row.id === opt.id);
                                            return (
                                                <button
                                                    key={opt.id}
                                                    type="button"
                                                    className={`option-btn ${isSelected ? 'selected' : ''}`}
                                                    onClick={() => chooseOption(group, opt)}
                                                    style={{
                                                        borderColor: isSelected ? (group.type === 'secim' ? '#ff4444' : '#00ffcc') : '#333',
                                                        background: isSelected ? (group.type === 'secim' ? 'rgba(255, 68, 68, 0.1)' : 'rgba(0, 255, 204, 0.1)') : '#1a1a1a',
                                                        color: isSelected ? '#fff' : '#aaa',
                                                        transition: '0.2s'
                                                    }}
                                                >
                                                    <span>{opt.name}{shortageText(availability.options?.[opt.id]) ? ` · Stok yok: ${shortageText(availability.options[opt.id])}` : ''}</span>
                                                    <span className="option-price">
                                                        {parseFloat(opt.price_diff) > 0 ? `+₺${opt.price_diff}` : '₺0.00'}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            ))}
                        </div>
                        <div className="modal-actions" style={{ marginTop: '15px', paddingTop: '15px', borderTop: '1px solid #333' }}>
                            <button type="button" className="cancel-btn" onClick={() => setShowModal(false)}>İptal</button>
                            <button
                                type="button"
                                className="confirm-btn"
                                disabled={!optionsReady()}
                                onClick={() => { setShowModal(false); stage(product, activeOptions); }}
                                style={{
                                    opacity: optionsReady() ? 1 : 0.4,
                                    cursor: optionsReady() ? 'pointer' : 'not-allowed',
                                    background: optionsReady() ? 'var(--accent)' : '#555',
                                    color: optionsReady() ? 'var(--accent-ink)' : '#888'
                                }}
                            >
                                {optionsReady() ? 'Siparişe Ekle' : 'Seçimleri Tamamlayın'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showCheckout && (
                <div className={`checkout-modal-overlay${checkoutOpen ? ' open' : ''}`}>
                    <div className="checkout-modal-box">
                        <div className="modal-header">
                            <h2>TAHSİLAT VE İSKONTO - HIZLI SATIŞ</h2>
                            <button type="button" className="close-icon" onClick={() => closePay()}>✖</button>
                        </div>
                        <div className="modal-body">
                            <div className="modal-col modal-products">
                                <h3 className="modal-subtitle">ÜRÜN SEÇEREK ÖDE</h3>
                                <div className="modal-products-list">
                                    {items.length === 0 && <p style={{ color: '#555' }}>Ödenecek ürün kalmadı.</p>}
                                    {items.map(item => {
                                        if (item.status === 'Ödendi') {
                                            return (
                                                <div key={item.id} className="modal-item-row paid-modal-row">
                                                    <span style={{ textDecoration: 'line-through', color: '#555', fontWeight: 'bold', fontSize: '13px' }}>
                                                        {item.quantity}x {item.Product?.name}
                                                    </span>
                                                    <span className="paid-stamp-modal">ÖDENDİ</span>
                                                </div>
                                            );
                                        }
                                        const selQty = selectedQuantities[item.id] || 0;
                                        return (
                                            <div key={item.id} className={`modal-item-row ${selQty > 0 ? 'selected' : ''}`}>
                                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                                    <span style={{ color: selQty > 0 ? '#00ffcc' : 'var(--text-color)', fontWeight: 'bold', fontSize: '13px' }}>
                                                        {item.quantity}x {item.Product?.name}
                                                    </span>
                                                    <span style={{ color: 'var(--text-muted)', fontSize: '11px', marginTop: '4px' }}>Birim: ₺{Number(item.price || 0).toFixed(2)}</span>
                                                </div>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                    <button type="button" className={`qty-action-btn ${selQty === 0 ? 'disabled' : 'minus'}`} onClick={() => handleQtyChange(item, -1)} disabled={selQty === 0}>-</button>
                                                    <span className={`qty-display ${selQty > 0 ? 'active' : ''}`}>{selQty}</span>
                                                    <button type="button" className={`qty-action-btn ${selQty === item.quantity ? 'disabled' : 'plus'}`} onClick={() => handleQtyChange(item, 1)} disabled={selQty === item.quantity}>+</button>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                            <div className="modal-col modal-payment">
                                <div className="discount-area">
                                    <div className="discount-toggle">
                                        <button type="button" className={discountType === 'amount' ? 'active' : ''} onClick={() => setDiscountType('amount')}>₺</button>
                                        <button type="button" className={discountType === 'percent' ? 'active' : ''} onClick={() => setDiscountType('percent')}>%</button>
                                    </div>
                                    <input
                                        type="number"
                                        placeholder="İndirim..."
                                        value={discountValue}
                                        onChange={(event) => { setDiscountValue(event.target.value); setActiveInput('discount'); }}
                                        onFocus={() => setActiveInput('discount')}
                                        className={`discount-input ${activeInput === 'discount' ? 'input-active' : ''}`}
                                    />
                                    <button type="button" className="discount-apply-btn" onClick={applyDiscount}>DÜŞ</button>
                                </div>
                                {modalError && <div className="modal-error">{modalError}</div>}
                                <div className="summary-block">
                                    <div className="modal-summary-row"><span className="label">Adisyon Toplamı:</span><span>₺{total.toFixed(2)}</span></div>
                                    {discount > 0 && (
                                        <div className="modal-summary-row discount-row">
                                            <span className="label">Yapılan İskonto:</span>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                <span style={{ color: '#ffc107', fontWeight: 'bold' }}>- ₺{discount.toFixed(2)}</span>
                                                <button type="button" onClick={removeDiscount} className="remove-discount-icon">✖</button>
                                            </div>
                                        </div>
                                    )}
                                    <div className="modal-summary-row"><span className="label">Ödenen:</span><span style={{ color: '#00ffcc' }}>- ₺{paid.toFixed(2)}</span></div>
                                    <div className="modal-summary-row final-total"><span>KALAN:</span><span style={{ color: '#ff4444' }}>₺{remaining.toFixed(2)}</span></div>
                                </div>
                                <div style={{ marginTop: 'auto' }}>
                                    <label className="pay-label">ALINACAK TUTAR (₺)</label>
                                    <input
                                        type="text"
                                        className={`pay-input ${activeInput === 'payAmount' ? 'input-active' : ''}`}
                                        value={payAmount}
                                        onChange={(event) => {
                                            setModalError('');
                                            setActiveInput('payAmount');
                                            const val = event.target.value;
                                            if (val === '' || /^\d*\.?\d{0,2}$/.test(val)) {
                                                if (parseFloat(val) > remaining + 0.01) {
                                                    setModalError('Kalan hesaptan fazla tahsilat yapamazsınız!');
                                                    return;
                                                }
                                                setPayAmount(val);
                                                setSelectedQuantities({});
                                            }
                                        }}
                                        onFocus={() => setActiveInput('payAmount')}
                                    />
                                    <button type="button" className="print-btn" style={{ width: '100%', marginBottom: 10 }} onClick={() => printTicket(ticketFrom(order))}>FİŞ YAZDIR</button>
                                    <div className="payment-methods">
                                        <button type="button" className="card-btn" onClick={() => handlePayment('Kredi Kartı')}>💳 KART</button>
                                        <button type="button" className="cash-btn" onClick={() => handlePayment('Nakit')}>💵 NAKİT</button>
                                    </div>
                                </div>
                            </div>
                            <div className="modal-col modal-numpad">
                                <div className="numpad-wrapper">
                                    {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(num => (
                                        <button type="button" key={num} className="numpad-btn" onClick={() => handleNumpad(String(num))}>{num}</button>
                                    ))}
                                    <button type="button" className="numpad-btn action-btn" onClick={clearNumpad}>C</button>
                                    <button type="button" className="numpad-btn" onClick={() => handleNumpad('0')}>0</button>
                                    <button type="button" className="numpad-btn" onClick={() => handleNumpad('.')}>.</button>
                                    <button type="button" className="numpad-btn backspace-btn" onClick={backspaceNumpad}>⌫ SİL</button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {notice && (
                <div className="fast-modal">
                    <div className="fast-modal-card fast-notice">
                        <h3>{notice.paid ? 'Tahsilat alındı' : 'Hızlı satış'}</h3>
                        {!notice.paid && <p>{notice.text}</p>}
                        {notice.receipt && (
                            <button type="button" onClick={() => printTicket(notice.receipt)}>Fiş yazdır</button>
                        )}
                        <button type="button" onClick={closeNotice}>Tamam</button>
                    </div>
                </div>
            )}

            <StockWarn warn={stockWarn} onCancel={() => setStockWarn(null)} onConfirm={acceptStockWarn} />
        </div>
    );
}
