const pushService = require('../services/pushService');

exports.publicKey = (req, res) => {
    const config = pushService.vapidConfig();
    if (!config) return res.status(503).json({ message: 'Bildirim anahtarı yapılandırılmadı.' });
    res.status(200).json({ publicKey: config.publicKey });
};

exports.subscribe = async (req, res) => {
    try {
        await pushService.saveSubscription(req.user.id, req.body);
        res.status(201).json({ ok: true });
    } catch (error) {
        console.error('Bildirim aboneliği kaydedilemedi:', error);
        res.status(error.status || 500).json({ message: error.message || 'Abonelik kaydedilemedi.' });
    }
};

exports.unsubscribe = async (req, res) => {
    try {
        await pushService.removeSubscription(req.user.id, req.body?.endpoint);
        res.status(200).json({ ok: true });
    } catch (error) {
        console.error('Bildirim aboneliği silinemedi:', error);
        res.status(500).json({ message: 'Abonelik silinemedi.' });
    }
};
