const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Station = sequelize.define('Station', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    company_id: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(40), allowNull: false }
}, {
    tableName: 'stations',
    timestamps: false,
    indexes: [
        { unique: true, fields: ['company_id', 'name'] }
    ]
});

module.exports = Station;
