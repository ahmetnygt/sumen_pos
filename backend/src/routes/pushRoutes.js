const express = require('express');
const router = express.Router();
const pushController = require('../controllers/pushController');
const { verifyToken } = require('../middlewares/authMiddleware');

router.use(verifyToken);
router.get('/public-key', pushController.publicKey);
router.post('/subscribe', pushController.subscribe);
router.delete('/subscribe', pushController.unsubscribe);

module.exports = router;
