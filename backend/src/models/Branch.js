const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Branch = sequelize.define('Branch', {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    company_id: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(120), allowNull: false },
    code: { type: DataTypes.STRING(4), allowNull: false },
    is_active: { type: DataTypes.BOOLEAN, defaultValue: true },
    review_qr_url: { type: DataTypes.STRING(500), allowNull: true },
    receipt_footer: { type: DataTypes.STRING(240), allowNull: true }
}, {
    tableName: 'branches',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
        { unique: true, fields: ['company_id', 'code'] }
    ]
});

module.exports = Branch;
