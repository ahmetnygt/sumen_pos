const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const ProductStation = sequelize.define('ProductStation', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    product_id: { type: DataTypes.INTEGER, allowNull: false },
    station_id: { type: DataTypes.INTEGER, allowNull: false }
}, {
    tableName: 'product_stations',
    timestamps: false,
    indexes: [
        { unique: true, fields: ['product_id', 'station_id'] }
    ]
});

module.exports = ProductStation;
