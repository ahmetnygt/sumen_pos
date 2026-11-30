import React, { useEffect, useRef, useState } from 'react';
import { PencilSimple } from '@phosphor-icons/react';
import api from '../services/api';
import DateTimeField, { TimeField } from './DateTimeField';
import { formatPhone, todayKey } from '../utils/reservationWindow';
import './ReservationPanel.css';

const emptyForm = { guest_name: '', phone: '', party_size: '2', time: '', table_id: '', table_name: '', note: '', status: 'Bekliyor' };

function clock(value) {
    return new Date(value).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

function formFrom(row) {
    const start = new Date(row.starts_at);
    const hours = String(start.getHours()).padStart(2, '0');
    const minutes = String(start.getMinutes()).padStart(2, '0');
    return {
        guest_name: row.guest_name || '',
        phone: formatPhone(row.phone),
        party_size: String(row.party_size || 1),
        time: `${hours}:${minutes}`,
        table_id: row.table_id ? String(row.table_id) : '',
        table_name: row.table_name || '',
        note: row.note || '',
        status: row.status || 'Bekliyor'
    };
}

const ReservationSide = ({ tableChoice, onPickTable, onChanged, onArrive }) => {
    const [day, setDay] = useState(todayKey);
    const [rows, setRows] = useState([]);
    const [formOpen, setFormOpen] = useState(false);
    const [editingId, setEditingId] = useState(null);
    const [form, setForm] = useState(emptyForm);
    const [error, setError] = useState('');
    const phoneRef = useRef(null);
    const choiceToken = useRef(0);

    const load = async (date) => {
        setError('');
        try {
            const response = await api.get('/reservations', { params: { date } });
            setRows(Array.isArray(response.data) ? response.data : []);
        } catch (err) {
            setError(err.response?.data?.message || 'Rezervasyonlar alınamadı.');
        }
    };

    useEffect(() => {
        if (!day) return undefined;
        load(day);
        return undefined;
    }, [day]);

    useEffect(() => {
        if (!tableChoice || tableChoice.token === choiceToken.current) return;
        choiceToken.current = tableChoice.token;
        if (!tableChoice.keep) {
            setForm(current => ({
                ...current,
                table_id: tableChoice.id ? String(tableChoice.id) : '',
                table_name: tableChoice.name || ''
            }));
        }
        setFormOpen(true);
    }, [tableChoice]);

    const setField = (key, value) => setForm(current => ({ ...current, [key]: value }));

    const onPhone = (event) => {
        const next = formatPhone(event.target.value);
        setField('phone', next);
        requestAnimationFrame(() => {
            const field = phoneRef.current;
            if (!field) return;
            field.setSelectionRange(next.length, next.length);
        });
    };

    const closeForm = () => {
        setFormOpen(false);
        setEditingId(null);
        setForm(emptyForm);
        setError('');
    };

    const openAdd = () => {
        setEditingId(null);
        setForm(emptyForm);
        setError('');
        setFormOpen(true);
    };

    const openEdit = (row) => {
        setEditingId(row.id);
        setForm(formFrom(row));
        setError('');
        setFormOpen(true);
    };

    const requestTable = () => {
        setFormOpen(false);
        if (onPickTable) onPickTable();
    };

    const save = async (event) => {
        event.preventDefault();
        setError('');
        const payload = {
            guest_name: form.guest_name,
            phone: formatPhone(form.phone),
            party_size: Number(form.party_size),
            table_id: form.table_id ? Number(form.table_id) : null,
            starts_at: `${day}T${form.time}`,
            note: form.note,
            status: editingId ? form.status : undefined
        };
        try {
            if (editingId) await api.patch(`/reservations/${editingId}`, payload);
            else await api.post('/reservations', payload);
            const arrived = editingId && form.status === 'Geldi' && form.table_id;
            closeForm();
            await load(day);
            if (onChanged) onChanged();
            if (arrived && onArrive) onArrive({ table_id: Number(form.table_id) });
        } catch (err) {
            setError(err.response?.data?.message || 'Rezervasyon kaydedilemedi.');
        }
    };

    const mark = async (row, status) => {
        setError('');
        try {
            await api.patch(`/reservations/${row.id}`, { status });
            await load(day);
            if (onChanged) onChanged();
            if (status === 'Geldi' && row.table_id && onArrive) onArrive(row);
        } catch (err) {
            setError(err.response?.data?.message || 'Rezervasyon güncellenemedi.');
        }
    };

    return (
        <div className="res-side">
            <div className="res-side-bar">
                <DateTimeField dateOnly value={day} onChange={setDay} />
            </div>
            {error && !formOpen && <p className="res-error">{error}</p>}
            <div className="res-side-scroll">
                {rows.length === 0 && <p className="res-empty">Bu günde rezervasyon yok.</p>}
                <div className="res-list">
                    {rows.map(row => (
                        <article className={`res-item ${row.status}`} key={row.id}>
                            <div className="res-item-top">
                                <time>{clock(row.starts_at)}</time>
                                <span className="res-top-side">
                                    <button type="button" className="res-edit" aria-label="Düzenle" onClick={() => openEdit(row)}>
                                        <PencilSimple size={16} weight="bold" />
                                    </button>
                                    <span className={`res-status ${row.status}`}>{row.status}</span>
                                </span>
                            </div>
                            <div className="res-guest-line">
                                <strong>{row.guest_name}</strong>
                                <span>{row.party_size} kişi</span>
                            </div>
                            <div className="res-meta">
                                <span><em>Masa</em>{row.table_name || '—'}</span>
                                {row.phone ? <span><em>Tel</em>{formatPhone(row.phone)}</span> : null}
                            </div>
                            {row.note ? <p className="res-note">{row.note}</p> : null}
                            {row.status === 'Bekliyor' && (
                                <div className="res-actions">
                                    <button type="button" className="res-arrive" onClick={() => mark(row, 'Geldi')}>Geldi</button>
                                    <button type="button" onClick={() => mark(row, 'Gelmedi')}>Gelmedi</button>
                                    <button type="button" onClick={() => mark(row, 'İptal')}>İptal</button>
                                </div>
                            )}
                        </article>
                    ))}
                </div>
            </div>
            <button type="button" className="res-add res-side-add" onClick={openAdd}>Rezervasyon ekle</button>
            {formOpen && (
                <div className="res-modal" onClick={closeForm}>
                    <form className="res-card res-form-card" onClick={(event) => event.stopPropagation()} onSubmit={save}>
                        <h3>{editingId ? 'Rezervasyon düzenle' : 'Rezervasyon ekle'}</h3>
                        {error && <p className="res-error">{error}</p>}
                        <div className="res-form">
                            <label className="res-span">Misafir<input value={form.guest_name} onChange={(event) => setField('guest_name', event.target.value)} required /></label>
                            <label>Telefon<input ref={phoneRef} inputMode="tel" value={form.phone} onChange={onPhone} placeholder="05XX XXX XX XX" /></label>
                            <label>Kişi<input type="number" min="1" value={form.party_size} onChange={(event) => setField('party_size', event.target.value)} /></label>
                            <label className="res-span">Saat<TimeField required value={form.time} onChange={(value) => setField('time', value)} /></label>
                            <label className="res-span">Masa
                                <button type="button" className="res-table-pick" onClick={requestTable}>
                                    {form.table_name || 'Masa seç'}
                                </button>
                            </label>
                            <label className="res-span">Not<input value={form.note} onChange={(event) => setField('note', event.target.value)} /></label>
                            {editingId && (
                                <div className="res-status-pick">
                                    {['Bekliyor', 'Geldi', 'Gelmedi', 'İptal'].map(status => (
                                        <button
                                            type="button"
                                            key={status}
                                            className={form.status === status ? 'active' : ''}
                                            onClick={() => setField('status', status)}
                                        >{status}</button>
                                    ))}
                                </div>
                            )}
                        </div>
                        <div className="res-form-actions">
                            <button type="button" className="res-ghost" onClick={closeForm}>Vazgeç</button>
                            <button type="submit" className="res-add">Kaydet</button>
                        </div>
                    </form>
                </div>
            )}
        </div>
    );
};

export default ReservationSide;
