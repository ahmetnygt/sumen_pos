const { sequelize } = require('../models');

async function addColumn(table, column, type) {
    const dialect = sequelize.getDialect();
    if (dialect === 'mysql') {
        const [rows] = await sequelize.query(`SHOW COLUMNS FROM \`${table}\` LIKE :column`, { replacements: { column } });
        if (!rows.length) await sequelize.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${type}`);
        return;
    }
    if (dialect !== 'sqlite') return;
    const [rows] = await sequelize.query(`PRAGMA table_info('${table}')`);
    if (!rows.some(row => row.name === column)) {
        await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
}

async function ensureBranchColumns() {
    const mysql = sequelize.getDialect() === 'mysql';
    await addColumn('branches', 'review_qr_url', mysql ? 'VARCHAR(500) NULL' : 'VARCHAR(500)');
    await addColumn('branches', 'receipt_footer', mysql ? 'VARCHAR(240) NULL' : 'VARCHAR(240)');
}

module.exports = { ensureBranchColumns };
