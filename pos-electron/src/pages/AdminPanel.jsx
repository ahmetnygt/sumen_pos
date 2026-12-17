import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import './AdminPanel.css';

const AdminPanel = () => {
    const navigate = useNavigate();
    const [user, setUser] = useState(null);

    useEffect(() => {
        const storedUser = localStorage.getItem('user');
        if (!storedUser) {
            navigate('/'); return;
        }
        const parsedUser = JSON.parse(storedUser);

        // Güvenlik Duvarı: Kasa veya Garson buraya sızmaya çalışırsa siktiri çek
        if (parsedUser.role !== 'Admin') {
            alert('Güvenlik İhlali: Bu alana girmeye yetkiniz yok!');
            navigate('/dashboard');
            return;
        }
        setUser(parsedUser);
    }, [navigate]);

    return (
        <div className="admin-layout">
            {/* HEADER */}
            <header className="admin-header">
                <div className="admin-logo">
                    <h2>{user?.company_name || ''}</h2>
                </div>
                <div className="admin-actions">
                    <span className="admin-badge">Yetki: PATRON</span>
                    <button onClick={() => navigate('/dashboard')} className="back-kasa-btn">⬅ Kasa Ekranına Dön</button>
                </div>
            </header>

            {/* ANA MENÜ MODÜLLERİ */}
            <div className="admin-content">
                <div className="admin-grid">
                    <div className="admin-card" onClick={() => navigate('/reports')}>
                        <div className="card-icon">📈</div>
                        <h4>Finans & Raporlar</h4>
                        <p>Günlük/Aylık ciro, en çok satanlar, iskonto analizleri.</p>
                    </div>

                    <div className="admin-card" onClick={() => navigate('/shift')}>
                        <div className="card-icon">🕒</div>
                        <h4>Vardiya (Shift)</h4>
                        <p>Kasa açılış/kapanış, personel mesai ve açık/fazla takibi.</p>
                    </div>

                    <div className="admin-card" onClick={() => navigate('/stock-count')}>
                        <div className="card-icon">📝</div>
                        <h4>Sayım</h4>
                        <p>Taslak açılır, kalem girilir ve onaya gönderilir.</p>
                    </div>

                    <div className="admin-card" onClick={() => navigate('/goods-receipt')}>
                        <div className="card-icon">📥</div>
                        <h4>Mal Kabul</h4>
                        <p>Gelen malın kaydı.</p>
                    </div>
                </div>

                <h3 className="module-title later">Yönetici Modülleri</h3>
                <div className="admin-grid">
                    <div className="admin-card" onClick={() => navigate('/stock-menu')}>
                        <div className="card-icon">📋</div>
                        <h4>Stok & Menü</h4>
                        <p>Ürün fiyatları, kategoriler, hammadde ve reçete yönetimi.</p>
                    </div>

                    <div className="admin-card" onClick={() => navigate('/personnel')}>
                        <div className="card-icon">👥</div>
                        <h4>Personel Yönetimi</h4>
                        <p>Yeni personel işe alımı, yetkilendirme ve PIN kodu yönetimi.</p>
                    </div>

                    <div className="admin-card" onClick={() => navigate('/branches')}>
                        <div className="card-icon">🏪</div>
                        <h4>Şubeler</h4>
                        <p>Firma şubelerini ekle, kodlarını ve durumlarını yönet.</p>
                    </div>

                    <div className="admin-card" onClick={() => navigate('/printer')}>
                        <div className="card-icon">🖨️</div>
                        <h4>Yazıcı</h4>
                        <p>USB veya ağ yazıcısı, test fişi.</p>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default AdminPanel;