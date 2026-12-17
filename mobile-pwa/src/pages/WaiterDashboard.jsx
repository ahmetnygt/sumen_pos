import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { io } from 'socket.io-client';
import api from '../services/api';
import { holdingReservation, todayKey } from '../utils/reservationWindow';
import BrandMark from '../components/BrandMark';
import TableBill, { TablePress } from '../components/TableBill';
import TableMerge from '../components/TableMerge';
import { readBrand } from '../utils/brand';
import './Dashboard.css'; // Kasa ile aynı masa tasarımını kullanıyoruz

function clock(value) {
    return new Date(value).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

function statusClass(status) {
    if (status === 'Geldi') return 'arrived';
    if (status === 'Gelmedi') return 'missed';
    if (status === 'İptal') return 'cancelled';
    return 'waiting';
}

function MenuIcon({ name }) {
    const common = {
        width: 20,
        height: 20,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true
    };
    if (name === 'calendar') {
        return (
            <svg {...common}>
                <rect x="4" y="5" width="16" height="15" rx="2" />
                <path d="M8 3v4M16 3v4M4 10h16" />
            </svg>
        );
    }
    if (name === 'clock') {
        return (
            <svg {...common}>
                <circle cx="12" cy="12" r="8" />
                <path d="M12 8v5l3 2" />
            </svg>
        );
    }
    if (name === 'history') {
        return (
            <svg {...common}>
                <path d="M4 12a8 8 0 1 0 2.2-5.5" />
                <path d="M4 4v4h4M12 8v5l3 2" />
            </svg>
        );
    }
    if (name === 'stock') {
        return (
            <svg {...common}>
                <path d="M8 6h8l1 3H7l1-3z" />
                <path d="M6 9h12v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V9z" />
                <path d="M10 13h4" />
            </svg>
        );
    }
    if (name === 'kitchen') {
        return (
            <svg {...common}>
                <path d="M6 10h12l-1 9H7l-1-9z" />
                <path d="M8 10V7a4 4 0 0 1 8 0v3" />
            </svg>
        );
    }
    if (name === 'receipt') {
        return (
            <svg {...common}>
                <path d="M7 3h10v18l-2.5-1.5L12 21l-2.5-1.5L7 21V3z" />
                <path d="M10 8h4M10 12h4" />
            </svg>
        );
    }
    return (
        <svg {...common}>
            <path d="M10 7V5a2 2 0 0 1 2-2h7v18h-7a2 2 0 0 1-2-2v-2" />
            <path d="M14 12H4m0 0 3-3m-3 3 3 3" />
        </svg>
    );
}

const WaiterDashboard = () => {
    const brand = readBrand();
    const [tables, setTables] = useState([]);
    const [reservations, setReservations] = useState([]);
    const [listOpen, setListOpen] = useState(false);
    const [menuMounted, setMenuMounted] = useState(false);
    const [menuShown, setMenuShown] = useState(false);
    const [tableWarn, setTableWarn] = useState(null);
    const [bill, setBill] = useState(null);
    const [moveFrom, setMoveFrom] = useState(null);
    const [moveNote, setMoveNote] = useState('');
    const [mergeFrom, setMergeFrom] = useState(null);
    const [mergeTarget, setMergeTarget] = useState(null);
    const [mergeNote, setMergeNote] = useState('');
    const [loading, setLoading] = useState(true);
    const navigate = useNavigate();
    const location = useLocation();
    const user = JSON.parse(localStorage.getItem('user'));
    const canCount = user?.role === 'Admin' || user?.role === 'Kasa' || user?.can_count_stock === true;

    useEffect(() => {
        const user = JSON.parse(localStorage.getItem('user'));
        if (user?.role === 'Mutfak') {
            navigate('/kitchen-dashboard'); // Eğer mutfakçıysa zorla mutfağa geri at
        }
    }, []);

    useEffect(() => {
        const moving = location.state?.moveFrom;
        const merging = location.state?.mergeFrom;
        if (!moving?.id && !merging?.id) return;
        if (moving?.id) {
            setMoveFrom(moving);
            setMoveNote('');
            setMergeFrom(null);
            setMergeTarget(null);
            setMergeNote('');
        } else {
            setMergeFrom(merging);
            setMergeTarget(null);
            setMergeNote('');
            setMoveFrom(null);
            setMoveNote('');
        }
        navigate('/waiter-dashboard', { replace: true, state: null });
    }, [location.state, navigate]);

    useEffect(() => {
        fetchTables();
        const token = localStorage.getItem('token');
        const socket = token
            ? io(api.defaults.baseURL.replace(/\/api\/?$/, ''), { auth: { token } })
            : null;
        socket?.on('updateTables', fetchTables);
        const interval = setInterval(fetchTables, 45000);
        return () => {
            clearInterval(interval);
            socket?.disconnect();
        };
    }, []);

    useEffect(() => {
        if (menuShown || !menuMounted) return undefined;
        const timer = setTimeout(() => setMenuMounted(false), 280);
        return () => clearTimeout(timer);
    }, [menuShown, menuMounted]);

    const openMenu = () => {
        setMenuMounted(true);
        requestAnimationFrame(() => requestAnimationFrame(() => setMenuShown(true)));
    };

    const closeMenu = () => setMenuShown(false);

    const fetchTables = async () => {
        try {
            const [tableRes, reservationRes] = await Promise.all([
                api.get('/tables'),
                api.get('/reservations', { params: { date: todayKey() } }).catch(() => ({ data: [] }))
            ]);
            setTables(tableRes.data);
            setReservations(Array.isArray(reservationRes.data) ? reservationRes.data : []);
        } catch (error) {
            console.error('Masalar çekilemedi:', error);
        } finally {
            setLoading(false);
        }
    };

    const tableTaken = (table) => table.status !== 'Boş' || table.joined_table_id;

    const placeMove = async (table) => {
        try {
            await api.post(`/orders/table/${moveFrom.id}/move`, { targetTableId: table.id });
            setMoveFrom(null);
            setMoveNote('');
            fetchTables();
        } catch (error) {
            setMoveNote(error.response?.data?.message || 'Masa taşınamadı.');
        }
    };

    const openTable = (table) => {
        if (mergeFrom) {
            if (table.id === mergeFrom.id) return;
            setMergeTarget(table);
            setMergeNote('');
            return;
        }
        if (moveFrom) {
            if (table.id === moveFrom.id) return;
            if (tableTaken(table)) {
                setMoveNote('Bu masa dolu.');
                return;
            }
            const movingHold = holdingReservation(reservations, table);
            if (movingHold) {
                setTableWarn({ table, reservation: movingHold, move: true });
                return;
            }
            placeMove(table);
            return;
        }
        const hold = holdingReservation(reservations, table);
        if (hold) {
            setTableWarn({ table, reservation: hold });
            return;
        }
        navigate(`/waiter-order/${table.id}`);
    };

    const peekTable = async (table, origin) => {
        setBill({ table, origin: origin || null, order: null, loading: true, error: '' });
        try {
            const res = await api.get(`/orders/table/${table.id}`);
            setBill(current => (current?.table?.id === table.id ? { ...current, table, order: res.data, loading: false, error: '' } : current));
        } catch (error) {
            setBill(current => (current?.table?.id === table.id ? { ...current, table, order: null, loading: false, error: 'Adisyon alınamadı.' } : current));
        }
    };

    const mark = async (row, status) => {
        await api.patch(`/reservations/${row.id}`, { status });
        await fetchTables();
        if (status === 'Geldi' && row.table_id) {
            setListOpen(false);
            navigate(`/waiter-order/${row.table_id}`);
        }
    };

    const handleLogout = () => {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        navigate('/');
    };

    if (loading) return <div className="loading-screen">Yükleniyor...</div>;

    return (
        <div className="dashboard-layout">
            <header className="dashboard-header">
                <div className="header-row">
                    <div className="header-left">
                        {brand ? <BrandMark brand={brand} /> : <h2>SÜMEN <span>POS</span></h2>}
                    </div>
                    <button type="button" className="menu-btn" aria-label="Menü" onClick={openMenu}>
                        <span /><span /><span />
                    </button>
                </div>
            </header>
            <main className={`dashboard-content ${moveFrom || mergeFrom ? 'selecting' : ''}`}>
                {moveFrom && (
                    <div className="move-bar">
                        <span>{moveFrom.name} nereye taşınsın?</span>
                        {moveNote && <em>{moveNote}</em>}
                        <button type="button" onClick={() => { setMoveFrom(null); setMoveNote(''); }}>Vazgeç</button>
                    </div>
                )}
                {mergeFrom && !mergeTarget && (
                    <div className="move-bar">
                        <span>{mergeFrom.name} ile hangisi birleşsin?</span>
                        {mergeNote && <em>{mergeNote}</em>}
                        <button type="button" onClick={() => { setMergeFrom(null); setMergeTarget(null); setMergeNote(''); }}>Vazgeç</button>
                    </div>
                )}
                <div className="table-grid">

                    <div
                        className="table-card fast-sale-card"
                        onClick={() => navigate('/waiter-order/fast')}
                    >
                        <div className="table-number">HIZLI SATIŞ</div>
                        <div className="table-status">Gel-al</div>
                    </div>

                    {/* Aşağısı mevcut masa listeleme (tables.map) kodu olarak devam edecek... */}
                    {tables.map(table => {
                        const hold = holdingReservation(reservations, table);
                        const tone = table.status !== 'Boş' ? 'occupied' : hold ? 'reserved' : 'empty';
                        return (
                            <TablePress
                                key={table.id}
                                className={`table-card ${tone}`}
                                onOpen={() => openTable(table)}
                                onPeek={(origin) => peekTable(table, origin)}
                            >
                                <div className="table-number">{table.name}</div>
                                <div className="table-status">
                                    {hold ? (
                                        <>
                                            <span className="table-hold-guest">{hold.guest_name}</span>
                                            <span className="table-hold-time">{clock(hold.starts_at)} · {hold.party_size} kişi</span>
                                        </>
                                    ) : (table.status === 'Boş' ? 'Boş' : 'Dolu')}
                                </div>
                                {table.status !== 'Boş' && table.total_amount > 0 && (
                                    <div className="table-amount">₺{parseFloat(table.total_amount).toFixed(2)}</div>
                                )}
                            </TablePress>
                        );
                    })}
                </div>
            </main>
            {menuMounted && (
                <div className={`waiter-menu${menuShown ? ' open' : ''}`} onClick={closeMenu}>
                    <div className="waiter-menu-panel" onClick={(event) => event.stopPropagation()}>
                        <div className="menu-staff">
                            {[[user?.name, user?.surname].filter(Boolean).join(' '), user?.branch_name].filter(Boolean).join(' · ')}
                        </div>
                        <button type="button" className="menu-item" onClick={() => { closeMenu(); setListOpen(true); }}>
                            <MenuIcon name="calendar" />
                            <span>Rezervasyonlar</span>
                        </button>
                        <button type="button" className="menu-item" onClick={() => navigate('/waiter-pending')}>
                            <MenuIcon name="clock" />
                            <span>Bekleyen siparişler</span>
                        </button>
                        <button type="button" className="menu-item" onClick={() => navigate('/waiter-history')}>
                            <MenuIcon name="history" />
                            <span>Geçmiş</span>
                        </button>
                        {canCount && (
                            <button type="button" className="menu-item" onClick={() => navigate('/stock-count')}>
                                <MenuIcon name="stock" />
                                <span>Stok Sayımı</span>
                            </button>
                        )}
                        {(user?.role === 'Admin' || user?.role === 'Kasa') && (
                            <button type="button" className="menu-item" onClick={() => navigate('/kitchen-dashboard')}>
                                <MenuIcon name="kitchen" />
                                <span>Mutfak</span>
                            </button>
                        )}
                        {user?.role === 'Admin' && (
                            <button type="button" className="menu-item" onClick={() => navigate('/goods-receipt')}>
                                <MenuIcon name="receipt" />
                                <span>Mal Kabul</span>
                            </button>
                        )}
                        <button type="button" className="menu-item menu-logout" onClick={handleLogout}>
                            <MenuIcon name="logout" />
                            <span>Çıkış</span>
                        </button>
                    </div>
                </div>
            )}
            {listOpen && (
                <div className="reserve-modal" onClick={() => setListOpen(false)}>
                    <div className="reserve-card reserve-sheet" onClick={(event) => event.stopPropagation()}>
                        <div className="reserve-head">
                            <div>
                                <h3>Rezervasyonlar</h3>
                                <p>{reservations.length} kayıt</p>
                            </div>
                            <button type="button" className="reserve-close" onClick={() => setListOpen(false)}>Kapat</button>
                        </div>
                        {reservations.length === 0 && <p className="reserve-empty">Bu günde rezervasyon yok.</p>}
                        {reservations.map(row => (
                            <article className="reserve-ticket" key={row.id}>
                                <div className="reserve-ticket-main">
                                    <strong>{clock(row.starts_at)}</strong>
                                    <span className="reserve-guest">{row.guest_name}</span>
                                    <span className="reserve-meta">
                                        {row.table_name} · {row.party_size} kişi{row.phone ? ` · ${row.phone}` : ''}
                                    </span>
                                    {row.note && <span className="reserve-note">{row.note}</span>}
                                </div>
                                <span className={`reserve-status ${statusClass(row.status)}`}>{row.status}</span>
                                {row.status === 'Bekliyor' && (
                                    <div className="reserve-actions">
                                        <button type="button" className="reserve-arrive" onClick={() => mark(row, 'Geldi')}>Geldi</button>
                                        <button type="button" className="reserve-miss" onClick={() => mark(row, 'Gelmedi')}>Gelmedi</button>
                                    </div>
                                )}
                            </article>
                        ))}
                    </div>
                </div>
            )}
            <TableBill
                bill={bill}
                onClose={() => setBill(null)}
                onMove={(table) => {
                    setBill(null);
                    setMergeFrom(null);
                    setMergeTarget(null);
                    setMergeNote('');
                    setMoveFrom({ id: table.id, name: table.name });
                    setMoveNote('');
                }}
                onMerge={(table) => {
                    setBill(null);
                    setMoveFrom(null);
                    setMoveNote('');
                    setMergeFrom({ id: table.id, name: table.name });
                    setMergeTarget(null);
                    setMergeNote('');
                }}
            />
            {mergeFrom && mergeTarget && (
                <TableMerge
                    source={mergeFrom}
                    picked={mergeTarget}
                    onClose={() => { setMergeFrom(null); setMergeTarget(null); setMergeNote(''); }}
                    onBack={() => setMergeTarget(null)}
                    onDone={() => { setMergeFrom(null); setMergeTarget(null); setMergeNote(''); fetchTables(); }}
                />
            )}
            {tableWarn && (
                <div className="table-warn" onClick={() => setTableWarn(null)}>
                    <div className="table-warn-card" onClick={(event) => event.stopPropagation()}>
                        <h3>{tableWarn.reservation.guest_name}</h3>
                        <p>{clock(tableWarn.reservation.starts_at)} · {tableWarn.reservation.party_size} kişi · {tableWarn.table.name}</p>
                        <p className="table-warn-ask">{tableWarn.move ? 'Hesap yine de bu masaya taşınsın mı?' : 'Masa yine de açılsın mı?'}</p>
                        <div className="table-warn-actions">
                            <button type="button" className="warn-ghost" onClick={() => setTableWarn(null)}>Vazgeç</button>
                            <button type="button" className="warn-open" onClick={() => {
                                const table = tableWarn.table;
                                const moving = tableWarn.move;
                                setTableWarn(null);
                                if (moving) placeMove(table);
                                else navigate(`/waiter-order/${table.id}`);
                            }}>{tableWarn.move ? 'Taşı' : 'Aç'}</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default WaiterDashboard;