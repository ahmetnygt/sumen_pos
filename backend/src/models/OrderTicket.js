const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const OrderTicket = sequelize.define('OrderTicket', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    order_item_id: { type: DataTypes.INTEGER, allowNull: false },
    station_id: { type: DataTypes.INTEGER, allowNull: false },
    branch_id: { type: DataTypes.INTEGER, allowNull: false },
    status: {
        type: DataTypes.ENUM('Siparişte', 'Hazır'),
        allowNull: false,
        defaultValue: 'Siparişte'
    }
}, {
    tableName: 'order_tickets',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
        { unique: true, fields: ['order_item_id', 'station_id'] },
        { fields: ['branch_id', 'status', 'station_id'] }
    ]
});

module.exports = OrderTicket;
