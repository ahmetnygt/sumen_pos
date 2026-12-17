const { Branch, Order, User, Company } = require('../models');
const { enableStationsForBranch } = require('../services/stationService');

const PIN = /^\d{4}$/;

function cleanReceiptUrl(value) {
    if (value === undefined) return undefined;
    const text = String(value || '').trim();
    if (!text) return null;
    if (text.length > 500 || !/^https?:\/\/\S+$/i.test(text)) return false;
    return text;
}

function cleanReceiptFooter(value) {
    if (value === undefined) return undefined;
    const text = String(value || '').replace(/\r\n/g, '\n').trim();
    if (!text) return null;
    if (text.length > 240 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) return false;
    return text;
}

exports.listBranches = async (req, res) => {
    try {
        const branches = await Branch.findAll({
            where: { company_id: req.user.company_id },
            order: [['id', 'ASC']]
        });
        res.status(200).json(branches);
    } catch (error) {
        console.error('Şubeler alınamadı:', error);
        res.status(500).json({ message: 'Şubeler alınamadı.' });
    }
};

exports.createBranch = async (req, res) => {
    try {
        const { name, code } = req.body;
        if (!name || !PIN.test(String(code || ''))) {
            return res.status(400).json({ message: 'Şube adı ve 4 haneli kod zorunludur.' });
        }

        const exists = await Branch.findOne({ where: { company_id: req.user.company_id, code: String(code) } });
        if (exists) return res.status(400).json({ message: 'Bu şube kodu firmada kullanılıyor.' });

        const branch = await Branch.create({
            company_id: req.user.company_id,
            name,
            code: String(code),
            is_active: true
        });
        await enableStationsForBranch(branch);
        res.status(201).json(branch);
    } catch (error) {
        console.error('Şube eklenemedi:', error);
        res.status(400).json({ message: 'Şube eklenemedi.' });
    }
};

exports.updateBranch = async (req, res) => {
    try {
        const branch = await Branch.findOne({ where: { id: req.params.id, company_id: req.user.company_id } });
        if (!branch) return res.status(404).json({ message: 'Şube bulunamadı.' });

        const { name, code, is_active } = req.body;
        if (code && !PIN.test(String(code))) return res.status(400).json({ message: 'Şube kodu 4 haneli olmalıdır.' });
        if (code && code !== branch.code) {
            const exists = await Branch.findOne({ where: { company_id: req.user.company_id, code: String(code) } });
            if (exists) return res.status(400).json({ message: 'Bu şube kodu firmada kullanılıyor.' });
        }

        const patch = {
            name: name ?? branch.name,
            code: code ? String(code) : branch.code,
            is_active: typeof is_active === 'boolean' ? is_active : branch.is_active
        };
        if (req.body.review_qr_url !== undefined) {
            const url = cleanReceiptUrl(req.body.review_qr_url);
            if (url === false) return res.status(400).json({ message: 'Yorum linki http veya https olmalıdır.' });
            patch.review_qr_url = url;
        }
        if (req.body.receipt_footer !== undefined) {
            const footer = cleanReceiptFooter(req.body.receipt_footer);
            if (footer === false) return res.status(400).json({ message: 'Fiş alt notu 240 karakteri aşamaz.' });
            patch.receipt_footer = footer;
        }

        await branch.update(patch);
        res.status(200).json(branch);
    } catch (error) {
        res.status(400).json({ message: 'Şube güncellenemedi.' });
    }
};

exports.receiptSettings = async (req, res) => {
    try {
        const branch = await Branch.findOne({
            where: { id: req.user.branch_id, company_id: req.user.company_id },
            include: [{ model: Company, attributes: ['name'] }]
        });
        if (!branch) return res.status(404).json({ message: 'Şube bulunamadı.' });
        res.status(200).json({
            company_name: branch.Company?.name || null,
            branch_name: branch.name,
            review_qr_url: branch.review_qr_url || null,
            receipt_footer: branch.receipt_footer || null
        });
    } catch (error) {
        console.error('Fiş ayarları alınamadı:', error);
        res.status(500).json({ message: 'Fiş ayarları alınamadı.' });
    }
};

exports.deleteBranch = async (req, res) => {
    try {
        const branch = await Branch.findOne({ where: { id: req.params.id, company_id: req.user.company_id } });
        if (!branch) return res.status(404).json({ message: 'Şube bulunamadı.' });

        const activeCount = await Branch.count({ where: { company_id: req.user.company_id, is_active: true } });
        if (branch.is_active && activeCount <= 1) {
            return res.status(400).json({ message: 'Firmanın son aktif şubesi kapatılamaz.' });
        }

        const staffCount = await User.count({ where: { branch_id: branch.id } });
        const openOrders = await Order.count({ where: { branch_id: branch.id, status: 'Açık' } });
        if (staffCount > 0 || openOrders > 0) {
            return res.status(400).json({ message: 'Personeli veya açık adisyonu olan şube kapatılamaz.' });
        }

        const orderCount = await Order.count({ where: { branch_id: branch.id } });
        if (orderCount > 0) {
            await branch.update({ is_active: false });
            return res.status(200).json({ message: 'Şubede geçmiş sipariş olduğu için pasife alındı.' });
        }

        await branch.destroy();
        res.status(200).json({ message: 'Şube silindi.' });
    } catch (error) {
        res.status(400).json({ message: 'Şube silinemedi.' });
    }
};
