const express = require('express');
const router = express.Router();
const stationController = require('../controllers/stationController');
const { verifyToken, authorizeRoles, requireCompany, requireBranch } = require('../middlewares/authMiddleware');

router.use(verifyToken, authorizeRoles('Admin'), requireCompany);

router.get('/', stationController.list);
router.post('/', stationController.create);
router.put('/:id/branch', requireBranch, stationController.setBranch);
router.put('/:id', stationController.update);
router.delete('/:id', stationController.remove);

module.exports = router;
