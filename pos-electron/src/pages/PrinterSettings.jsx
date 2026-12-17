import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import './PrinterSettings.css';

const EMPTY = { type: 'usb', host: '', port: 9100, enabled: true };

export default function PrinterSettings() {
    const navigate = useNavigate();
    const [form, setForm] = useState(EMPTY);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(false);
    const ready = Boolean(window.electronAPI?.getPrinterConfig);

    useEffect(() => {
        if (!ready) return;
        window.electronAPI.getPrinterConfig().then(config => {
            if (config) setForm({ ...EMPTY, ...config });
        }).catch(() => setError('Yazıcı ayarı okunamadı.'));
    }, [ready]);

    const setField = (key) => (event) => {
        const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
        setForm(prev => ({ ...prev, [key]: value }));
    };

    const save = async () => {
        setError('');
        setNotice('');
        setBusy(true);
        try {
            const result = await window.electronAPI.savePrinterConfig({
                ...form,
                port: form.port === '' ? '' : Number(form.port)
            });
            if (!result?.success) {
                setError(result?.message || 'Ayar kaydedilemedi.');
                return;
            }
            setForm({ ...EMPTY, ...result.config });
            setNotice('Yazıcı ayarı kaydedildi.');
        } catch (err) {
            setError(err.message || 'Ayar kaydedilemedi.');
        } finally {
            setBusy(false);
        }
    };

    const test = async () => {
        setError('');
        setNotice('');
        setBusy(true);
        try {
            const saved = await window.electronAPI.savePrinterConfig({
                ...form,
                port: form.port === '' ? '' : Number(form.port)
            });
            if (!saved?.success) {
                setError(saved?.message || 'Ayar kaydedilemedi.');
                return;
            }
            setForm({ ...EMPTY, ...saved.config });
            const result = await window.electronAPI.testPrint();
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

    return (
        <div className="printer-layout">
            <header className="printer-header">
                <button type="button" onClick={() => navigate('/dashboard')}>Kasa</button>
                <h2>Yazıcı</h2>
            </header>
            <main className="printer-card">
                {!ready && <p>Yazıcı ayarları yalnız kasa uygulamasında açılır.</p>}
                {ready && (
                    <>
                        <label className="printer-check">
                            <input type="checkbox" checked={form.enabled !== false} onChange={setField('enabled')} />
                            Yazıcı açık
                        </label>
                        <div className="printer-types">
                            <button type="button" className={form.type !== 'network' ? 'active' : ''} onClick={() => setForm(prev => ({ ...prev, type: 'usb' }))}>USB</button>
                            <button type="button" className={form.type === 'network' ? 'active' : ''} onClick={() => setForm(prev => ({ ...prev, type: 'network' }))}>Ağ</button>
                        </div>
                        {form.type === 'network' && (
                            <div className="printer-net">
                                <input placeholder="Yazıcı IP adresi" value={form.host} onChange={setField('host')} />
                                <input placeholder="Port" inputMode="numeric" value={form.port} onChange={setField('port')} />
                            </div>
                        )}
                        {error && <p className="printer-error">{error}</p>}
                        {notice && <p className="printer-notice">{notice}</p>}
                        <div className="printer-actions">
                            <button type="button" onClick={save} disabled={busy}>Kaydet</button>
                            <button type="button" onClick={test} disabled={busy}>Test fişi</button>
                        </div>
                    </>
                )}
            </main>
        </div>
    );
}
