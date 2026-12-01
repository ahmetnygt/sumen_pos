const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const StockMovement = sequelize.define('StockMovement', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    branch_id: { type: DataTypes.INTEGER, allowNull: false },
    ingredient_id: { type: DataTypes.INTEGER, allowNull: false },
    user_id: { type: DataTypes.INTEGER, allowNull: false },
    type: {
        type: DataTypes.ENUM('sayim', 'mal_kabul', 'fire', 'duzeltme'),
        allowNull: false
    },
    delta_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    reference_id: { type: DataTypes.INTEGER, allowNull: true },
    note: { type: DataTypes.STRING(200), allowNull: true }
}, {
    tableName: 'stock_movements',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false
});

module.exports = StockMovement;
