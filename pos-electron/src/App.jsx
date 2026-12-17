import React, { useEffect } from 'react';
import { HashRouter as Router, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import api from './services/api';
import { applyBrand, readBrand, refreshBrand } from './utils/brand';

import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Order from './pages/Order';
import AdminPanel from './pages/AdminPanel';
import StockMenu from './pages/StockMenu';
import StockCountPage from './pages/StockCountPage';
import GoodsReceipt from './pages/GoodsReceipt';
import Personnel from './pages/Personnel';
import Reports from './pages/Reports';
import SuperAdmin from './pages/SuperAdmin';
import Branches from './pages/Branches';
import Shift from './pages/Shift';
import PrinterSettings from './pages/PrinterSettings';
import ConnectionBar from './components/ConnectionBar';

function CashierGate() {
  useEffect(() => {
    applyBrand(readBrand());
    let gone = false;
    refreshBrand(api).then(brand => {
      if (gone) return;
      const onSystem = window.location.hash.includes('/super-admin');
      if (onSystem) applyBrand(null);
      document.title = !onSystem && brand?.name ? `${brand.name} POS` : 'Sümen POS';
    });
    return () => { gone = true; };
  }, []);

  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (location.pathname === '/super-admin') {
      applyBrand(null);
      document.title = 'Sümen POS';
    } else {
      const brand = readBrand();
      applyBrand(brand);
      document.title = brand?.name ? `${brand.name} POS` : 'Sümen POS';
    }
  }, [location.pathname]);

  useEffect(() => {
    if (location.pathname === '/') return;
    let user = null;
    try { user = JSON.parse(localStorage.getItem('user') || 'null'); } catch (error) { user = null; }
    const role = user?.role;
    if (role === 'SuperAdmin') {
      if (location.pathname !== '/super-admin') navigate('/super-admin');
      return;
    }
    if (role !== 'Admin' && role !== 'Kasa') {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      navigate('/');
    }
  }, [location.pathname, navigate]);

  const printing = location.pathname !== '/' && location.pathname !== '/super-admin';

  useEffect(() => {
    if (!printing || !window.electronAPI?.printStationSlip) return undefined;
    const token = localStorage.getItem('token');
    if (!token) return undefined;
    let stopped = false;
    let running = false;
    let again = false;
    const socket = io(api.defaults.baseURL.replace(/\/api\/?$/, ''), { auth: { token } });

    const drain = async () => {
      if (stopped) return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          if (stopped) break;
          const response = await api.post('/prints/claim');
          const jobs = Array.isArray(response.data?.jobs) ? response.data.jobs : [];
          for (const job of jobs) {
            let result = { success: false, message: 'Fiş basılamadı' };
            try {
              result = await window.electronAPI.printStationSlip(job);
            } catch (error) {
              result = { success: false, message: error?.message || 'Fiş basılamadı' };
            }
            if (result?.success) await api.post('/prints/done', { ids: [job.id] });
            else await api.post('/prints/fail', { ids: [job.id], error: result?.message || 'Fiş basılamadı' });
          }
        } while (again && !stopped);
      } catch (error) {
        /* yazıcı kapalıysa kuyruk sunucuda kalır */
      } finally {
        running = false;
      }
    };

    socket.on('stationPrint', drain);
    const timer = setInterval(drain, 15000);
    drain();
    return () => {
      stopped = true;
      clearInterval(timer);
      socket.disconnect();
    };
  }, [printing]);

  return (
      <>
      <ConnectionBar />
      <div className="connection-shell">
      <Routes>
        <Route path="/" element={<Login />} />

        {/* KASA VE ADMİN ROTALARI */}
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/order/:tableId" element={<Order />} />
        <Route path="/admin" element={<AdminPanel />} />
        <Route path="/stock-menu" element={<StockMenu />} />
        <Route path="/stock-count" element={<StockCountPage />} />
        <Route path="/goods-receipt" element={<GoodsReceipt />} />
        <Route path="/personnel" element={<Personnel />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/super-admin" element={<SuperAdmin />} />
        <Route path="/branches" element={<Branches />} />
        <Route path="/shift" element={<Shift />} />
        <Route path="/printer" element={<PrinterSettings />} />
      </Routes>
      </div>
      </>
  );
}

function App() {
  return (
    <Router>
      <CashierGate />
    </Router>
  );
}

export default App;