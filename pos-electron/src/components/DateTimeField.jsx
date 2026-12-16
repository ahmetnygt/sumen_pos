import React, { useEffect, useRef, useState } from 'react';
import flatpickr from 'flatpickr';
import { Turkish } from 'flatpickr/dist/l10n/tr';
import 'flatpickr/dist/flatpickr.min.css';
import './DateTimeField.css';

function parts(value) {
    if (!value || !value.includes('T')) return { day: '', time: '' };
    const [day, time] = value.split('T');
    return { day, time: (time || '').slice(0, 5) };
}

function formatDay(date) {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}

function labelDay(value, short) {
    if (!value) return '';
    const [year, month, day] = value.split('-').map(Number);
    if (!year || !month || !day) return '';
    if (short) {
        const dd = String(day).padStart(2, '0');
        const mm = String(month).padStart(2, '0');
        const yyyy = String(year).padStart(4, '0');
        return `${dd}.${mm}.${yyyy}`;
    }
    return new Date(year, month - 1, day).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
}

function paintTime(digits) {
    const raw = String(digits || '').replace(/\D/g, '').slice(0, 4);
    if (!raw) return '';
    if (raw.length <= 2) return raw;
    return `${raw.slice(0, 2)}:${raw.slice(2)}`;
}

function acceptDigit(current, digit) {
    const raw = String(current || '').replace(/\D/g, '');
    if (raw.length >= 4) return current;
    const next = raw + digit;
    if (next.length >= 2 && Number(next.slice(0, 2)) > 23) return current;
    if (next.length === 4 && Number(next.slice(2)) > 59) return current;
    return paintTime(next);
}

export function TimeField({ value, onChange, placeholder = 'Saat', required = false }) {
    const [open, setOpen] = useState(false);
    const rootRef = useRef(null);
    const buttonRef = useRef(null);
    const [place, setPlace] = useState(null);
    const shown = value ? String(value).slice(0, 5) : '';
    const shownRef = useRef(shown);
    const onChangeRef = useRef(onChange);
    shownRef.current = shown;
    onChangeRef.current = onChange;

    useEffect(() => {
        if (!open) return undefined;
        const placePopover = () => {
            const rect = buttonRef.current?.getBoundingClientRect();
            if (!rect) return;
            const height = 320;
            const openUp = window.innerHeight - rect.bottom < height && rect.top > window.innerHeight - rect.bottom;
            setPlace(openUp
                ? { left: rect.left, bottom: window.innerHeight - rect.top + 8 }
                : { left: rect.left, top: rect.bottom + 8 });
        };
        placePopover();
        const close = (event) => {
            if (!rootRef.current?.contains(event.target)) setOpen(false);
        };
        const onKey = (event) => {
            const tag = event.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || event.target?.isContentEditable) return;
            if (event.metaKey || event.ctrlKey || event.altKey) return;
            const current = shownRef.current;
            if (event.key >= '0' && event.key <= '9') {
                event.preventDefault();
                onChangeRef.current(acceptDigit(current, event.key));
            } else if (event.key === 'Backspace') {
                event.preventDefault();
                onChangeRef.current(paintTime(current.replace(/\D/g, '').slice(0, -1)));
            } else if (event.key === 'c' || event.key === 'C' || event.key === 'Delete') {
                event.preventDefault();
                onChangeRef.current('');
            } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setOpen(false);
            }
        };
        window.addEventListener('resize', placePopover);
        document.addEventListener('mousedown', close);
        window.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener('resize', placePopover);
            document.removeEventListener('mousedown', close);
            window.removeEventListener('keydown', onKey);
        };
    }, [open]);

    const press = (key) => {
        if (key === 'C') onChange('');
        else if (key === 'back') onChange(paintTime(shown.replace(/\D/g, '').slice(0, -1)));
        else onChange(acceptDigit(shown, key));
    };

    return (
        <div className="dt-field dt-time-field" ref={rootRef}>
            <button type="button" className="dt-date dt-time-btn" ref={buttonRef} onClick={() => setOpen(current => !current)}>
                {shown || placeholder}
            </button>
            {required && <input className="dt-required" value={shown} required readOnly tabIndex={-1} aria-hidden="true" />}
            {open && place && (
                <div className="dt-pop dt-time-pop" style={place}>
                    <div className="dt-time-read">{shown || '--:--'}</div>
                    <div className="dt-numpad">
                        {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'back'].map(key => (
                            <button type="button" key={key} onClick={() => press(key)}>{key === 'back' ? 'sil' : key}</button>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

const DateTimeField = ({ value, onChange, placeholder = 'Tarih', dateOnly = false, disabled = false, short = false }) => {
    const parsed = dateOnly ? { day: String(value || '').slice(0, 10), time: '' } : parts(value);
    const { day, time } = parsed;
    const [open, setOpen] = useState(false);
    const rootRef = useRef(null);
    const buttonRef = useRef(null);
    const inputRef = useRef(null);
    const [place, setPlace] = useState(null);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const visible = open && !disabled;

    useEffect(() => {
        if (!visible) return undefined;
        const placePopover = () => {
            const rect = buttonRef.current?.getBoundingClientRect();
            if (!rect) return;
            const height = 360;
            const openUp = window.innerHeight - rect.bottom < height && rect.top > window.innerHeight - rect.bottom;
            setPlace(openUp
                ? { left: rect.left, bottom: window.innerHeight - rect.top + 8 }
                : { left: rect.left, top: rect.bottom + 8 });
        };
        placePopover();
        const close = (event) => {
            if (!rootRef.current?.contains(event.target)) setOpen(false);
        };
        const onKey = (event) => {
            if (event.key === 'Escape') setOpen(false);
        };
        window.addEventListener('resize', placePopover);
        document.addEventListener('mousedown', close);
        window.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener('resize', placePopover);
            document.removeEventListener('mousedown', close);
            window.removeEventListener('keydown', onKey);
        };
    }, [visible]);

    useEffect(() => {
        if (!visible || !place || !inputRef.current) return undefined;
        const picked = flatpickr(inputRef.current, {
            inline: true,
            locale: Turkish,
            defaultDate: day || null,
            dateFormat: 'Y-m-d',
            disableMobile: true,
            onChange: (dates) => {
                if (!dates[0]) return;
                const nextDay = formatDay(dates[0]);
                const next = dateOnly ? nextDay : `${nextDay}T${time || '00:00'}`;
                onChangeRef.current(next);
                setOpen(false);
            }
        });
        return () => picked.destroy();
    }, [visible, place, day, time, dateOnly]);

    return (
        <div className="dt-field" ref={rootRef}>
            <button type="button" className="dt-date" ref={buttonRef} disabled={disabled} onClick={() => { if (!disabled) setOpen(current => !current); }}>
                {day ? labelDay(day, short) : placeholder}
            </button>
            {visible && place && (
                <div
                    className="dt-pop"
                    style={place}
                    onClick={(event) => event.stopPropagation()}
                >
                    <input ref={inputRef} className="dt-flat-input" readOnly />
                </div>
            )}
            {!dateOnly && (
                <TimeField
                    value={time}
                    onChange={(next) => onChangeRef.current(day ? (next ? `${day}T${next}` : `${day}T`) : '')}
                />
            )}
        </div>
    );
};

export default DateTimeField;
