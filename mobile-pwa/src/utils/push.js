import api from '../services/api'

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const output = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i)
  return output
}

export async function subscribePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('Bu tarayıcı kilit ekranı bildirimini desteklemiyor.')
  }
  const ready = navigator.serviceWorker.ready
  const registration = await Promise.race([
    ready,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Bildirim servisi hazır değil. Uygulamayı ana ekrandan açıp tekrar deneyin.')), 4000)
    })
  ])
  const { data } = await api.get('/push/public-key')
  let subscription = await registration.pushManager.getSubscription()
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(data.publicKey)
    })
  }
  await api.post('/push/subscribe', subscription.toJSON())
  return subscription
}
