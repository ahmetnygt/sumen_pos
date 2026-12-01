const jwt = require('jsonwebtoken');
const { User } = require('../models');
require('dotenv').config();

function deny(status, message) {
    const error = new Error(message);
    error.status = status;
    return error;
}

async function loadStockCounter(req) {
    if (!req.user?.id || !req.user.company_id || !req.user.branch_id) {
        throw deny(403, 'Bu işlem için bir şube seçmelisiniz.');
    }
    const user = await User.findByPk(req.user.id);
    if (!user || Number(user.company_id) !== Number(req.user.company_id)) {
        throw deny(403, 'Erişim reddedildi.');
    }
    if (user.role !== 'Admin' && Number(user.branch_id) !== Number(req.user.branch_id)) {
        throw deny(403, 'Bu şubede sayım yapamazsınız.');
    }
    const flagged = user.can_count_stock === true || user.can_count_stock === 1;
    const allowed = user.role === 'Admin' || user.role === 'Kasa'
        || ((user.role === 'Garson' || user.role === 'Mutfak') && flagged);
    if (!allowed) throw deny(403, 'Stok sayımı için yetkiniz yok.');
    return user;
}

async function loadStockAdmin(req) {
    const user = await loadStockCounter(req);
    if (user.role !== 'Admin') throw deny(403, 'Bu işlem yalnız yöneticiye açıktır.');
    return user;
}

exports.loadStockCounter = loadStockCounter;
exports.loadStockAdmin = loadStockAdmin;

exports.verifyToken = (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ message: 'Erişim reddedildi. Sisteme giriş yapmadınız (Token yok).' });
    }

    const token = authHeader.split(' ')[1];

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.user = decoded;
        next();
    } catch (err) {
        return res.status(401).json({ message: 'Oturum süresi doldu. Tekrar giriş yapın.' });
    }
};

exports.authorizeRoles = (...allowedRoles) => {
    return (req, res, next) => {
        if (!req.user || !allowedRoles.includes(req.user.role)) {
            return res.status(403).json({ message: `Erişim reddedildi. Bu işlem için ${allowedRoles.join(' veya ')} yetkisine sahip olmalısınız.` });
        }
        next();
    };
};

exports.requireBranch = (req, res, next) => {
    if (!req.user || !req.user.branch_id || req.user.pending) {
        return res.status(403).json({ message: 'Bu işlem için bir şube seçmelisiniz.' });
    }
    next();
};

exports.requireStockCountAccess = async (req, res, next) => {
    try {
        req.stockUser = await loadStockCounter(req);
        next();
    } catch (error) {
        res.status(error.status || 403).json({ message: error.message });
    }
};

exports.requireStockAdmin = async (req, res, next) => {
    try {
        req.stockUser = await loadStockAdmin(req);
        next();
    } catch (error) {
        res.status(error.status || 403).json({ message: error.message });
    }
};

exports.requireCompany = (req, res, next) => {
    if (!req.user || !req.user.company_id || req.user.pending) {
        return res.status(403).json({ message: 'Bu işlem için firma bağlamı gerekli.' });
    }
    next();
};
