const goodsReceiptService = require('../services/goodsReceiptService');
const { loadStockAdmin } = require('../middlewares/authMiddleware');

function send(res, error) {
    const status = error.status || 500;
    if (status >= 500) console.error('Mal kabul hatası:', error);
    res.status(status).json({ message: error.message || 'Mal kabul işlemi başarısız.' });
}

exports.list = async (req, res) => {
    try {
        await loadStockAdmin(req);
        const rows = await goodsReceiptService.listReceipts(req.user.branch_id);
        res.status(200).json(rows);
    } catch (error) { send(res, error); }
};

exports.getOne = async (req, res) => {
    try {
        await loadStockAdmin(req);
        const receipt = await goodsReceiptService.getReceipt(req.params.id, req.user.branch_id);
        res.status(200).json(receipt);
    } catch (error) { send(res, error); }
};

exports.create = async (req, res) => {
    try {
        const user = await loadStockAdmin(req);
        const receipt = await goodsReceiptService.createReceipt(
            req.user.branch_id,
            user.id,
            req.user.company_id,
            req.body
        );
        res.status(201).json(receipt);
    } catch (error) { send(res, error); }
};

exports.update = async (req, res) => {
    try {
        await loadStockAdmin(req);
        const receipt = await goodsReceiptService.updateReceipt(
            req.params.id,
            req.user.branch_id,
            req.user.company_id,
            req.body
        );
        res.status(200).json(receipt);
    } catch (error) { send(res, error); }
};

exports.addLine = async (req, res) => {
    try {
        await loadStockAdmin(req);
        const receipt = await goodsReceiptService.addLine(
            req.params.id,
            req.user.branch_id,
            req.user.company_id,
            req.body
        );
        res.status(201).json(receipt);
    } catch (error) { send(res, error); }
};

exports.removeLine = async (req, res) => {
    try {
        await loadStockAdmin(req);
        const receipt = await goodsReceiptService.removeLine(req.params.id, req.params.lineId, req.user.branch_id);
        res.status(200).json(receipt);
    } catch (error) { send(res, error); }
};

exports.approve = async (req, res) => {
    try {
        const user = await loadStockAdmin(req);
        const receipt = await goodsReceiptService.approveReceipt(
            req.params.id,
            req.user.branch_id,
            req.user.company_id,
            user.id
        );
        res.status(200).json(receipt);
    } catch (error) { send(res, error); }
};

exports.reverse = async (req, res) => {
    try {
        const user = await loadStockAdmin(req);
        const receipt = await goodsReceiptService.reverseReceipt(req.params.id, req.user.branch_id, user.id);
        res.status(200).json(receipt);
    } catch (error) { send(res, error); }
};
