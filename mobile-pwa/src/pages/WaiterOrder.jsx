import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../services/api';
import { MenuGlyph, ProductMark } from '../components/menuIcons';
import StockWarn, { shortagesFor, stockShortages } from '../components/StockWarn';
import { useNumpadKeys } from '../utils/numpadKeys';
import './Order.css';

function shortageText(rows) {
    return (rows || []).map(row => row.name).filter(Boolean).join(', ');
}

function parseOptionList(value) {
    let current = value;
    for (let i = 0; i < 2 && typeof current === 'string'; i += 1) {
        try { current = JSON.parse(current); } catch (error) { return []; }
    }
    return Array.isArray(current) ? current : [];
}

function PendingSwipe({ children, onOpen, onShift }) {
    const start = useRef(null);
    const dx = useRef(0);
    const dy = useRef(0);
    const scrollLock = useRef(null);
    const [offset, setOffset] = useState(0);
    const [dragging, setDragging] = useState(false);
    const pinScroll = () => {
        if (scrollLock.current) scrollLock.current.el.scrollTop = scrollLock.current.top;
    };
    const down = (event) => {
        if (event.button !== 0 || event.target.closest('button')) return;
        const scroller = event.currentTarget.closest('.receipt-scroll');
        scrollLock.current = scroller ? { el: scroller, top: scroller.scrollTop } : null;
        start.current = { x: event.clientX, y: event.clientY };
        dx.current = 0;
        dy.current = 0;
        setDragging(true);
        event.currentTarget.setPointerCapture?.(event.pointerId);
    };
    const move = (event) => {
        if (!start.current) return;
        const rawX = event.clientX - start.current.x;
        const rawY = event.clientY - start.current.y;
        if (scrollLock.current && Math.abs(rawY) > Math.abs(rawX) && Math.abs(rawX) < 14) {
            scrollLock.current.el.scrollTop = scrollLock.current.top - rawY;
            dx.current = 0;
            dy.current = rawY;
            setOffset(0);
            return;
        }
        pinScroll();
        dx.current = Math.max(-88, Math.min(88, rawX));
        dy.current = rawY;
        setOffset(dx.current);
    };
    const up = () => {
        pinScroll();
        scrollLock.current = null;
        if (!start.current) return;
        const delta = dx.current;
        const vertical = Math.abs(dy.current);
        start.current = null;
        setDragging(false);
        setOffset(0);
        if (vertical > 16 && Math.abs(delta) < 48) return;
        if (delta <= -48) onShift(-1);
        else if (delta >= 48) onShift(1);
        else if (Math.abs(delta) < 8) onOpen();
    };
    const side = offset < 0 ? 'left' : 'right';
    const armed = Math.abs(offset) >= 48;
    return (
        <li
            className={`pending-swipe ${side}${armed ? ' armed' : ''}${dragging ? ' dragging' : ''}`}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
        >
            <span className="pending-swipe-hint" style={{ opacity: Math.min(1, Math.abs(offset) / 36) }} aria-hidden="true">
                {offset < 0 ? '−1' : '+1'}
            </span>
            <div className="order-list-item pending-item-row" style={{ transform: `translateX(${offset}px)` }}>
                {children}
            </div>
        </li>
    );
}

