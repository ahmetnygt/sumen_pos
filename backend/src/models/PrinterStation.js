const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const PrinterStation = sequelize.define('PrinterStation', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    printer_id: { type: DataTypes.INTEGER, allowNull: false },
    station_id: { type: DataTypes.INTEGER, allowNull: false }
}, {
    tableName: 'printer_stations',
    timestamps: false,
    indexes: [
        { unique: true, fields: ['printer_id', 'station_id'] }
    ]
});

module.exports = PrinterStation;
