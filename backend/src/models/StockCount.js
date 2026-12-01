const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const StockCount = sequelize.define('StockCount', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    branch_id: { type: DataTypes.INTEGER, allowNull: false },
    started_by: { type: DataTypes.INTEGER, allowNull: false },
    approved_by: { type: DataTypes.INTEGER, allowNull: true },
    status: {
        type: DataTypes.ENUM('Taslak', 'Onay Bekliyor', 'Tamamlandı', 'İptal'),
        allowNull: false,
        defaultValue: 'Taslak'
    },
    zone: { type: DataTypes.STRING(40), allowNull: true },
    note: { type: DataTypes.STRING(200), allowNull: true },
    started_at: { type: DataTypes.DATE, allowNull: false },
    completed_at: { type: DataTypes.DATE, allowNull: true }
}, {
    tableName: 'stock_counts',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
        { fields: ['branch_id', 'status'] }
    ]
});

module.exports = StockCount;