const WaiterOrder = () => {
    const { tableId } = useParams();
    const navigate = useNavigate();
    const orderListRef = useRef(null);

    const [menu, setMenu] = useState([]);
    const [availability, setAvailability] = useState({ products: {}, options: {} });
    const busy = useRef(false);
    const [activeCategoryId, setActiveCategoryId] = useState(null);
    const [order, setOrder] = useState(null);
    const [loading, setLoading] = useState(true);

    // MODAL İÇİN YENİ STATELER
    const [showModal, setShowModal] = useState(false);
    const [selectedProductForModal, setSelectedProductForModal] = useState(null);
    const [activeOptions, setActiveOptions] = useState([]);

    const [pendingItems, setPendingItems] = useState([]);
    const [editingPending, setEditingPending] = useState(null);
    const [noteDraft, setNoteDraft] = useState('');
    const [stockWarn, setStockWarn] = useState(null);
    const [showCheckout, setShowCheckout] = useState(false);
    const [checkoutOpen, setCheckoutOpen] = useState(false);
    const checkoutTimer = useRef(null);
    const payGen = useRef(0);
    const [payAmount, setPayAmount] = useState('');
    const [selectedQuantities, setSelectedQuantities] = useState({});
    const [modalError, setModalError] = useState('');

    const [discountType, setDiscountType] = useState('amount');
    const [discountValue, setDiscountValue] = useState('');
    const [activeInput, setActiveInput] = useState('payAmount');

    useEffect(() => {
        if (showCheckout) {
            setActiveInput('payAmount');
            setModalError('');
        }
    }, [showCheckout]);

    // Ürün Seçerek (Parçalı) Ödeme Hesaplayıcısı
    const handleQtyChange = (item, delta) => {
        const currentQty = selectedQuantities[item.id] || 0;
        let newQty = currentQty + delta;
        if (newQty < 0) newQty = 0;
        if (newQty > item.quantity) newQty = item.quantity;

        const updated = { ...selectedQuantities, [item.id]: newQty };
        setSelectedQuantities(updated);

        let total = 0;
        order.OrderItems.forEach(i => { total += (updated[i.id] || 0) * parseFloat(i.price); });
        setPayAmount(total > 0 ? Math.min(total, remaining).toFixed(2) : '');
    };

    // Akıllı Mobil Numpad
    const handleNumpad = (val) => {
        setModalError('');
        if (activeInput === 'discount') {
            setDiscountValue(prev => prev + val);
        } else {
            setPayAmount(prev => {
                const newVal = prev + val;
                if (parseFloat(newVal) > remaining + 0.01) {
                    setModalError('Kalan hesaptan fazla tahsilat yapılamaz!'); return prev;
                }
                return newVal;
            });
            setSelectedQuantities({}); // Elle tutar girilirse parça ürün seçimini sıfırla
        }
    };

    const handleNumpadBackspace = () => {
        setModalError('');
        if (activeInput === 'discount') setDiscountValue(prev => prev.slice(0, -1));
        else setPayAmount(prev => prev.slice(0, -1));
    };

    const handleNumpadClear = () => {
        setModalError('');
        if (activeInput === 'discount') setDiscountValue('');
        else setPayAmount('');
    };

    // Ödeme API İsteği
    const handlePayment = async (method) => {
        setModalError('');
        const closingZero = remaining <= 0.01;
        const amount = closingZero ? 0 : parseFloat(payAmount || remaining);
        if (!closingZero && (Number.isNaN(amount) || amount <= 0 || amount > remaining + 0.01)) {
            setModalError('Geçerli bir tutar giriniz!'); return;
        }
        if (busy.current) return;
        busy.current = true;

        const paidItemsArray = Object.entries(selectedQuantities)
            .filter(([id, qty]) => qty > 0)
            .map(([id, qty]) => ({ id: parseInt(id), qty }));

        try {
            const res = await api.post(tableId === 'fast' ? '/orders/fast-sale/pay' : `/orders/table/${tableId}/pay`, {
                pay_amount: amount, payment_method: method, paidItems: paidItemsArray
            });

            if (res.data.isFullyPaid) {
                closePay(() => navigate('/waiter-dashboard'));
            } else if (tableId === 'fast') {
                setSelectedQuantities({});
                setOrder(res.data.order?.id ? res.data.order : { OrderItems: [], total_amount: 0, paid_amount: 0, discount_amount: 0 });
                setPayAmount(Number(res.data.remaining || 0).toFixed(2));
            } else {
                setPayAmount(''); setSelectedQuantities({}); fetchData();
            }
        } catch (error) { setModalError(error.response?.data?.message || 'Ödeme başarısız!'); }
        finally { busy.current = false; }
    };

    // --- YENİ: İNDİRİM MOTORU ---
    const handleApplyDiscount = async () => {
        setModalError('');
        const unpaidBase = totalAmount - paidAmount;
        const val = parseFloat(discountValue);
        if (!val || val <= 0) { setModalError('Geçerli bir iskonto değeri girin!'); return; }

        let calculatedDiscount = val;
        if (discountType === 'percent') {
            if (val > 100) { setModalError('İskonto yüzdesi 100’den büyük olamaz!'); return; }
            calculatedDiscount = unpaidBase * (val / 100);
        }

        if (calculatedDiscount <= 0 || calculatedDiscount > unpaidBase + 0.01) {
            setModalError('İskonto tutarı ödenmemiş tutardan büyük olamaz!'); return;
        }

        try {
            const res = await api.post(tableId === 'fast' ? '/orders/fast-sale/discount' : `/orders/table/${tableId}/discount`, { type: discountType, value: discountValue });
            setDiscountValue('');
            const nextRemaining = unpaidBase - calculatedDiscount;
            if (tableId === 'fast' && res.data.order) setOrder(res.data.order);
            else fetchData();
            setPayAmount(nextRemaining > 0.01 ? nextRemaining.toFixed(2) : '0.00');
        } catch (error) { setModalError(error.response?.data?.message || 'İskonto uygulanamadı!'); }
    };

    const handleRemoveDiscount = async () => {
        try {
            const res = await api.post(tableId === 'fast' ? '/orders/fast-sale/discount' : `/orders/table/${tableId}/discount`, { type: 'amount', value: 0 });
            if (tableId === 'fast' && res.data.order) setOrder(res.data.order);
            else fetchData();
            setPayAmount(Math.max(0, totalAmount - paidAmount).toFixed(2));
        } catch (error) { alert(error.response?.data?.message || 'İskonto silinemedi!'); }
    };

    useEffect(() => {
        fetchData();
    }, [tableId]);

    useEffect(() => {
        if (orderListRef.current) {
            orderListRef.current.scrollTo({ top: orderListRef.current.scrollHeight, behavior: 'smooth' });
        }
    }, [order, pendingItems]);

    const emptyFast = { OrderItems: [], total_amount: 0, paid_amount: 0, discount_amount: 0, table_name: 'Hızlı satış' };

    const addFastItem = async (product, selectedOptions = [], allowShort = false) => {
        if (busy.current) return;
        busy.current = true;
        try {
            const res = await api.post('/orders/fast-sale/items', {
                items: [{
                    productId: product.id,
                    quantity: 1,
                    optionIds: (selectedOptions || []).map(opt => opt.id)
                }],
                confirmShortage: allowShort === true
            });
            setOrder(res.data.order?.id ? res.data.order : emptyFast);
        } catch (error) {
            const shortages = stockShortages(error);
            if (shortages) {
                setStockWarn({ rows: shortages, sale: () => addFastItem(product, selectedOptions, true) });
                return;
            }
            if (error.code === 'OFFLINE_QUEUED' || error.code === 'OFFLINE_QUEUE_FULL') {
                alert(error.message);
                return;
            }
            alert(error.response?.data?.message || 'Ürün eklenemedi.');
        } finally {
            busy.current = false;
        }
    };

    const decreaseFast = async (itemId) => {
        if (busy.current) return;
        busy.current = true;
        try {
            const res = await api.post(`/orders/fast-sale/items/${itemId}/decrease`);
            setOrder(res.data.order?.id ? res.data.order : emptyFast);
        } catch (error) {
            alert(error.response?.data?.message || 'Ürün düşülemedi.');
        } finally {
            busy.current = false;
        }
    };

    const fetchData = async () => {
        try {
            const [menuRes, availRes] = await Promise.all([
                api.get('/menu'),
                api.get('/menu/availability').catch(() => ({ data: { products: {}, options: {} } }))
            ]);
            setMenu(menuRes.data || []);
            setAvailability(availRes.data || { products: {}, options: {} });
            if (menuRes.data && menuRes.data.length > 0 && !activeCategoryId) {
                setActiveCategoryId(menuRes.data[0].id);
            }

            if (tableId === 'fast') {
                const ticket = await api.get('/orders/fast-sale');
                setOrder(ticket.data?.id ? ticket.data : emptyFast);
            } else {
                const orderRes = await api.get(`/orders/table/${tableId}`);
                setOrder(orderRes.data || null);
            }
        } catch (error) {
            console.error('Veriler çekilirken hata:', error);
        } finally {
            setLoading(false);
        }
    };

    const handleStageItem = (product, selectedOptions = [], allowShort = false) => {
        // 1. Ekstra fiyatları hesapla
        const extraPrice = selectedOptions.reduce((sum, opt) => sum + parseFloat(opt.price_diff || 0), 0);
        const basePrice = parseFloat(product.price || 0);
        const finalUnitPrice = basePrice + extraPrice;

        // 2. Benzersiz ID oluştur (12-Duble,Buzlu)
        const optionsKey = selectedOptions.map(o => o.name).sort().join(',');
        const uniqueId = `${product.id}-${optionsKey}-`;

        setPendingItems(prev => {
            const existing = prev.find(item => item.uniqueId === uniqueId);
            if (existing) {
                return prev.map(item =>
                    item.uniqueId === uniqueId
                        ? { ...item, quantity: item.quantity + 1, lineTotal: item.lineTotal + finalUnitPrice, allowShort: item.allowShort || allowShort }
                        : item
                );
            }
            return [...prev, {
                ...product,
                uniqueId, // Benzersiz ayırıcı
                quantity: 1,
                lineTotal: finalUnitPrice,
                basePrice: basePrice, // Asıl ürünü yollarken lazım
                selectedOptions, // BÜYÜ BURADA: Backend'e yollayacağımız ekstralar
                note: '',
                allowShort
            }];
        });
    };

    const stageOrWarn = (product, selectedOptions = []) => {
        const rows = shortagesFor(availability, product, selectedOptions);
        if (rows.length) {
            setStockWarn({ product, selectedOptions, rows });
            return;
        }
        if (tableId === 'fast') addFastItem(product, selectedOptions, false);
        else handleStageItem(product, selectedOptions, false);
    };

    const acceptStockWarn = () => {
        const warn = stockWarn;
        setStockWarn(null);
        if (!warn) return;
        if (warn.sale) warn.sale();
        else if (tableId === 'fast') addFastItem(warn.product, warn.selectedOptions, true);
        else handleStageItem(warn.product, warn.selectedOptions, true);
    };

    // Menüden bir ürüne tıklandığında çalışır
    const handleProductClick = (product) => {
        // BÜYÜ BURADA: Artık ProductOptionGroups dizisine bakıyoruz
        setEditingPending(null);
        setNoteDraft('');
        if (product.ProductOptionGroups && product.ProductOptionGroups.length > 0) {
            setSelectedProductForModal(product);
            setActiveOptions([]); // Önceki seçimleri temizle
            setShowModal(true);
        } else {
            // Hiçbir grubu yoksa mermi gibi direkt sepete at!
            stageOrWarn(product, []);
        }
    };

    // YENİ: Akıllı Seçenek İşaretleme Motoru (Zorunlu vs Ekstra)
    const handleOptionSelect = (group, opt) => {
        if (group.type === 'secim') {
            // Zorunlu (Radio) mantığı: Aynı gruptan başka seçili varsa onu sil, yenisini ekle
            const groupOptionIds = group.ProductOptions.map(o => o.id);
            const filtered = activeOptions.filter(o => !groupOptionIds.includes(o.id));
            setActiveOptions([...filtered, opt]);
        } else {
            // Ekstra (Checkbox) mantığı: Varsa çıkar, yoksa ekle
            const exists = activeOptions.find(o => o.id === opt.id);
            if (exists) {
                setActiveOptions(activeOptions.filter(o => o.id !== opt.id));
            } else {
                setActiveOptions([...activeOptions, opt]);
            }
        }
    };

    // YENİ: Siparişe Ekleme Kilidi (Tüm zorunlu seçimler yapıldı mı?)
    const isSelectionValid = () => {
        if (!selectedProductForModal) return false;
        // Sadece "secim" (Zorunlu) olan grupları bul
        const mandatoryGroups = (selectedProductForModal.ProductOptionGroups || []).filter(g => g.type === 'secim');

        // Her zorunlu gruptan en az 1 tane seçilmiş mi kontrol et
        for (const group of mandatoryGroups) {
            const hasSelection = group.ProductOptions.some(opt => activeOptions.some(a => a.id === opt.id));
            if (!hasSelection) return false; // Zorunlu bir gruptan seçim yapılmamış! (Butonu kilitle)
        }
        return true; // Her şey tamamsa kilidi aç
    };

    // Pop-up'ta "Sepete Ekle" butonuna basınca
    const applyPendingEdit = (product, options) => {
        const extraPrice = options.reduce((sum, opt) => sum + parseFloat(opt.price_diff || 0), 0);
        const unit = parseFloat(product.price || 0) + extraPrice;
        const note = noteDraft.trim().slice(0, 200);
        const optionsKey = options.map(opt => opt.name).sort().join(',');
        const uniqueId = `${product.id}-${optionsKey}-${note}`;
        setPendingItems(prev => {
            const current = prev.find(item => item.uniqueId === editingPending);
            if (!current) return prev;
            const twin = prev.find(item => item.uniqueId === uniqueId && item.uniqueId !== editingPending);
            const quantity = current.quantity + (twin?.quantity || 0);
            const rest = prev.filter(item => item.uniqueId !== editingPending && item.uniqueId !== uniqueId);
            return [...rest, {
                ...current,
                uniqueId,
                selectedOptions: options,
                note,
                quantity,
                lineTotal: unit * quantity,
                basePrice: parseFloat(product.price || 0)
            }];
        });
    };

    const openPending = (item) => {
        setEditingPending(item.uniqueId);
        setNoteDraft(item.note || '');
        setSelectedProductForModal({ ...item, ProductOptionGroups: item.ProductOptionGroups || [] });
        setActiveOptions(item.selectedOptions || []);
        setShowModal(true);
    };

    const shiftPending = (uniqueId, delta) => {
        if (delta > 0) {
            setPendingItems(prev => prev.map(item => (
                item.uniqueId === uniqueId
                    ? { ...item, quantity: item.quantity + 1, lineTotal: item.lineTotal + (item.lineTotal / item.quantity) }
                    : item
            )));
            return;
        }
        handleRemovePending(uniqueId);
    };

    const closeOptions = () => {
        setShowModal(false);
        setSelectedProductForModal(null);
        setEditingPending(null);
    };

    const confirmOptionsAndAdd = () => {
        const product = selectedProductForModal;
        const options = activeOptions;
        if (editingPending) {
            applyPendingEdit(product, options);
            setShowModal(false);
            setSelectedProductForModal(null);
            setEditingPending(null);
            return;
        }
        setShowModal(false);
        setSelectedProductForModal(null);
        stageOrWarn(product, options);
    };

    const handleRemovePending = (uniqueId) => {
        setPendingItems(prev => {
            const existing = prev.find(item => item.uniqueId === uniqueId);
            if (!existing) return prev;
            if (existing.quantity > 1) {
                return prev.map(item =>
                    item.uniqueId === uniqueId
                        ? { ...item, quantity: item.quantity - 1, lineTotal: item.lineTotal - (item.lineTotal / item.quantity) }
                        : item
                );
            }
            return prev.filter(item => item.uniqueId !== uniqueId);
        });
    };

    const handleSendPendingOrders = async (forceShort = false) => {
        if (pendingItems.length === 0 || busy.current) return;
        busy.current = true;
        try {
            const items = pendingItems.map(item => ({
                productId: item.id,
                quantity: item.quantity,
                optionIds: (item.selectedOptions || []).map(opt => opt.id),
                note: item.note || ''
            }));
            await api.post(`/orders/table/${tableId}/items`, {
                items,
                confirmShortage: forceShort === true || pendingItems.some(item => item.allowShort)
            });
            setPendingItems([]);
            fetchData();
        } catch (error) {
            const shortages = stockShortages(error);
            if (shortages) {
                setStockWarn({ rows: shortages, sale: () => handleSendPendingOrders(true) });
                return;
            }
            if (error.code === 'OFFLINE_QUEUED') {
                setPendingItems([]);
                alert(error.message);
                return;
            }
            if (error.code === 'OFFLINE_QUEUE_FULL') {
                alert(error.message);
                return;
            }
            alert('Siparişler gönderilemedi! Hata: ' + (error.response?.data?.message || error.message));
        } finally { busy.current = false; }
    };

    const handleCancelItem = async (itemIds) => {
        const ids = (Array.isArray(itemIds) ? itemIds : [itemIds]).filter(Boolean);
        if (!ids.length || !window.confirm('Bu siparişi adisyondan silmek istediğine emin misin?')) return;
        try {
            await api.post('/orders/items/cancel', { itemIds: ids });
            fetchData();
        } catch (error) {
            alert('İptal başarısız! Hata: ' + (error.response?.data?.message || error.message));
        }
    };

    const getActiveProducts = () => {
        const category = menu.find(c => c.id === activeCategoryId);
        return category ? (category.Products || category.products || []) : [];
    };

    const pendingTotal = pendingItems.reduce((acc, item) => acc + (item.lineTotal || 0), 0);
    const totalAmount = parseFloat(order?.total_amount || 0);
    const paidAmount = parseFloat(order?.paid_amount || 0);
    const discountAmount = parseFloat(order?.discount_amount || 0);
    const unpaidBase = totalAmount - paidAmount;
    const remaining = Math.max(0, unpaidBase - discountAmount);

    const orderItemsSafe = order?.OrderItems || [];
    const groupedOrderItems = order?.OrderItems?.reduce((acc, item) => {
        // 1. AŞAMA (GÜVENLİK DUVARI): Veritabanından gelen veriyi zorla Array'e (Diziye) çevir!
        const parsedOptions = parseOptionList(item.selected_options);
        item.selected_options = parsedOptions;

        const optsKey = parsedOptions.map(opt => opt.id).filter(id => id != null).sort((a, b) => a - b).join(',');
        const key = `${item.product_id}-${item.status}-${optsKey}-${String(item.note || '').trim()}`;

        if (!acc[key]) acc[key] = { ...item, totalQty: 0, sumPrice: 0, itemIds: [] };
        acc[key].itemIds.push(item.id);
        acc[key].totalQty += item.quantity || 1;
        acc[key].sumPrice += parseFloat(item.price || 0) * (item.quantity || 1);

        return acc;
    }, {}) || {};

    const openPay = (amount) => {
        clearTimeout(checkoutTimer.current);
        setPayAmount(amount);
        setActiveInput('payAmount');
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

    useEffect(() => () => clearTimeout(checkoutTimer.current), []);

    useEffect(() => {
        if (tableId === 'fast') return undefined;
        const onKey = (event) => {
            if (event.key !== 'Escape') return;
            if (showCheckout) { closePay(); return; }
            if (showModal) { closeOptions(); return; }
            if (stockWarn) { setStockWarn(null); return; }
            navigate('/waiter-dashboard');
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [tableId, showCheckout, checkoutOpen, showModal, stockWarn, navigate]);

    useNumpadKeys(checkoutOpen, {
        onDigit: handleNumpad,
        onDot: () => handleNumpad('.'),
        onBackspace: handleNumpadBackspace,
        onClear: handleNumpadClear
    });

    if (loading) return <div className="loading-screen">Yükleniyor...</div>;

    return (
        <div className="order-layout">
            {/* SOL PANEL (ADİSYON) - Kasa Ekranından Farklı! */}
            <div className="receipt-panel">
                <div className="receipt-header">
                    <h2>
                        {tableId === 'fast' ? 'HIZLI SATIŞ' : (order?.table_name || 'Masa')}
                    </h2>
                    <div className="receipt-actions">
                        {order?.id && tableId !== 'fast' && (
                            <>
                                <button type="button" className="receipt-side" onClick={() => navigate('/waiter-dashboard', { state: { moveFrom: { id: Number(tableId), name: order.table_name || 'Masa' } } })}>Masa taşı</button>
                                <button type="button" className="receipt-side" onClick={() => navigate('/waiter-dashboard', { state: { mergeFrom: { id: Number(tableId), name: order.table_name || 'Masa' } } })}>Masa birleştir</button>
                            </>
                        )}
                        <button className="close-panel-btn" onClick={() => navigate('/waiter-dashboard')}>GERİ DÖN</button>
                    </div>
                </div>

                <div className="receipt-body">
                    <div ref={orderListRef} className="receipt-scroll">
                        <h3 className="section-title">İŞLENEN SİPARİŞLER</h3>
                        {Object.keys(groupedOrderItems).length === 0 ? (
                            <p style={{ color: '#444', fontSize: '12px', fontStyle: 'italic' }}>Kayıtlı sipariş yok.</p>
                        ) : (
                            <ul className="order-list">
                                {Object.values(groupedOrderItems).map(gItem => {
                                    const paid = gItem.status === 'Ödendi';
                                    return (
                                    <li key={`${gItem.product_id}-${gItem.status}-${gItem.uniqueId || gItem.id}`} className={`order-list-item${paid ? ' paid-item' : ''}`}>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                            <span className={paid ? 'paid-name' : ''} style={paid ? undefined : { color: 'var(--text-color)', fontWeight: 'bold', fontSize: '13px' }}>
                                                {gItem.totalQty}x {gItem.Product?.name}
                                            </span>
                                            {Array.isArray(gItem.selected_options) && gItem.selected_options.length > 0 && (
                                                <div style={{ fontSize: '11px', color: 'var(--accent)', paddingLeft: '10px' }}>
                                                    ↳ + {gItem.selected_options.map(o => o.name).join(', ')}
                                                </div>
                                            )}
                                            {gItem.note ? <div style={{ fontSize: '11px', color: '#aaa', paddingLeft: '10px' }}>{gItem.note}</div> : null}
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                            {paid ? (
                                                <span className="badge-paid">ÖDENDİ</span>
                                            ) : (
                                                <>
                                                    <strong style={{ color: 'var(--text-muted)' }}>₺{gItem.sumPrice.toFixed(2)}</strong>
                                                    {tableId === 'fast'
                                                        ? <button className="minus-btn" onClick={() => decreaseFast((gItem.itemIds || [gItem.id])[0])}>-</button>
                                                        : <button className="cancel-btn-small" onClick={() => handleCancelItem(gItem.itemIds || [gItem.id])}>✕</button>}
                                                </>
                                            )}
                                        </div>
                                    </li>
                                    );
                                })}
                            </ul>
                        )}

                        {pendingItems.length > 0 && (
                            <>
                                <h3 className="section-title new-items-title">YENİ EKLENENLER</h3>
                                <ul className="order-list">
                                    {pendingItems.map(item => (
                                        <PendingSwipe key={item.uniqueId} onOpen={() => openPending(item)} onShift={(delta) => shiftPending(item.uniqueId, delta)}>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                                <span style={{ color: '#fff', fontSize: '13px', fontWeight: 'bold' }}>{item.quantity}x {item.name}</span>
                                                {item.selectedOptions && item.selectedOptions.length > 0 && (
                                                    <div style={{ fontSize: '11px', color: 'var(--accent)', paddingLeft: '10px' }}>
                                                        ↳ + {item.selectedOptions.map(o => o.name).join(', ')}
                                                    </div>
                                                )}
                                                {item.note ? <div style={{ fontSize: '11px', color: '#aaa', paddingLeft: '10px' }}>{item.note}</div> : null}
                                            </div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
                                                <strong style={{ color: 'var(--primary-color)' }}>₺{item.lineTotal.toFixed(2)}</strong>
                                                <button className="minus-btn" onClick={() => handleRemovePending(item.uniqueId)}>-</button>
                                            </div>
                                        </PendingSwipe>
                                    ))}
                                </ul>
                            </>
                        )}
                    </div>

                    <div className="receipt-footer">
                        <div className="summary-row total-row">
                            <span>{tableId === 'fast' ? 'KALAN:' : 'MASA HESABI:'}</span>
                            <span style={{ color: '#fff' }}>₺{(tableId === 'fast' ? Math.max(0, remaining) : remaining + pendingTotal).toFixed(2)}</span>
                        </div>

                        {tableId === 'fast' ? (
                            order?.id && (order.OrderItems || []).some(item => item.status !== 'Ödendi') && (
                                <button className="mobile-checkout-btn" onClick={() => openPay(Math.max(0, remaining).toFixed(2))}>💳 ÖDEME AL & İSKONTO</button>
                            )
                        ) : pendingItems.length > 0 ? (
                            <button className="send-order-btn pulse-anim" onClick={() => handleSendPendingOrders()}>🚀 MUTFAĞA GÖNDER</button>
                        ) : (
                            order && remaining > 0 && orderItemsSafe.length > 0 && (
                                <button className="mobile-checkout-btn" onClick={() => openPay(remaining.toFixed(2))}>💳 ÖDEME AL & İSKONTO</button>
                            )
                        )}
                    </div>
                </div>
            </div>

            {/* SAĞ PANEL (MENÜ) */}
            <div className="menu-panel">
                <div className="category-slider">
                    {menu.map(cat => (
                        <button key={cat.id} className={`cat-btn ${activeCategoryId === cat.id ? 'active' : ''}`} onClick={() => setActiveCategoryId(cat.id)}>
                            <MenuGlyph name={cat.icon} />
                            {cat.name}
                        </button>
                    ))}
                </div>
                <div className="product-grid">
                    {getActiveProducts().map(prod => (
                        <button key={prod.id} className="prod-btn" onClick={() => handleProductClick(prod)}>
                            <span className="prod-visual">
                                <ProductMark photo={prod.photo} icon={menu.find(cat => cat.id === activeCategoryId)?.icon} />
                            </span>
                            <span className="prod-name">{prod.name}</span>
                            <span className="prod-price">₺{parseFloat(prod.price).toFixed(2)}</span>
                            {shortageText(availability.products?.[prod.id]) && (
                                <span style={{ color: '#ff6b6b', fontSize: '11px' }}>Stok yok: {shortageText(availability.products[prod.id])}</span>
                            )}
                        </button>
                    ))}
                </div>
            </div>

            {/* YENİ NESİL GRUPLU SEÇENEKLER POP-UP EKRANI */}
            {showModal && selectedProductForModal && (
                <div className="modal-overlay">
                    <div className="modal-content" style={{ maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>

                        <div className="modal-header">
                            <h3>{selectedProductForModal.name}</h3>
                            <p>{editingPending ? 'Açıklama ve seçimler' : 'Lütfen tercihlerinizi belirleyin'}</p>
                        </div>

                        <div className="options-groups-container" style={{ overflowY: 'auto', padding: '10px 0', flex: 1 }}>
                            {editingPending && (
                                <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', color: '#888', fontSize: '12px', marginBottom: '14px' }}>
                                    AÇIKLAMA
                                    <textarea value={noteDraft} maxLength={200} onChange={(event) => setNoteDraft(event.target.value)} style={{ background: '#111', color: '#fff', border: '1px solid #333', borderRadius: '8px', padding: '10px', font: 'inherit', minHeight: '64px' }} />
                                </label>
                            )}
                            {(selectedProductForModal.ProductOptionGroups || []).map(group => (
                                <div key={group.id} className="option-group-section" style={{ marginBottom: '20px', background: '#111', padding: '15px', borderRadius: '10px', border: '1px solid #333' }}>

                                    {/* Grup Başlığı (Zorunlu ise Kırmızı, Ekstra ise Mavi) */}
                                    <h4 style={{ color: group.type === 'secim' ? '#ff4444' : '#00ffcc', margin: '0 0 15px 0', fontSize: '14px', borderBottom: '1px solid #222', paddingBottom: '8px', display: 'flex', justifyContent: 'space-between' }}>
                                        <span>{group.name.toUpperCase()}</span>
                                        <span style={{ fontSize: '11px', opacity: 0.8 }}>{group.type === 'secim' ? 'ZORUNLU (1 Seçim)' : 'İSTEĞE BAĞLI'}</span>
                                    </h4>

                                    <div className="options-grid">
                                        {group.ProductOptions.map(opt => {
                                            const isSelected = activeOptions.some(o => o.id === opt.id);
                                            return (
                                                <button
                                                    key={opt.id}
                                                    className={`option-btn ${isSelected ? 'selected' : ''}`}
                                                    onClick={() => handleOptionSelect(group, opt)}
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
                            <button className="cancel-btn" onClick={closeOptions}>İptal</button>

                            {/* BÜYÜ BURADA: Seçimler geçerli değilse buton silik (disabled) olur! */}
                            <button
                                className="confirm-btn"
                                onClick={confirmOptionsAndAdd}
                                disabled={!isSelectionValid()}
                                style={{
                                    opacity: isSelectionValid() ? 1 : 0.4,
                                    cursor: isSelectionValid() ? 'pointer' : 'not-allowed',
                                    background: isSelectionValid() ? 'var(--accent)' : '#555',
                                    color: isSelectionValid() ? 'var(--accent-ink)' : '#888'
                                }}
                            >
                                {isSelectionValid() ? (editingPending ? 'Kaydet' : 'Siparişe Ekle') : 'Seçimleri Tamamlayın'}
                            </button>
                        </div>

                    </div>
                </div>
            )}
            {/* MOBİL ÖDEME (CHECKOUT) EKRANI */}
            {showCheckout && (
                <div className={`mobile-checkout-overlay${checkoutOpen ? ' open' : ''}`}>
                    <div className="mobile-checkout-content">
                        <div className="mc-header">
                            <h2>{tableId === 'fast' ? '💳 TAHSİLAT' : `💳 TAHSİLAT (Masa ${tableId})`}</h2>
                            <button onClick={() => closePay()}>✕</button>
                        </div>

                        <div className="mc-remaining-display">
                            <span>KALAN HESAP</span>
                            <strong>₺{remaining.toFixed(2)}</strong>
                        </div>

                        <div className="mc-products-scroll">
                            <p className="mc-subtitle">ÜRÜN SEÇEREK ÖDE (İsteğe Bağlı)</p>
                            {order?.OrderItems?.map(item => {
                                if (item.status === 'Ödendi') {
                                    return (
                                        <div key={item.id} className="mc-item-row paid-item">
                                            <span className="paid-name">{item.quantity}x {item.Product?.name}</span>
                                            <span className="badge-paid">ÖDENDİ</span>
                                        </div>
                                    );
                                }
                                const selQty = selectedQuantities[item.id] || 0;
                                return (
                                    <div key={item.id} className={`mc-item-row ${selQty > 0 ? 'selected' : ''}`}>
                                        <div className="mc-item-info">
                                            <span>{item.quantity}x {item.Product?.name}</span>
                                            <small>Birim: ₺{parseFloat(item.price).toFixed(2)}</small>
                                        </div>
                                        <div className="mc-qty-controls">
                                            <button onClick={() => handleQtyChange(item, -1)} disabled={selQty === 0}>-</button>
                                            <span>{selQty}</span>
                                            <button onClick={() => handleQtyChange(item, 1)} disabled={selQty === item.quantity}>+</button>
                                        </div>
                                    </div>
                                )
                            })}
                        </div>

                        <div className="mc-payment-section">

                            {/* YENİ: İSKONTO ALANI */}
                            <div className="mc-discount">
                                <div className="mc-discount-types">
                                    <button type="button" className={discountType === 'amount' ? 'on' : ''} onClick={() => setDiscountType('amount')}>₺</button>
                                    <button type="button" className={discountType === 'percent' ? 'on' : ''} onClick={() => setDiscountType('percent')}>%</button>
                                </div>
                                <input
                                    type="number"
                                    className={`mc-discount-input${activeInput === 'discount' ? ' on' : ''}`}
                                    placeholder="İndirim..."
                                    value={discountValue}
                                    onChange={(e) => { setDiscountValue(e.target.value); setActiveInput('discount'); }}
                                    onFocus={() => setActiveInput('discount')}
                                />
                                <button type="button" className="mc-discount-apply" onClick={handleApplyDiscount}>DÜŞ</button>
                            </div>

                            {/* Yapılan indirim varsa göster ve silme butonu koy */}
                            {parseFloat(order?.discount_amount || 0) > 0 && (
                                <div className="mc-discount-applied">
                                    <span>Yapılan İskonto: -₺{parseFloat(order.discount_amount).toFixed(2)}</span>
                                    <button type="button" onClick={handleRemoveDiscount} aria-label="İskontoyu kaldır">✖</button>
                                </div>
                            )}

                            {modalError && <div className="mc-error">{modalError}</div>}

                            {/* onClick kısmını akıllı odaklama ile değiştirdik */}
                            <div className="mc-amount-input-wrapper" onClick={() => setActiveInput('payAmount')} style={{ borderColor: activeInput === 'payAmount' ? '#00ffcc' : '#333' }}>
                                <span>ALINACAK TUTAR (₺)</span>
                                <div className="mc-amount-display">{payAmount || '0.00'}</div>
                            </div>

                            <div className="mc-numpad-grid">
                                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(num => (
                                    <button key={num} onClick={() => handleNumpad(num.toString())}>{num}</button>
                                ))}
                                <button className="mc-action-btn" onClick={handleNumpadClear}>C</button>
                                <button onClick={() => handleNumpad('0')}>0</button>
                                <button className="mc-action-btn" onClick={handleNumpadBackspace}>⌫</button>
                            </div>

                            <div className="mc-pay-buttons">
                                <button className="mc-card-btn" onClick={() => handlePayment('Kredi Kartı')}>💳 KART</button>
                                <button className="mc-cash-btn" onClick={() => handlePayment('Nakit')}>💵 NAKİT</button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
            <StockWarn warn={stockWarn} onCancel={() => setStockWarn(null)} onConfirm={acceptStockWarn} />
        </div>
    );
};

export default WaiterOrder;