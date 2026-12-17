const printService = require('../services/printService');

exports.claim = async (req, res) => {
    try {
        const jobs = await printService.claimJobs(req.user.branch_id);
        res.status(200).json({ jobs });
    } catch (error) {
        console.error('Fiş kuyruğu alınamadı:', error);
        res.status(500).json({ message: 'Fiş kuyruğu alınamadı.' });
    }
};

exports.done = async (req, res) => {
    try {
        await printService.completeJobs(req.user.branch_id, req.body.ids);
        res.status(200).json({ message: 'Fiş basıldı.' });
    } catch (error) {
        console.error('Fiş kapanamadı:', error);
        res.status(500).json({ message: 'Fiş kapanamadı.' });
    }
};

exports.fail = async (req, res) => {
    try {
        await printService.releaseJobs(req.user.branch_id, req.body.ids, req.body.error);
        res.status(200).json({ message: 'Fiş yeniden denenecek.' });
    } catch (error) {
        console.error('Fiş geri bırakılamadı:', error);
        res.status(500).json({ message: 'Fiş geri bırakılamadı.' });
    }
};
