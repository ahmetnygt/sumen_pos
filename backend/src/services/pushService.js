const crypto = require('crypto');
const webpush = require('web-push');
const { PushSubscription } = require('../models');

let configured = false;

function vapidConfig() {
    const publicKey = process.env.VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    const subject = process.env.VAPID_SUBJECT || 'mailto:noreply@sumen.local';
    if (!publicKey || !privateKey) return null;
    return { publicKey, privateKey, subject };
}

function warnIfPushDisabled() {
    if (!vapidConfig()) {
        console.warn('VAPID anahtarları yok. Kilit ekranı bildirimi kapalı. backend/.env içine VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY ve VAPID_SUBJECT ekleyin.');
    }
}

function vapidReady() {
    const config = vapidConfig();
    if (!config) return false;
    if (!configured) {
        webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
        configured = true;
    }
    return true;
}

function endpointHash(endpoint) {
    return crypto.createHash('sha256').update(endpoint).digest('hex');
}

async function saveSubscription(userId, subscription) {
    const endpoint = subscription?.endpoint;
    const p256dh = subscription?.keys?.p256dh;
    const auth = subscription?.keys?.auth;
    if (!endpoint || !p256dh || !auth) {
        const error = new Error('Abonelik eksik.');
        error.status = 400;
        throw error;
    }
    const hash = endpointHash(endpoint);
    const existing = await PushSubscription.findOne({ where: { endpoint_hash: hash } });
    if (existing) {
        await existing.update({ user_id: userId, endpoint, p256dh, auth });
        return existing;
    }
    return PushSubscription.create({
        user_id: userId,
        endpoint,
        endpoint_hash: hash,
        p256dh,
        auth
    });
}

async function removeSubscription(userId, endpoint) {
    if (!endpoint) return;
    await PushSubscription.destroy({
        where: { user_id: userId, endpoint_hash: endpointHash(endpoint) }
    });
}

async function sendPush(userId, payload) {
    if (!vapidReady() || !userId) return;
    const subs = await PushSubscription.findAll({ where: { user_id: userId } });
    const body = JSON.stringify(payload);
    await Promise.all(subs.map(async (sub) => {
        try {
            await webpush.sendNotification({
                endpoint: sub.endpoint,
                keys: { p256dh: sub.p256dh, auth: sub.auth }
            }, body);
        } catch (error) {
            if (error.statusCode === 404 || error.statusCode === 410) {
                await sub.destroy();
                return;
            }
            console.error('Push gönderilemedi:', error.statusCode || error.message);
        }
    }));
}

module.exports = {
    warnIfPushDisabled,
    vapidConfig,
    saveSubscription,
    removeSubscription,
    sendPush
};
