const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const StockCountItem = sequelize.define('StockCountItem', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    stock_count_id: { type: DataTypes.INTEGER, allowNull: false },
    ingredient_id: { type: DataTypes.INTEGER, allowNull: false },
    counted_by: { type: DataTypes.INTEGER, allowNull: false },
    expected_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    counted_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    diff_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    pack_count: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    open_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    counted_at: { type: DataTypes.DATE, allowNull: false }
}, {
    tableName: 'stock_count_items',
    timestamps: false,
    indexes: [
        { unique: true, fields: ['stock_count_id', 'ingredient_id'] }
    ]
});

module.exports = StockCountItem;
