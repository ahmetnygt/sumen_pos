const express = require('express');
const router = express.Router();
const printController = require('../controllers/printController');
const { verifyToken, authorizeRoles, requireBranch } = require('../middlewares/authMiddleware');

router.use(verifyToken, authorizeRoles('Admin', 'Kasa'), requireBranch);

router.post('/claim', printController.claim);
router.post('/done', printController.done);
router.post('/fail', printController.fail);

module.exports = router;
