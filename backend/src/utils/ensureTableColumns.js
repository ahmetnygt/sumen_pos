const { sequelize, Branch, Table, FloorDecoration, FloorSalon } = require('../models');

async function addColumn(tableName, column, type) {
    const dialect = sequelize.getDialect();
    if (dialect === 'mysql') {
        const [rows] = await sequelize.query(`SHOW COLUMNS FROM \`${tableName}\` LIKE :column`, { replacements: { column } });
        if (!rows.length) await sequelize.query(`ALTER TABLE \`${tableName}\` ADD COLUMN \`${column}\` ${type}`);
        return;
    }
    if (dialect !== 'sqlite') return;
    const [rows] = await sequelize.query(`PRAGMA table_info('${tableName}')`);
    const names = new Set(rows.map(row => row.name));
    if (!names.has(column)) {
        await sequelize.query(`ALTER TABLE ${tableName} ADD COLUMN ${column} ${type}`);
    }
}

async function relaxReservationTable() {
    const dialect = sequelize.getDialect();
    if (dialect === 'mysql') {
        const [rows] = await sequelize.query("SHOW COLUMNS FROM `reservations` LIKE 'table_id'");
        if (rows[0] && String(rows[0].Null).toUpperCase() === 'NO') {
            await sequelize.query('ALTER TABLE `reservations` MODIFY `table_id` INT NULL');
        }
        return;
    }
    if (dialect !== 'sqlite') return;
    const [rows] = await sequelize.query("PRAGMA table_info('reservations')");
    const column = rows.find(row => row.name === 'table_id');
    if (!column || Number(column.notnull) === 0) return;
    const [master] = await sequelize.query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'reservations'");
    const createSql = String(master[0]?.sql || '');
    const nextSql = createSql
        .replace(/CREATE TABLE\s+("reservations"|`reservations`|reservations)/i, 'CREATE TABLE reservations_nullable')
        .replace(/(`table_id`|table_id)\s+INTEGER\s+NOT NULL/i, '$1 INTEGER');
    if (!nextSql || nextSql === createSql) return;
    const names = rows.map(row => `"${row.name}"`).join(', ');
    await sequelize.query('PRAGMA foreign_keys = OFF');
    try {
        await sequelize.transaction(async (transaction) => {
            await sequelize.query(nextSql, { transaction });
            await sequelize.query(`INSERT INTO reservations_nullable (${names}) SELECT ${names} FROM reservations`, { transaction });
            await sequelize.query('DROP TABLE reservations', { transaction });
            await sequelize.query('ALTER TABLE reservations_nullable RENAME TO reservations', { transaction });
        });
    } finally {
        await sequelize.query('PRAGMA foreign_keys = ON');
    }
}

async function ensureTableColumns() {
    await relaxReservationTable();
    await addColumn('tables', 'joined_table_id', 'INTEGER');
    if (sequelize.getDialect() !== 'sqlite') return;
    await addColumn('tables', 'canvas_w', 'INTEGER');
    await addColumn('tables', 'canvas_h', 'INTEGER');
    await addColumn('tables', 'salon_id', 'INTEGER');
    await addColumn('floor_decorations', 'salon_id', 'INTEGER');

    const branches = await Branch.findAll();
    for (const branch of branches) {
        let salon = await FloorSalon.findOne({
            where: { branch_id: branch.id },
            order: [['sort_order', 'ASC'], ['id', 'ASC']]
        });
        if (!salon) {
            salon = await FloorSalon.create({ branch_id: branch.id, name: 'Salon', sort_order: 0 });
        }
        await Table.update({ salon_id: salon.id }, { where: { branch_id: branch.id, salon_id: null } });
        await FloorDecoration.update({ salon_id: salon.id }, { where: { branch_id: branch.id, salon_id: null } });
    }
}

module.exports = { ensureTableColumns };
