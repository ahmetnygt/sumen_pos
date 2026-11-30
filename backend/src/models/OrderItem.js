const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const OrderItem = sequelize.define('OrderItem', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    user_id: { type: DataTypes.INTEGER, allowNull: true },
    quantity: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 1
    },
    selected_options: {
        type: DataTypes.JSON,
        allowNull: true
    },
    note: { type: DataTypes.STRING(200), allowNull: true, defaultValue: '' },
    price: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    status: { type: DataTypes.ENUM('Siparişte', 'Hazır', 'Ödendi', 'İptal'), defaultValue: 'Siparişte' },
    served_at: { type: DataTypes.DATE, allowNull: true },
    branch_id: { type: DataTypes.INTEGER, allowNull: true }
}, {
    tableName: 'order_items',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at'
});

module.exports = OrderItem;