const stationService = require('../services/stationService');

function fail(res, error, fallback) {
    const status = error.status || 400;
    res.status(status).json({ message: error.message || fallback });
}

exports.list = async (req, res) => {
    try {
        const branchId = parseInt(req.query.branch_id, 10) || req.user.branch_id;
        if (!branchId) return res.status(403).json({ message: 'Bu işlem için bir şube seçmelisiniz.' });
        const { Branch } = require('../models');
        const branch = await Branch.findOne({ where: { id: branchId, company_id: req.user.company_id } });
        if (!branch) return res.status(404).json({ message: 'Şube bulunamadı.' });
        const stations = await stationService.listStations(req.user.company_id, branch.id);
        res.status(200).json(stations);
    } catch (error) {
        console.error('İstasyonlar alınamadı:', error);
        res.status(500).json({ message: 'İstasyonlar alınamadı.' });
    }
};

exports.create = async (req, res) => {
    try {
        const station = await stationService.createStation(req.user.company_id, req.body.name);
        res.status(201).json(station);
    } catch (error) {
        console.error('İstasyon eklenemedi:', error);
        fail(res, error, 'İstasyon eklenemedi.');
    }
};

exports.update = async (req, res) => {
    try {
        const station = await stationService.renameStation(req.user.company_id, req.params.id, req.body.name);
        if (!station) return res.status(404).json({ message: 'İstasyon bulunamadı.' });
        res.status(200).json(station);
    } catch (error) {
        console.error('İstasyon güncellenemedi:', error);
        fail(res, error, 'İstasyon güncellenemedi.');
    }
};

exports.remove = async (req, res) => {
    try {
        const station = await stationService.deleteStation(req.user.company_id, req.params.id);
        if (!station) return res.status(404).json({ message: 'İstasyon bulunamadı.' });
        res.status(200).json({ message: 'İstasyon silindi.' });
    } catch (error) {
        console.error('İstasyon silinemedi:', error);
        fail(res, error, 'İstasyon silinemedi.');
    }
};

exports.setBranch = async (req, res) => {
    try {
        const station = await stationService.setBranchEnabled(
            req.user.company_id,
            req.user.branch_id,
            req.params.id,
            req.body.is_enabled === true
        );
        if (!station) return res.status(404).json({ message: 'İstasyon bulunamadı.' });
        res.status(200).json(station);
    } catch (error) {
        console.error('İstasyon şubesi güncellenemedi:', error);
        fail(res, error, 'İstasyon güncellenemedi.');
    }
};
