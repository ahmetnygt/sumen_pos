const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const UserStation = sequelize.define('UserStation', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    user_id: { type: DataTypes.INTEGER, allowNull: false },
    station_id: { type: DataTypes.INTEGER, allowNull: false }
}, {
    tableName: 'user_stations',
    timestamps: false,
    indexes: [
        { unique: true, fields: ['user_id', 'station_id'] }
    ]
});

module.exports = UserStation;
