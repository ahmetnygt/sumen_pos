const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const BranchStation = sequelize.define('BranchStation', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    branch_id: { type: DataTypes.INTEGER, allowNull: false },
    station_id: { type: DataTypes.INTEGER, allowNull: false },
    is_enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true }
}, {
    tableName: 'branch_stations',
    timestamps: false,
    indexes: [
        { unique: true, fields: ['branch_id', 'station_id'] }
    ]
});

module.exports = BranchStation;
