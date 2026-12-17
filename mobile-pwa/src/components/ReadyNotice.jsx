import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { subscribePush } from '../utils/push';
import { bindReadyNotice } from '../utils/readyBus';
import { subscribeConnection } from '../utils/connectionBus';
import { flushQueue, subscribeQueue } from '../utils/offlineQueue';
import api from '../services/api';
import './ReadyNotice.css';

const seen = new Map();
const subscribedTokens = new Set();
const INSTALL_KEY = 'sumen-ios-install-hide';

function isIos() {
  const agent = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function isWaiterRoute(pathname) {
  return pathname === '/waiter-dashboard'
    || pathname === '/waiter-pending'
    || pathname === '/waiter-history'
    || pathname.startsWith('/waiter-order');
}

function showReadyNotice(data) {
  if (!data) return;
  const id = data.id || `${data.title}|${data.body}`;
  const now = Date.now();
  const prev = seen.get(id);
  if (prev && now - prev < 8000) return;
  seen.set(id, now);
  toast.custom(() => <ReadyCard data={data} />, { duration: 6500, position: 'top-center' });
}

bindReadyNotice(showReadyNotice);

function ReadyCard({ data }) {
  const items = Array.isArray(data.items) ? data.items : [];
  const bulk = data.type === 'bulk' || items.length > 1;
  const headline = bulk
    ? (data.title || `${items.length} ürün hazır`)
    : (items[0]?.name || data.title || 'Sipariş hazır');
  const names = items.map(item => (Number(item.quantity) > 1 ? `${item.name} ×${item.quantity}` : item.name)).join(', ');
  const detail = bulk
    ? [data.tableName, names].filter(Boolean).join(' · ')
    : [data.tableName, items[0]?.quantity ? `${items[0].quantity} adet` : null].filter(Boolean).join(' · ');

  return (
    <div className="ready-toast" role="status">
      <span className="ready-toast-label">{data.label || 'Servise hazır'}</span>
      <strong>{headline}</strong>
      {detail ? <span className="ready-toast-detail">{detail}</span> : null}
    </div>
  );
}

export function PwaBanners() {
  const location = useLocation();
  const [installHidden, setInstallHidden] = useState(() => sessionStorage.getItem(INSTALL_KEY) === '1');
  const [permission, setPermission] = useState(() => (
    'Notification' in window ? Notification.permission : 'unsupported'
  ));
  const [hint, setHint] = useState('');
  const [busy, setBusy] = useState(false);
  const loggedIn = Boolean(localStorage.getItem('token'));
  const [link, setLink] = useState({ offline: typeof navigator !== 'undefined' && !navigator.onLine, socketDown: false });
  const [queued, setQueued] = useState(0);
  const [sending, setSending] = useState(false);
  const showInstall = isIos() && !isStandalone() && !installHidden;
  const showNotify = loggedIn && isWaiterRoute(location.pathname) && permission !== 'granted' && permission !== 'unsupported';
  const stackRef = useCallback((node) => {
    if (!node) return undefined;
    const update = () => {
      const bottom = node.getBoundingClientRect().bottom;
      document.documentElement.style.setProperty('--pwa-banner-offset', `${Math.ceil(bottom + 8)}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty('--pwa-banner-offset');
    };
  }, []);

  useEffect(() => subscribeConnection(setLink), []);
  useEffect(() => subscribeQueue(setQueued), []);
  useEffect(() => {
    const onOnline = () => {
      if (localStorage.getItem('token')) flushQueue(api);
    };
    window.addEventListener('online', onOnline);
    if (navigator.onLine && localStorage.getItem('token')) flushQueue(api);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token || !('Notification' in window) || Notification.permission !== 'granted') return;
    if (subscribedTokens.has(token)) return;
    subscribedTokens.add(token);
    subscribePush().catch(() => { subscribedTokens.delete(token); });
  }, [location.pathname]);

  const dismissInstall = () => {
    sessionStorage.setItem(INSTALL_KEY, '1');
    setInstallHidden(true);
  };

  const enableNotifications = async () => {
    setHint('');
    if (isIos() && !isStandalone()) {
      setHint('Bildirim izni için önce uygulamayı ana ekrana ekleyip oradan aç.');
      return;
    }
    setBusy(true);
    try {
      const next = await Notification.requestPermission();
      setPermission(next);
      if (next !== 'granted') {
        setHint('Bildirim izni kapalı. Açmak için tarayıcı ayarlarından bu siteye izin ver.');
        return;
      }
      await subscribePush();
    } catch (error) {
      setHint(error.response?.data?.message || error.message || 'Bildirimler açılamadı.');
    } finally {
      setBusy(false);
    }
  };

  const showLink = link.offline || link.socketDown || queued > 0;
  const retry = async () => {
    setSending(true);
    try { await flushQueue(api); } finally { setSending(false); }
  };

  if (!showInstall && !showNotify && !showLink) return null;

  return (
    <div className="pwa-banner-stack" ref={stackRef}>
      {showLink && (
        <section className="pwa-banner">
          <span className="pwa-banner-label">{link.offline ? 'Çevrimdışı' : link.socketDown ? 'Bağlantı koptu' : 'Bekleyen sipariş'}</span>
          <p>
            {link.offline
              ? 'İnternet yok. Yeni siparişler sıraya alınır.'
              : link.socketDown
                ? 'Sunucu bağlantısı koptu.'
                : `${queued} sipariş gönderilmeyi bekliyor.`}
          </p>
          {queued > 0 && (
            <div className="pwa-banner-actions">
              <button type="button" className="pwa-banner-primary" onClick={retry} disabled={sending}>
                {sending ? 'Gönderiliyor…' : `Tekrar Gönder (${queued})`}
              </button>
            </div>
          )}
        </section>
      )}
      {showInstall && (
        <section className="pwa-banner">
          <span className="pwa-banner-label">Ana ekrana ekle</span>
          <p>Safari’de Paylaş düğmesine, ardından Ana Ekrana Ekle’ye bas. Uygulama tam ekran açılır.</p>
          <div className="pwa-banner-actions">
            <button type="button" className="pwa-banner-ghost" onClick={dismissInstall}>Kapat</button>
          </div>
        </section>
      )}
      {showNotify && (
        <section className="pwa-banner">
          <span className="pwa-banner-label">Bildirimler</span>
          <p>{hint || 'Siparişin hazır olunca telefon kilitliyken de haber verir.'}</p>
          <div className="pwa-banner-actions">
            <button type="button" className="pwa-banner-primary" onClick={enableNotifications} disabled={busy}>
              {busy ? 'Açılıyor…' : 'Bildirimleri aç'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
