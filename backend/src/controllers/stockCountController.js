const stockCountService = require('../services/stockCountService');
const { loadStockCounter, loadStockAdmin } = require('../middlewares/authMiddleware');
const { emitBranch } = require('../utils/realtime');

function send(res, error) {
    const status = error.status || 500;
    if (status >= 500) console.error('Sayım hatası:', error);
    res.status(status).json({ message: error.message || 'Sayım işlemi başarısız.' });
}

exports.active = async (req, res) => {
    try {
        const user = await loadStockCounter(req);
        const payload = await stockCountService.getActive(req.user.branch_id, req.user.company_id, user, req.query);
        res.status(200).json(payload);
    } catch (error) { send(res, error); }
};

exports.create = async (req, res) => {
    try {
        const user = await loadStockCounter(req);
        const count = await stockCountService.startCount(req.user.branch_id, user, req.body);
        res.status(201).json(count);
    } catch (error) { send(res, error); }
};

exports.saveItem = async (req, res) => {
    try {
        const user = await loadStockCounter(req);
        const payload = await stockCountService.saveItem(
            req.params.id,
            req.user.branch_id,
            req.user.company_id,
            user,
            req.body,
            req.query
        );
        res.status(200).json(payload);
    } catch (error) { send(res, error); }
};

exports.removeItem = async (req, res) => {
    try {
        const user = await loadStockCounter(req);
        await stockCountService.removeItem(req.params.id, req.params.ingredientId, req.user.branch_id, user);
        res.status(200).json({ message: 'Kalem sayımdan çıkarıldı.' });
    } catch (error) { send(res, error); }
};

exports.submit = async (req, res) => {
    try {
        await loadStockCounter(req);
        const count = await stockCountService.submitCount(req.params.id, req.user.branch_id);
        emitBranch(req, 'updateDashboard');
        res.status(200).json(count);
    } catch (error) { send(res, error); }
};

exports.list = async (req, res) => {
    try {
        await loadStockAdmin(req);
        const counts = await stockCountService.listCounts(req.user.branch_id);
        res.status(200).json(counts);
    } catch (error) { send(res, error); }
};

exports.review = async (req, res) => {
    try {
        await loadStockAdmin(req);
        const payload = await stockCountService.reviewCount(req.params.id, req.user.branch_id);
        res.status(200).json(payload);
    } catch (error) { send(res, error); }
};

exports.reopen = async (req, res) => {
    try {
        await loadStockAdmin(req);
        const count = await stockCountService.reopenCount(req.params.id, req.user.branch_id);
        res.status(200).json(count);
    } catch (error) { send(res, error); }
};

exports.cancel = async (req, res) => {
    try {
        await loadStockAdmin(req);
        const count = await stockCountService.cancelCount(req.params.id, req.user.branch_id);
        res.status(200).json(count);
    } catch (error) { send(res, error); }
};

exports.approve = async (req, res) => {
    try {
        const user = await loadStockAdmin(req);
        const payload = await stockCountService.approveCount(req.params.id, req.user.branch_id, user);
        emitBranch(req, 'updateTables');
        emitBranch(req, 'updateDashboard');
        res.status(200).json(payload);
    } catch (error) { send(res, error); }
};
