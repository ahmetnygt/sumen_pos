const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Ingredient = sequelize.define('Ingredient', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    name: { type: DataTypes.STRING, allowNull: false },
    unit: { type: DataTypes.ENUM('cl', 'adet', 'kg', 'gr', 'lt'), allowNull: false },
    stock_amount: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0.00 },
    critical_level: { type: DataTypes.DECIMAL(10, 2), defaultValue: 10.00 },
    pack_size: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    zone: { type: DataTypes.STRING(40), allowNull: true },
    company_id: { type: DataTypes.INTEGER, allowNull: true }
}, {
    tableName: 'ingredients',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at'
});

module.exports = Ingredient;