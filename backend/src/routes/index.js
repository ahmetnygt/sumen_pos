const express = require('express');
const router = express.Router();

const authRoutes = require('./authRoutes');
const menuRoutes = require('./menuRoutes');
const inventoryRoutes = require('./inventoryRoutes');
const orderRoutes = require('./orderRoutes');
const tableRoutes = require('./tableRoutes'); // Yeni ekledik
const reportRoutes = require('./reportRoutes'); // Yeni ekledik
const userRoutes = require('./userRoutes');
const companyRoutes = require('./companyRoutes');
const brandRoutes = require('./brandRoutes');
const branchRoutes = require('./branchRoutes');
const shiftRoutes = require('./shiftRoutes');
const reservationRoutes = require('./reservationRoutes');
const stockCountRoutes = require('./stockCountRoutes');
const goodsReceiptRoutes = require('./goodsReceiptRoutes');
const pushRoutes = require('./pushRoutes');
const stationRoutes = require('./stationRoutes');
const printerRoutes = require('./printerRoutes');
const printRoutes = require('./printRoutes');

router.use('/auth', authRoutes);
router.use('/menu', menuRoutes);
router.use('/inventory', inventoryRoutes);
router.use('/orders', orderRoutes);
router.use('/tables', tableRoutes);
router.use('/reports', reportRoutes);
router.use('/users', userRoutes);
router.use('/brand', brandRoutes);
router.use('/companies', companyRoutes);
router.use('/branches', branchRoutes);
router.use('/shifts', shiftRoutes);
router.use('/reservations', reservationRoutes);
router.use('/stock-counts', stockCountRoutes);
router.use('/goods-receipts', goodsReceiptRoutes);
router.use('/push', pushRoutes);
router.use('/stations', stationRoutes);
router.use('/printers', printerRoutes);
router.use('/prints', printRoutes);

module.exports = router;