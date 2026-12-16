const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const GoodsReceiptLine = sequelize.define('GoodsReceiptLine', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    goods_receipt_id: { type: DataTypes.INTEGER, allowNull: false },
    ingredient_id: { type: DataTypes.INTEGER, allowNull: false },
    pack_count: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    pack_price: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    qty: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    unit_cost: { type: DataTypes.DECIMAL(12, 4), allowNull: true },
    stock_qty_before: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    avg_cost_before: { type: DataTypes.DECIMAL(12, 4), allowNull: true }
}, {
    tableName: 'goods_receipt_lines',
    timestamps: false,
    indexes: [
        { unique: true, fields: ['goods_receipt_id', 'ingredient_id'] }
    ]
});

module.exports = GoodsReceiptLine;
