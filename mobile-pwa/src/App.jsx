import { useEffect, useRef } from 'react';
import { HashRouter as Router, Routes, Route, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { io } from 'socket.io-client';
import api from './services/api';
import { applyBrand, readBrand, refreshBrand } from './utils/brand';
import { PwaBanners } from './components/ReadyNotice';
import { showReadyNotice } from './utils/readyBus';
import { markSocket } from './utils/connectionBus';
import { flushQueue } from './utils/offlineQueue';

// Sayfalarımızı içe aktarıyoruz (Bunları pos-electron'dan kopyalayıp pages klasörüne atacaksın)
import Login from './pages/Login';
import WaiterDashboard from './pages/WaiterDashboard';
import WaiterOrder from './pages/WaiterOrder';
import WaiterPending from './pages/WaiterPending';
import WaiterHistory from './pages/WaiterHistory';
import KitchenDashboard from './pages/KitchenDashboard';
import StockCount from './pages/StockCount';
import GoodsReceipt from './pages/GoodsReceipt';

function SocketBridge() {
  const location = useLocation();
  const socketRef = useRef(null);
  const tokenRef = useRef(null);

  useEffect(() => {
    return () => {
      socketRef.current?.disconnect();
      socketRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const onMessage = (event) => {
      if (event.data?.type === 'orderReadyToServe') showReadyNotice(event.data.payload);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      tokenRef.current = null;
      markSocket('idle');
      return;
    }
    if (socketRef.current && tokenRef.current === token) return;

    socketRef.current?.disconnect();
    tokenRef.current = token;
    const backendUrl = api.defaults.baseURL.replace(/\/api\/?$/, '');
    const socket = io(backendUrl, { auth: { token } });
    socketRef.current = socket;
    socket.on('connect', () => {
      markSocket('up');
      flushQueue(api);
    });
    socket.on('disconnect', () => markSocket('down'));
    socket.on('connect_error', () => markSocket('down'));

    socket.on('orderReadyToServe', showReadyNotice);
  }, [location.pathname]);

  return null;
}

function App() {
  useEffect(() => {
    applyBrand(readBrand());
    refreshBrand(api).then(brand => {
      document.title = brand?.name ? `${brand.name} POS` : 'Sümen POS';
    });
  }, []);

  return (
    <>
      <Toaster containerClassName="ready-toaster" />
      <Router>
        <PwaBanners />
        <SocketBridge />
        <Routes>
          {/* Garson önce Login ekranına düşer */}
          <Route path="/" element={<Login />} />

          {/* Başarılı girişte Masalar ekranına gider */}
          <Route path="/waiter-dashboard" element={<WaiterDashboard />} />
          <Route path="/waiter-pending" element={<WaiterPending />} />
          <Route path="/waiter-history" element={<WaiterHistory />} />

          {/* Masaya tıklayınca Sipariş ekranına gider */}
          <Route path="/waiter-order/:tableId" element={<WaiterOrder />} />

          <Route path="/kitchen-dashboard" element={<KitchenDashboard />} />
          <Route path="/stock-count" element={<StockCount />} />
          <Route path="/goods-receipt" element={<GoodsReceipt />} />
        </Routes>
      </Router>
    </>
  );
}

export default App