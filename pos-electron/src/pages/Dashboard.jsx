import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { io } from 'socket.io-client';
import api from '../services/api';
import LiveDashboard from '../components/LiveDashboard';
import FloorPlan from '../components/FloorPlan';
import ReservationSide from '../components/ReservationPanel';
import { placeTables } from '../utils/tableLayout';
import { holdingReservation, reservationLabel, todayKey } from '../utils/reservationWindow';
import TableBill, { TablePress } from '../components/TableBill';
import TableMerge from '../components/TableMerge';
import FastSaleDesk from '../components/FastSaleDesk';
import BrandMark from '../components/BrandMark';
import { readBrand } from '../utils/brand';
import { watchSocket } from '../utils/connectionBus';
import './Dashboard.css';

const Dashboard = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const [user, setUser] = useState(null);
    const brand = readBrand();
    const [tables, setTables] = useState([]);
    const [decorations, setDecorations] = useState([]);
    const [salons, setSalons] = useState([]);
    const [salonId, setSalonId] = useState(() => {
        const stored = parseInt(localStorage.getItem('sumen-salon-id'), 10);
        return Number.isInteger(stored) ? stored : null;
    });
    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState('tables');
    const [liveStats, setLiveStats] = useState({ dailyRevenue: 0, activeTables: 0 });
    const [tableView, setTableView] = useState(() => localStorage.getItem('sumen-table-view') === 'plan' ? 'plan' : 'list');
    const [reservations, setReservations] = useState([]);
    const [sideView, setSideView] = useState('flow');
    const [tableWarn, setTableWarn] = useState(null);
    const [bill, setBill] = useState(null);
    const [moveFrom, setMoveFrom] = useState(null);
    const [moveNote, setMoveNote] = useState('');
    const [mergeFrom, setMergeFrom] = useState(null);
    const [mergeTarget, setMergeTarget] = useState(null);
    const [mergeNote, setMergeNote] = useState('');
    const [pickingTable, setPickingTable] = useState(false);
    const [tableChoice, setTableChoice] = useState(null);

    useEffect(() => {
        const storedUser = localStorage.getItem('user');
        if (!storedUser) { navigate('/'); return; }
        setUser(JSON.parse(storedUser));
        fetchData();
    }, [navigate]);

    useEffect(() => {
        const moving = location.state?.moveFrom;
        const merging = location.state?.mergeFrom;
        if (!moving?.id && !merging?.id) return;
        setPickingTable(false);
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
        setActiveTab('tables');
        navigate('/dashboard', { replace: true, state: null });
    }, [location.state, navigate]);

    useEffect(() => {
        const token = localStorage.getItem('token');
        if (!token) return undefined;
        const socket = io(api.defaults.baseURL.replace(/\/api\/?$/, ''), { auth: { token } });
        const stopWatch = watchSocket(socket);
        socket.on('updateTables', fetchData);
        return () => {
            stopWatch();
            socket.disconnect();
        };
    }, []);

    const fetchData = async () => {
        try {
            const [tableRes, decorRes, salonRes, shiftRes, reservationRes] = await Promise.all([
                api.get('/tables'),
                api.get('/tables/decorations').catch(() => ({ data: [] })),
                api.get('/tables/salons').catch(() => ({ data: [] })),
                api.get('/shifts/current').catch(() => ({ data: { revenue: 0 } })),
                api.get('/reservations', { params: { date: todayKey() } }).catch(() => ({ data: [] }))
            ]);
            setTables(tableRes.data);
            setReservations(Array.isArray(reservationRes.data) ? reservationRes.data : []);
            setDecorations(Array.isArray(decorRes.data) ? decorRes.data : []);
            setSalons(Array.isArray(salonRes.data) ? salonRes.data : []);
            const active = tableRes.data.filter(t => t.status === 'Dolu').length;
            setLiveStats({ activeTables: active, dailyRevenue: Number(shiftRes.data.revenue) || 0 });
        } catch (error) {
            console.error('Veriler çekilirken hata:', error);
        } finally {
            setLoading(false);
        }
    };

    const handleLogout = () => {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        navigate('/');
    };

    const activeSalonId = salons.some(salon => salon.id === salonId) ? salonId : salons[0]?.id;
    const chooseSalon = (id) => {
        setSalonId(id);
        localStorage.setItem('sumen-salon-id', String(id));
    };
    const salonTables = tables.filter(table => table.salon_id === activeSalonId);
    const salonDecor = decorations.filter(item => item.salon_id === activeSalonId);
    const tableTaken = (table) => table.status !== 'Boş' || table.joined_table_id;

    const placeMove = async (table) => {
        try {
            await api.post(`/orders/table/${moveFrom.id}/move`, { targetTableId: table.id });
            setMoveFrom(null);
            setMoveNote('');
            fetchData();
        } catch (error) {
            setMoveNote(error.response?.data?.message || 'Masa taşınamadı.');
        }
    };

    const finishTablePick = (choice) => {
        setPickingTable(false);
        setTableChoice({ ...choice, token: Date.now() });
        setSideView('reservations');
        setActiveTab('tables');
    };

    const openTable = (table) => {
        if (pickingTable) {
            finishTablePick({ id: table.id, name: table.name });
            return;
        }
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
        navigate(`/order/${table.id}`);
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

    return (
        <div className="dashboard-layout">
            <header className="dashboard-header">
                <div className="logo-area">{brand ? <BrandMark brand={brand} /> : 'SÜMEN POS'}</div>

                <div className="tab-container">
                    <button className={`tab-btn ${activeTab === 'tables' ? 'active' : ''}`} onClick={() => setActiveTab('tables')}>
                        MASALAR
                    </button>
                    <button className={`tab-btn ${activeTab === 'fast-sale' ? 'active' : ''}`} onClick={() => setActiveTab('fast-sale')}>
                        HIZLI SATIŞ
                    </button>
                </div>

                <div className="user-area">
                    <button className="shift-chip" onClick={() => navigate('/shift')}>
                        Vardiya {Number(liveStats.dailyRevenue || 0).toFixed(2)} ₺
                    </button>
                    {user?.company_name && (
                        <span className="admin-badge" style={{ marginRight: 12 }}>
                            {user.company_name}{user.branch_name ? ` · ${user.branch_name}` : ''}
                        </span>
                    )}
                    <button onClick={() => navigate('/printer')} className="admin-btn">YAZICI</button>
                    {user?.role === 'Admin' && <button onClick={() => navigate('/admin')} className="admin-btn">MENÜ</button>}
                    <button onClick={handleLogout} className="logout-btn">Çıkış</button>
                </div>
            </header>

            <div className="dashboard-body-container">
                {activeTab === 'tables' ? (
                    <>
                        <main className={`dashboard-main ${tableView === 'plan' ? 'dashboard-main-plan' : ''} ${moveFrom || mergeFrom || pickingTable ? 'selecting' : ''}`}>
                            {salons.length > 0 && (
                                <div className="salon-tabs">
                                    {salons.map(salon => (
                                        <button
                                            type="button"
                                            key={salon.id}
                                            className={salon.id === activeSalonId ? 'active' : ''}
                                            onClick={() => chooseSalon(salon.id)}
                                        >{salon.name}</button>
                                    ))}
                                </div>
                            )}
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
                            {pickingTable && (
                                <div className="move-bar">
                                    <span>Rezervasyon için masa seçin</span>
                                    <button type="button" onClick={() => finishTablePick({ id: null, name: '' })}>Masasız</button>
                                    <button type="button" onClick={() => finishTablePick({ keep: true })}>Vazgeç</button>
                                </div>
                            )}
                            <div className="table-view-switch">
                                <button type="button" className={tableView === 'list' ? 'active' : ''} onClick={() => { setTableView('list'); localStorage.setItem('sumen-table-view', 'list'); }}>Liste</button>
                                <button type="button" className={tableView === 'plan' ? 'active' : ''} onClick={() => { setTableView('plan'); localStorage.setItem('sumen-table-view', 'plan'); }}>Plan</button>
                            </div>
                            <div className="dashboard-main-scroll">
                                {tableView === 'list' ? (
                                    <div className="table-grid">
                                        {salonTables.map(table => {
                                            const hold = holdingReservation(reservations, table);
                                            const tone = table.status !== 'Boş' ? 'table-danger' : hold ? 'table-reserved' : 'table-success';
                                            return (
                                                <TablePress key={table.id} className={`table-card ${tone}`} onOpen={() => openTable(table)} onPeek={(origin) => peekTable(table, origin)}>
                                                    <h3>{table.name}</h3>
                                                    <p className={hold ? 'table-hold' : ''}>{hold ? reservationLabel(hold) : table.status}</p>
                                                </TablePress>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <FloorPlan
                                        tables={placeTables(salonTables).map(table => ({
                                            ...table,
                                            hold: holdingReservation(reservations, table)
                                        }))}
                                        decorations={salonDecor}
                                        onOpen={openTable}
                                        onPeek={peekTable}
                                    />
                                )}
                            </div>
                        </main>
                        <aside className="dashboard-sidebar">
                            <LiveDashboard view={sideView} onView={setSideView}>
                                <ReservationSide
                                    tableChoice={tableChoice}
                                    onPickTable={() => {
                                        setMoveFrom(null);
                                        setMoveNote('');
                                        setMergeFrom(null);
                                        setMergeTarget(null);
                                        setMergeNote('');
                                        setPickingTable(true);
                                        setActiveTab('tables');
                                    }}
                                    onChanged={fetchData}
                                    onArrive={(row) => { if (row.table_id) navigate(`/order/${row.table_id}`); }}
                                />
                            </LiveDashboard>
                        </aside>
                    </>
                ) : (
                    <FastSaleDesk />
                )}
            </div>
            <TableBill
                bill={bill}
                onClose={() => setBill(null)}
                onMove={(table) => {
                    setBill(null);
                    setPickingTable(false);
                    setMergeFrom(null);
                    setMergeTarget(null);
                    setMergeNote('');
                    setMoveFrom({ id: table.id, name: table.name });
                    setMoveNote('');
                    setActiveTab('tables');
                }}
                onMerge={(table) => {
                    setBill(null);
                    setPickingTable(false);
                    setMoveFrom(null);
                    setMoveNote('');
                    setMergeFrom({ id: table.id, name: table.name });
                    setMergeTarget(null);
                    setMergeNote('');
                    setActiveTab('tables');
                }}
            />
            {mergeFrom && mergeTarget && (
                <TableMerge
                    source={mergeFrom}
                    picked={mergeTarget}
                    onClose={() => { setMergeFrom(null); setMergeTarget(null); setMergeNote(''); }}
                    onBack={() => setMergeTarget(null)}
                    onDone={() => { setMergeFrom(null); setMergeTarget(null); setMergeNote(''); fetchData(); }}
                />
            )}
            {tableWarn && (
                <div className="res-modal" onClick={() => setTableWarn(null)}>
                    <div className="res-card res-warn" onClick={(event) => event.stopPropagation()}>
                        <h3>{reservationLabel(tableWarn.reservation)} için ayrılmış.</h3>
                        <p>{tableWarn.move ? 'Hesap yine de bu masaya taşınsın mı?' : 'Masa yine de açılsın mı?'}</p>
                        <div className="res-form-actions">
                            <button type="button" className="res-ghost" onClick={() => setTableWarn(null)}>Vazgeç</button>
                            <button type="button" className="res-add" onClick={() => {
                                const table = tableWarn.table;
                                const moving = tableWarn.move;
                                setTableWarn(null);
                                if (moving) placeMove(table);
                                else navigate(`/order/${table.id}`);
                            }}>{tableWarn.move ? 'Taşı' : 'Aç'}</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Dashboard;