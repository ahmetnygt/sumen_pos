const express = require('express');
const router = express.Router();
const branchController = require('../controllers/branchController');
const { verifyToken, authorizeRoles, requireCompany, requireBranch } = require('../middlewares/authMiddleware');

router.get('/receipt', verifyToken, requireBranch, authorizeRoles('Admin', 'Kasa'), branchController.receiptSettings);
router.use(verifyToken, authorizeRoles('Admin'), requireCompany);
router.get('/', branchController.listBranches);
router.post('/', branchController.createBranch);
router.put('/:id', branchController.updateBranch);
router.delete('/:id', branchController.deleteBranch);

module.exports = router;
