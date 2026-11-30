import React, { useLayoutEffect, useRef, useState } from 'react';
import './TableBill.css';

const HOLD_MS = 550;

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

function linesOf(order) {
    const grouped = new Map();
    (order?.OrderItems || []).forEach((item) => {
        if (item.status === 'İptal') return;
        const options = parseOptions(item.selected_options);
        const key = `${item.product_id}|${item.status}|${options.map(opt => opt.id ?? opt.name).join(',')}`;
        const qty = item.quantity || 1;
        const sum = parseFloat(item.price || 0) * qty;
        const existing = grouped.get(key);
        if (existing) {
            existing.qty += qty;
            existing.sum += sum;
            return;
        }
        grouped.set(key, {
            key,
            name: item.Product?.name || 'Ürün',
            options: options.map(opt => opt.name).filter(Boolean),
            status: item.status,
            qty,
            sum
        });
    });
    const rank = { Siparişte: 0, Hazır: 1, Ödendi: 2 };
    return [...grouped.values()].sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9));
}

function readOrigin(node) {
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    if (!rect.width && !rect.height) return null;
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

const OPEN_MS = 460;
const CLOSE_MS = 400;

function motionFrom(cardRect, origin) {
    const dx = (origin.x + origin.width / 2) - (cardRect.left + cardRect.width / 2);
    const dy = (origin.y + origin.height / 2) - (cardRect.top + cardRect.height / 2);
    const fit = Math.min(origin.width / cardRect.width, origin.height / cardRect.height);
    const scale = Math.max(0.06, Math.min(0.3, fit * 0.72));
    return `translate(${dx}px, ${dy}px) scale(${scale})`;
}

function untransformedRect(el) {
    const rect = el.getBoundingClientRect();
    const matrix = new DOMMatrix(getComputedStyle(el).transform);
    if (matrix.isIdentity) {
        return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    }
    const width = rect.width / (matrix.a || 1);
    const height = rect.height / (matrix.d || 1);
    const cx = rect.left + rect.width / 2 - matrix.e;
    const cy = rect.top + rect.height / 2 - matrix.f;
    return { left: cx - width / 2, top: cy - height / 2, width, height };
}

export function TablePress({ as: Tag = 'div', className, style, onOpen, onPeek, children, ...rest }) {
    const timer = useRef(null);
    const opened = useRef(false);
    const point = useRef(null);
    const node = useRef(null);

    const clear = () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        point.current = null;
    };

    const openPeek = () => {
        if (opened.current) return;
        opened.current = true;
        clear();
        onPeek?.(readOrigin(node.current));
    };

    return (
        <Tag
            {...rest}
            ref={node}
            className={`table-press${className ? ` ${className}` : ''}`}
            style={style}
            onPointerDown={(event) => {
                opened.current = false;
                if (event.button !== 0) return;
                point.current = { x: event.clientX, y: event.clientY };
                clearTimeout(timer.current);
                timer.current = setTimeout(openPeek, HOLD_MS);
            }}
            onPointerMove={(event) => {
                const origin = point.current;
                if (!origin) return;
                if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 12) clear();
            }}
            onPointerUp={clear}
            onPointerCancel={clear}
            onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                openPeek();
            }}
            onClick={(event) => {
                if (opened.current) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                onOpen?.();
            }}
        >
            {children}
        </Tag>
    );
}

