import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';
import './Personnel.css';

const Personnel = () => {
    const navigate = useNavigate();
    const [users, setUsers] = useState([]);
    const [branches, setBranches] = useState([]);
    const [showModal, setShowModal] = useState(false);
    const [editingId, setEditingId] = useState(null);
    const [formData, setFormData] = useState({ role: 'Garson' });
    const [branchStations, setBranchStations] = useState([]);

    useEffect(() => { fetchUsers(); fetchBranches(); }, []);

    useEffect(() => {
        if (!showModal || formData.role !== 'Mutfak' || !formData.branch_id) {
            setBranchStations([]);
            return undefined;
        }
        let gone = false;
        api.get('/stations', { params: { branch_id: formData.branch_id } })
            .then(res => {
                if (!gone) setBranchStations((res.data || []).filter(station => station.is_enabled));
            })
            .catch(() => {
                if (!gone) setBranchStations([]);
            });
        return () => { gone = true; };
    }, [showModal, formData.role, formData.branch_id]);

    const fetchBranches = async () => {
        try {
            const res = await api.get('/branches');
            setBranches(res.data.filter(branch => branch.is_active));
        } catch (error) {
            console.error('Şubeler çekilemedi:', error);
        }
    };

    const fetchUsers = async () => {
        try {
            const res = await api.get('/users');
            setUsers(res.data);
        } catch (error) {
            console.error('Personel çekilemedi:', error);
        }
    };

    const handleDelete = async (id) => {
        if (!window.confirm('Bu personeli sistemden silmek istediğine emin misin? Dönüşü yok!')) return;
        try {
            await api.delete(`/users/${id}`);
            fetchUsers();
        } catch (error) {
            alert('Silinemedi: ' + (error.response?.data?.message || error.message));
        }
    };

    const openCreate = () => {
        setEditingId(null);
        setFormData({ role: 'Garson', can_count_stock: false });
        setShowModal(true);
    };

    const openEdit = (person) => {
        setEditingId(person.id);
        setFormData({
            name: person.name,
            surname: person.surname,
            pin: person.user_pin,
            password: '',
            role: person.role,
            branch_id: person.branch_id || '',
            station_ids: (person.Stations || []).map(station => station.id),
            can_count_stock: person.role === 'Admin' || person.role === 'Kasa' || Boolean(person.can_count_stock)
        });
        setShowModal(true);
    };

    const handleFormSubmit = async (e) => {
        e.preventDefault();
        try {
            if (editingId) await api.put(`/users/${editingId}`, formData);
            else await api.post('/users', formData);
            setShowModal(false);
            setEditingId(null);
            setFormData({ role: 'Garson', can_count_stock: false });
            fetchUsers();
        } catch (error) {
            alert('Hata: ' + (error.response?.data?.message || error.message));
        }
    };

    const getRoleBadge = (role) => {
        switch (role) {
            case 'Admin': return <span className="badge badge-admin">👑 PATRON</span>;
            case 'Kasa': return <span className="badge badge-kasa">💳 KASA</span>;
            case 'Garson': return <span className="badge badge-garson">🚶 GARSON</span>;
            case 'Mutfak': return <span className="badge">👨‍🍳 MUTFAK</span>;
            default: return <span className="badge">{role}</span>;
        }
    };

    return (
        <div className="personnel-layout">
            <header className="personnel-header">
                <div className="header-left">
                    <button onClick={() => navigate('/admin')} className="back-btn">⬅ Geri</button>
                    <h2>PERSONEL YÖNETİMİ</h2>
                </div>
                <button className="add-btn" onClick={openCreate}>+ Yeni Personel</button>
            </header>

            <main className="personnel-content">
                <div className="table-container">
                    <table className="luxury-table">
                        <thead>
                            <tr>
                                <th>Ad Soyad</th>
                                <th>Giriş PIN</th>
                                <th>Şube</th>
                                <th>Yetki Seviyesi</th>
                                <th>İşlem</th>
                            </tr>
                        </thead>
                        <tbody>
                            {users.map(user => (
                                <tr key={user.id}>
                                    <td style={{ fontWeight: 'bold' }}>{user.name} {user.surname}</td>

                                    {/* BÜYÜ BURADA: user.pin değil, user.user_pin okuyacağız */}
                                    <td style={{ letterSpacing: '2px', color: 'var(--accent)', fontWeight: 'bold' }}>
                                        {user.user_pin}
                                    </td>
                                    <td>{user.Branch?.name || (user.role === 'Admin' ? 'Tüm şubeler' : '-')}</td>

                                    <td>{getRoleBadge(user.role)}</td>
                                    <td>
                                        <button className="edit-icon" onClick={() => openEdit(user)}>Düzenle</button>
                                        {user.role !== 'Admin' && (
                                            <button className="delete-icon" onClick={() => handleDelete(user.id)}>KOV ✕</button>
                                        )}
                                    </td>
                                </tr>
                            ))}
                            {users.length === 0 && <tr><td colSpan="5" style={{ textAlign: 'center', padding: '20px' }}>Sistemde kimse yok.</td></tr>}
                        </tbody>
                    </table>
                </div>
            </main>

            {showModal && (
                <div className="hr-modal-overlay">
                    <div className="hr-modal-box">
                        <button className="close-modal" onClick={() => { setShowModal(false); setEditingId(null); }}>✖</button>
                        <form onSubmit={handleFormSubmit}>
                            <h3>{editingId ? 'Personeli Düzenle' : 'Sisteme Personel Ekle'}</h3>

                            {/* İSİM SOYİSİM YAN YANA */}
                            <div className="form-group-row">
                                <input type="text" placeholder="İsim" value={formData.name || ''} onChange={e => setFormData({ ...formData, name: e.target.value })} required />
                                <input type="text" placeholder="Soyisim" value={formData.surname || ''} onChange={e => setFormData({ ...formData, surname: e.target.value })} required />
                            </div>

                            {/* PIN VE ŞİFRE YAN YANA */}
                            <div className="form-group-row">
                                <input type="text" placeholder="Giriş PIN (Sistem)" value={formData.pin || ''} onChange={e => setFormData({ ...formData, pin: e.target.value })} required />
                                <input type="text" placeholder={editingId ? 'Yeni şifre (boşsa aynı kalır)' : 'Şifre PIN'} value={formData.password || ''} onChange={e => setFormData({ ...formData, password: e.target.value })} required={!editingId} />
                            </div>

                            <select value={formData.role || 'Garson'} onChange={e => setFormData({ ...formData, role: e.target.value, branch_id: e.target.value === 'Admin' ? '' : formData.branch_id, station_ids: e.target.value === 'Mutfak' ? (formData.station_ids || []) : [] })} required>
                                <option value="Garson">Garson</option>
                                <option value="Mutfak">Mutfak</option>
                                <option value="Kasa">Kasa</option>
                                <option value="Admin">Admin</option>
                            </select>

                            {formData.role !== 'Admin' && (
                                <select value={formData.branch_id || ''} onChange={e => setFormData({ ...formData, branch_id: e.target.value, station_ids: [] })} required>
                                    <option value="">Şube seçin</option>
                                    {branches.map(branch => (
                                        <option key={branch.id} value={branch.id}>{branch.name} ({branch.code})</option>
                                    ))}
                                </select>
                            )}

                            {formData.role === 'Mutfak' && formData.branch_id && (
                                <div className="station-picks">
                                    <span>İstasyonlar</span>
                                    {branchStations.length === 0 && <small>Bu şubede açık istasyon yok.</small>}
                                    {branchStations.map(station => (
                                        <label key={station.id}>
                                            <input
                                                type="checkbox"
                                                checked={(formData.station_ids || []).map(Number).includes(station.id)}
                                                onChange={() => {
                                                    const current = (formData.station_ids || []).map(Number);
                                                    const station_ids = current.includes(station.id)
                                                        ? current.filter(id => id !== station.id)
                                                        : [...current, station.id];
                                                    setFormData({ ...formData, station_ids });
                                                }}
                                            />
                                            {station.name}
                                        </label>
                                    ))}
                                    <small>İstasyon seçilmezse fiş görmez.</small>
                                </div>
                            )}

                            <label className="count-flag">
                                <input
                                    type="checkbox"
                                    checked={formData.role === 'Admin' || formData.role === 'Kasa' || Boolean(formData.can_count_stock)}
                                    disabled={formData.role === 'Admin' || formData.role === 'Kasa'}
                                    onChange={e => setFormData({ ...formData, can_count_stock: e.target.checked })}
                                />
                                Stok Sayımı Yapabilir
                            </label>

                            <button type="submit" className="submit-btn">Kaydet</button>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Personnel;