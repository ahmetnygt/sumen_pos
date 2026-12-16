const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const GoodsReceipt = sequelize.define('GoodsReceipt', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    branch_id: { type: DataTypes.INTEGER, allowNull: false },
    supplier_name: { type: DataTypes.STRING(80), allowNull: false },
    document_no: { type: DataTypes.STRING(40), allowNull: false },
    document_date: { type: DataTypes.DATEONLY, allowNull: false },
    status: {
        type: DataTypes.ENUM('Taslak', 'Onaylandı', 'İptal'),
        allowNull: false,
        defaultValue: 'Taslak'
    },
    created_by: { type: DataTypes.INTEGER, allowNull: false },
    approved_by: { type: DataTypes.INTEGER, allowNull: true },
    approved_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true }
}, {
    tableName: 'goods_receipts',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
        { fields: ['branch_id', 'status'] }
    ]
});

module.exports = GoodsReceipt;