export default function TableBill({ bill, onClose, onMove, onMerge }) {
    const cardRef = useRef(null);
    const animRef = useRef(null);
    const rafRef = useRef(0);
    const closing = useRef(false);
    const [phase, setPhase] = useState('from');

    useLayoutEffect(() => {
        if (!bill) {
            setPhase('from');
            return undefined;
        }
        const card = cardRef.current;
        closing.current = false;
        if (!card) return undefined;
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const origin = bill.origin;
        if (reduce || !origin) {
            card.style.transform = 'none';
            setPhase('open');
            return undefined;
        }
        const from = motionFrom(card.getBoundingClientRect(), origin);
        card.style.transform = from;
        const animation = card.animate(
            [{ transform: from }, { transform: 'translate(0px, 0px) scale(1)' }],
            { duration: OPEN_MS, easing: 'cubic-bezier(0.16, 0.5, 0.18, 1)', fill: 'forwards' }
        );
        animRef.current = animation;
        cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
            if (!closing.current) setPhase('open');
        });
        return () => {
            cancelAnimationFrame(rafRef.current);
            animation.cancel();
        };
    }, [bill?.table?.id]);

    if (!bill) return null;
    const lines = linesOf(bill.order);
    const total = parseFloat(bill.order?.total_amount || 0);
    const paid = parseFloat(bill.order?.paid_amount || 0);
    const discount = parseFloat(bill.order?.discount_amount || 0);
    const remaining = Math.max(0, total - discount - paid);
    const empty = !bill.loading && !bill.error && lines.length === 0;

    const requestClose = () => {
        if (closing.current) return;
        closing.current = true;
        cancelAnimationFrame(rafRef.current);
        const card = cardRef.current;
        const origin = bill.origin;
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (!card || !origin || reduce) {
            onClose();
            return;
        }
        const live = getComputedStyle(card).transform;
        card.style.transform = live === 'none' ? 'translate(0px, 0px) scale(1)' : live;
        animRef.current?.cancel();
        const target = motionFrom(untransformedRect(card), origin);
        setPhase('closing');
        const animation = card.animate(
            [{ transform: card.style.transform }, { transform: target }],
            { duration: CLOSE_MS, easing: 'cubic-bezier(0.45, 0.02, 0.15, 1)', fill: 'forwards' }
        );
        card.animate(
            [
                { opacity: 1, offset: 0 },
                { opacity: 1, offset: 0.78 },
                { opacity: 0, offset: 1 }
            ],
            { duration: CLOSE_MS, easing: 'linear', fill: 'forwards' }
        );
        animRef.current = animation;
        let finished = false;
        const finish = () => {
            if (finished) return;
            finished = true;
            onClose();
        };
        animation.finished.then(finish, () => {});
        window.setTimeout(finish, CLOSE_MS + 80);
    };

    return (
        <div className={`bill-modal ${phase}`}>
            <div className="bill-backdrop" onClick={requestClose} />
            <div className="bill-card" ref={cardRef} onClick={(event) => event.stopPropagation()} role="dialog" aria-label={bill.table?.name || 'Masa'}>
                <div className="bill-head">
                    <h3>{bill.table?.name || 'Masa'}</h3>
                    <div className="bill-tools">
                        {bill.order?.id && (
                            <>
                                <button type="button" className="bill-act" onClick={() => onMove?.(bill.table)}>Masa taşı</button>
                                <button type="button" className="bill-act" onClick={() => onMerge?.(bill.table)}>Masa birleştir</button>
                            </>
                        )}
                        <button type="button" className="bill-close" onClick={requestClose}>Kapat</button>
                    </div>
                </div>
                {bill.loading && <p className="bill-empty">Yükleniyor...</p>}
                {bill.error && <p className="bill-empty">{bill.error}</p>}
                {empty && <p className="bill-empty">Bu masada açık adisyon yok.</p>}
                {lines.length > 0 && (
                    <ul className="bill-lines">
                        {lines.map(line => (
                            <li key={line.key} className={line.status === 'Ödendi' ? 'paid' : ''}>
                                <div>
                                    <strong>{line.qty}x {line.name}</strong>
                                    {line.options.length > 0 && <span>{line.options.join(', ')}</span>}
                                </div>
                                <div className="bill-line-side">
                                    <b>{money(line.sum)}</b>
                                    <em>{line.status}</em>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
                {!bill.loading && !bill.error && (lines.length > 0 || paid > 0 || discount > 0) && (
                    <dl className="bill-totals">
                        <div><dt>Toplam</dt><dd>{money(total)}</dd></div>
                        {discount > 0 && <div><dt>İskonto</dt><dd>{money(discount)}</dd></div>}
                        <div><dt>Ödenen</dt><dd>{money(paid)}</dd></div>
                        <div className="due"><dt>Kalan</dt><dd>{money(remaining)}</dd></div>
                    </dl>
                )}
            </div>
        </div>
    );
}
