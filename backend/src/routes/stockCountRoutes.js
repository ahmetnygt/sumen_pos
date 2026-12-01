const express = require('express');
const router = express.Router();
const stockCountController = require('../controllers/stockCountController');
const {
    verifyToken, requireCompany, requireBranch, requireStockCountAccess, requireStockAdmin
} = require('../middlewares/authMiddleware');

router.use(verifyToken, requireCompany, requireBranch);

router.get('/active', requireStockCountAccess, stockCountController.active);
router.get('/', requireStockAdmin, stockCountController.list);
router.post('/', requireStockCountAccess, stockCountController.create);
router.put('/:id/items', requireStockCountAccess, stockCountController.saveItem);
router.delete('/:id/items/:ingredientId', requireStockCountAccess, stockCountController.removeItem);
router.post('/:id/submit', requireStockCountAccess, stockCountController.submit);
router.get('/:id/review', requireStockAdmin, stockCountController.review);
router.post('/:id/reopen', requireStockAdmin, stockCountController.reopen);
router.post('/:id/cancel', requireStockAdmin, stockCountController.cancel);
router.post('/:id/approve', requireStockAdmin, stockCountController.approve);

module.exports = router;
