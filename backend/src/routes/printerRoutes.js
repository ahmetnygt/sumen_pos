const express = require('express');
const router = express.Router();
const printerController = require('../controllers/printerController');
const { verifyToken, authorizeRoles, requireCompany, requireBranch } = require('../middlewares/authMiddleware');

router.use(verifyToken, authorizeRoles('Admin', 'Kasa'), requireCompany, requireBranch);

router.get('/', printerController.list);
router.post('/', printerController.create);
router.put('/:id/bindings', printerController.bind);
router.put('/:id', printerController.update);
router.delete('/:id', printerController.remove);

module.exports = router;
