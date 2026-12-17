const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const PrintJob = sequelize.define('PrintJob', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    branch_id: { type: DataTypes.INTEGER, allowNull: false },
    order_ticket_id: { type: DataTypes.INTEGER, allowNull: false },
    printer_id: { type: DataTypes.INTEGER, allowNull: false },
    quantity: { type: DataTypes.INTEGER, allowNull: false },
    place: { type: DataTypes.STRING(50), allowNull: false },
    station_name: { type: DataTypes.STRING(40), allowNull: false, defaultValue: '' },
    product_name: { type: DataTypes.STRING(100), allowNull: false },
    options_text: { type: DataTypes.STRING(500), allowNull: false, defaultValue: '' },
    note: { type: DataTypes.STRING(200), allowNull: false, defaultValue: '' },
    is_copy: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    status: {
        type: DataTypes.ENUM('Bekliyor', 'Basıldı'),
        allowNull: false,
        defaultValue: 'Bekliyor'
    },
    slip_at: { type: DataTypes.DATE, allowNull: false },
    next_attempt_at: { type: DataTypes.DATE, allowNull: true },
    claimed_at: { type: DataTypes.DATE, allowNull: true },
    claim_token: { type: DataTypes.STRING(36), allowNull: true },
    last_error: { type: DataTypes.STRING(200), allowNull: true }
}, {
    tableName: 'print_jobs',
    timestamps: false,
    indexes: [
        { fields: ['branch_id', 'status'] },
        { fields: ['order_ticket_id'] }
    ]
});

module.exports = PrintJob;
