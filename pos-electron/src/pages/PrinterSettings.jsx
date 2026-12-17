import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';
import './PrinterSettings.css';

const EMPTY = {
    id: null,
    name: '',
    connection: 'network',
    host: '',
    port: 9100,
    vendor_id: null,
    product_id: null,
    is_cash: false,
    station_ids: []
};

function deviceLabel(vendorId, productId) {
    const hex = (value) => Number(value).toString(16).padStart(4, '0');
    return `USB ${hex(vendorId)}:${hex(productId)}`;
}

function sameDevice(form, device) {
    return Number(form.vendor_id) === Number(device.vendorId) && Number(form.product_id) === Number(device.productId);
}

export default function PrinterSettings() {
    const navigate = useNavigate();
    const [printers, setPrinters] = useState([]);
    const [stations, setStations] = useState([]);
    const [form, setForm] = useState(EMPTY);
    const [devices, setDevices] = useState([]);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(false);
    const [confirmId, setConfirmId] = useState(null);
    const electron = Boolean(window.electronAPI?.listUsbPrinters);

    const applyList = (data) => {
        setPrinters(data.printers || []);
        setStations(data.stations || []);
    };

    const load = async () => {
        const res = await api.get('/printers');
        let next = res.data?.printers || [];
        if (!next.length && window.electronAPI?.getPrinterConfig) {
            const local = await window.electronAPI.getPrinterConfig();
            const host = String(local?.host || '').trim();
            if (local?.type === 'network' && host) {
                const created = await api.post('/printers', {
                    name: 'Kasa',
                    connection: 'network',
                    host,
                    port: local.port || 9100,
                    is_cash: true,
                    station_ids: []
                });
                next = [created.data];
            }
        }
        setPrinters(next);
        setStations(res.data?.stations || []);
    };

    useEffect(() => {
        let live = true;
        load().catch(err => {
            if (live) setError(err.response?.data?.message || 'Yazıcılar alınamadı.');
        });
        return () => { live = false; };
    }, []);

    const edit = (printer) => {
        setError('');
        setNotice('');
        setConfirmId(null);
        setForm({
            ...EMPTY,
            ...printer,
            host: printer.host || '',
            port: printer.port || 9100,
            station_ids: printer.station_ids || []
        });
    };

    const setField = (key) => (event) => {
        const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
        setForm(prev => ({ ...prev, [key]: value }));
    };

    const toggleStation = (stationId) => {
        setForm(prev => {
            const current = prev.station_ids || [];
            const station_ids = current.includes(stationId)
                ? current.filter(id => id !== stationId)
                : [...current, stationId];
            return { ...prev, station_ids };
        });
    };

    const scanUsb = async () => {
        setError('');
        setNotice('');
        if (!electron) {
            setError('USB cihaz listesi yalnız kasa uygulamasında açılır.');
            return;
        }
        try {
            const found = await window.electronAPI.listUsbPrinters();
            setDevices(Array.isArray(found) ? found : []);
            if (!found?.length) setNotice('Bu bilgisayarda USB yazıcı görünmüyor.');
        } catch (err) {
            setError(err.message || 'USB cihazları okunamadı.');
        }
    };

    const save = async () => {
        setError('');
        setNotice('');
        setBusy(true);
        try {
            const body = {
                name: form.name,
                connection: form.connection,
                host: form.host,
                port: form.port === '' ? '' : Number(form.port),
                vendor_id: form.vendor_id,
                product_id: form.product_id
            };
            const saved = form.id
                ? await api.put(`/printers/${form.id}`, body)
                : await api.post('/printers', body);
            const id = saved.data.id;
            const bound = await api.put(`/printers/${id}/bindings`, {
                is_cash: form.is_cash === true,
                station_ids: form.station_ids || []
            });
            setForm({ ...EMPTY, ...bound.data, host: bound.data.host || '', port: bound.data.port || 9100 });
            const res = await api.get('/printers');
            applyList(res.data);
            setNotice('Yazıcı kaydedildi.');
        } catch (err) {
            setError(err.response?.data?.message || err.message || 'Ayar kaydedilemedi.');
        } finally {
            setBusy(false);
        }
    };

    const test = async () => {
        setError('');
        setNotice('');
        if (!electron) {
            setError('Test fişi yalnız kasa uygulamasında basılır.');
            return;
        }
        setBusy(true);
        try {
            const result = await window.electronAPI.testPrint({
                name: form.name || 'Yazıcı',
                connection: form.connection,
                host: form.host,
                port: form.port === '' ? 9100 : Number(form.port),
                vendor_id: form.vendor_id,
                product_id: form.product_id
            });
            if (!result?.success) {
                setError(result?.message || 'Test fişi basılamadı.');
                return;
            }
            setNotice('Test fişi yazıcıya gönderildi.');
        } catch (err) {
            setError(err.message || 'Test fişi basılamadı.');
        } finally {
            setBusy(false);
        }
    };

    const remove = async (printer) => {
        setError('');
        setNotice('');
        setBusy(true);
        try {
            await api.delete(`/printers/${printer.id}`);
            if (form.id === printer.id) setForm(EMPTY);
            setConfirmId(null);
            const res = await api.get('/printers');
            applyList(res.data);
            setNotice('Yazıcı silindi.');
        } catch (err) {
            setError(err.response?.data?.message || 'Yazıcı silinemedi.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="printer-layout">
            <header className="printer-header">
                <button type="button" onClick={() => navigate('/dashboard')}>Kasa</button>
                <h2>Yazıcı</h2>
            </header>
            <main className="printer-card">
                <div className="printer-list">
                    {printers.map(printer => (
                        <div key={printer.id} className="printer-row">
                            <button type="button" className="printer-name" onClick={() => edit(printer)}>
                                {printer.name}
                                {printer.is_cash ? ' · Kasa' : ''}
                            </button>
                            {confirmId === printer.id ? (
                                <button type="button" className="printer-danger" onClick={() => remove(printer)} disabled={busy}>Sil</button>
                            ) : (
                                <button type="button" onClick={() => setConfirmId(printer.id)}>Sil</button>
                            )}
                        </div>
                    ))}
                    {!printers.length && <p className="printer-empty">Kayıtlı yazıcı yok.</p>}
                    <button type="button" onClick={() => { setForm(EMPTY); setConfirmId(null); setError(''); setNotice(''); }}>Yeni yazıcı</button>
                </div>

                <label className="printer-field">
                    <span>Ad</span>
                    <input value={form.name} onChange={setField('name')} />
                </label>
                <label className="printer-check">
                    <input type="checkbox" checked={form.is_cash === true} onChange={setField('is_cash')} />
                    Kasa fişi bu yazıcıdan çıksın
                </label>
                <div className="printer-types">
                    <button type="button" className={form.connection !== 'usb' ? 'active' : ''} onClick={() => setForm(prev => ({ ...prev, connection: 'network' }))}>Ağ</button>
                    <button type="button" className={form.connection === 'usb' ? 'active' : ''} onClick={() => setForm(prev => ({ ...prev, connection: 'usb' }))}>USB</button>
                </div>
                {form.connection === 'network' && (
                    <div className="printer-net">
                        <input placeholder="Yazıcı IP adresi" value={form.host} onChange={setField('host')} />
                        <input placeholder="Port" inputMode="numeric" value={form.port} onChange={setField('port')} />
                    </div>
                )}
                {form.connection === 'usb' && (
                    <div className="printer-devices">
                        <button type="button" onClick={scanUsb}>Bu bilgisayardaki cihazlar</button>
                        {form.vendor_id && form.product_id && (
                            <p className="printer-selected">{deviceLabel(form.vendor_id, form.product_id)}</p>
                        )}
                        <div className="printer-device-list">
                            {devices.map(device => (
                                <button
                                    key={`${device.vendorId}:${device.productId}`}
                                    type="button"
                                    className={sameDevice(form, device) ? 'active' : ''}
                                    onClick={() => setForm(prev => ({
                                        ...prev,
                                        vendor_id: device.vendorId,
                                        product_id: device.productId
                                    }))}
                                >
                                    {deviceLabel(device.vendorId, device.productId)}
                                </button>
                            ))}
                        </div>
                        {!electron && <p className="printer-empty">USB seçimi yalnız kasa uygulamasında açılır.</p>}
                    </div>
                )}
                <div className="printer-stations">
                    <span>İstasyonlar</span>
                    {stations.map(station => (
                        <label key={station.id} className="printer-check">
                            <input
                                type="checkbox"
                                checked={(form.station_ids || []).includes(station.id)}
                                onChange={() => toggleStation(station.id)}
                            />
                            {station.name}
                        </label>
                    ))}
                    {!stations.length && <p className="printer-empty">İstasyon yok.</p>}
                </div>
                {error && <p className="printer-error">{error}</p>}
                {notice && <p className="printer-notice">{notice}</p>}
                <div className="printer-actions">
                    <button type="button" onClick={save} disabled={busy}>Kaydet</button>
                    <button type="button" onClick={test} disabled={busy}>Test fişi</button>
                </div>
            </main>
        </div>
    );
}
