const express = require('express');
const router = express.Router();
const goodsReceiptController = require('../controllers/goodsReceiptController');
const { verifyToken, requireCompany, requireBranch, authorizeRoles } = require('../middlewares/authMiddleware');

router.use(verifyToken, requireCompany, requireBranch, authorizeRoles('Admin'));

router.get('/', goodsReceiptController.list);
router.post('/', goodsReceiptController.create);
router.get('/:id', goodsReceiptController.getOne);
router.put('/:id', goodsReceiptController.update);
router.post('/:id/lines', goodsReceiptController.addLine);
router.delete('/:id/lines/:lineId', goodsReceiptController.removeLine);
router.post('/:id/approve', goodsReceiptController.approve);
router.post('/:id/reverse', goodsReceiptController.reverse);

module.exports = router;
