const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Printer = sequelize.define('Printer', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    branch_id: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(40), allowNull: false },
    connection: { type: DataTypes.STRING(10), allowNull: false },
    host: { type: DataTypes.STRING(120), allowNull: true },
    port: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 9100 },
    vendor_id: { type: DataTypes.INTEGER, allowNull: true },
    product_id: { type: DataTypes.INTEGER, allowNull: true },
    is_cash: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }
}, {
    tableName: 'printers',
    timestamps: false,
    indexes: [
        { unique: true, fields: ['branch_id', 'name'] }
    ]
});

module.exports = Printer;
