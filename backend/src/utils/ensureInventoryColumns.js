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

async function ensureInventoryColumns() {
    const mysql = sequelize.getDialect() === 'mysql';
    await addColumn('ingredients', 'pack_size', mysql ? 'DECIMAL(10,2) NULL' : 'DECIMAL(10,2)');
    await addColumn('ingredients', 'zone', mysql ? 'VARCHAR(40) NULL' : 'VARCHAR(40)');
    await addColumn('users', 'can_count_stock', mysql ? 'TINYINT(1) NOT NULL DEFAULT 0' : 'INTEGER NOT NULL DEFAULT 0');
    await addColumn('branch_stocks', 'avg_unit_cost', mysql ? 'DECIMAL(12,4) NULL' : 'DECIMAL(12,4)');
}

module.exports = { ensureInventoryColumns };
