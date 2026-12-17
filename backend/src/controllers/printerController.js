const printerService = require('../services/printerService');
const { Station } = require('../models');

function fail(res, error, fallback) {
    res.status(error.status || 400).json({ message: error.status ? error.message : fallback });
}

exports.list = async (req, res) => {
    try {
        const printers = await printerService.listPrinters(req.user.branch_id);
        const stations = await Station.findAll({
            where: { company_id: req.user.company_id },
            attributes: ['id', 'name'],
            order: [['name', 'ASC']]
        });
        res.status(200).json({
            printers,
            stations: stations.map(station => ({ id: station.id, name: station.name }))
        });
    } catch (error) {
        console.error('Yazıcılar alınamadı:', error);
        res.status(500).json({ message: 'Yazıcılar alınamadı.' });
    }
};

exports.create = async (req, res) => {
    try {
        const printer = await printerService.createPrinter(req.user.branch_id, req.user.company_id, req.body);
        res.status(201).json(printer);
    } catch (error) {
        console.error('Yazıcı eklenemedi:', error);
        fail(res, error, 'Yazıcı eklenemedi.');
    }
};

exports.update = async (req, res) => {
    try {
        const printer = await printerService.updatePrinter(req.user.branch_id, req.params.id, req.body);
        if (!printer) return res.status(404).json({ message: 'Yazıcı bulunamadı.' });
        res.status(200).json(printer);
    } catch (error) {
        console.error('Yazıcı güncellenemedi:', error);
        fail(res, error, 'Yazıcı güncellenemedi.');
    }
};

exports.bind = async (req, res) => {
    try {
        const printer = await printerService.bindPrinter(
            req.user.branch_id,
            req.user.company_id,
            req.params.id,
            req.body
        );
        if (!printer) return res.status(404).json({ message: 'Yazıcı bulunamadı.' });
        res.status(200).json(printer);
    } catch (error) {
        console.error('Yazıcı bağı güncellenemedi:', error);
        fail(res, error, 'Yazıcı bağı güncellenemedi.');
    }
};

exports.remove = async (req, res) => {
    try {
        const printer = await printerService.deletePrinter(req.user.branch_id, req.params.id);
        if (!printer) return res.status(404).json({ message: 'Yazıcı bulunamadı.' });
        res.status(200).json({ message: 'Yazıcı silindi.' });
    } catch (error) {
        console.error('Yazıcı silinemedi:', error);
        fail(res, error, 'Yazıcı silinemedi.');
    }
};
