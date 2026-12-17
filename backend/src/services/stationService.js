const { Op } = require('sequelize');
const {
    sequelize, Company, Branch, Product, User, Order, OrderItem, Category,
    Station, BranchStation, ProductStation, UserStation, OrderTicket, PrinterStation
} = require('../models');
const { dropWaiting } = require('./printService');

function cleanName(value) {
    const name = String(value || '').trim();
    if (!name || name.length > 40) return '';
    return name;
}

function idList(value) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.map(id => parseInt(id, 10)).filter(Number.isInteger))];
}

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

async function openStationIds(branchId, productId, transaction) {
    const links = await ProductStation.findAll({ where: { product_id: productId }, transaction });
    if (!links.length) return [];
    const enabled = await BranchStation.findAll({
        where: {
            branch_id: branchId,
            station_id: links.map(link => link.station_id),
            is_enabled: true
        },
        transaction
    });
    return enabled.map(row => row.station_id);
}

async function assertCompanyStations(companyId, stationIds) {
    const ids = idList(stationIds);
    if (!ids.length) return ids;
    const found = await Station.count({ where: { id: ids, company_id: companyId } });
    if (found !== ids.length) {
        const error = new Error('İstasyon bulunamadı.');
        error.status = 400;
        throw error;
    }
    return ids;
}

async function replaceProductStations(productId, companyId, stationIds, transaction) {
    const ids = await assertCompanyStations(companyId, stationIds);
    await ProductStation.destroy({ where: { product_id: productId }, transaction });
    if (ids.length) {
        await ProductStation.bulkCreate(
            ids.map(stationId => ({ product_id: productId, station_id: stationId })),
            { transaction }
        );
    }
    return ids;
}

async function replaceUserStations(user, stationIds) {
    await UserStation.destroy({ where: { user_id: user.id } });
    if (user.role !== 'Mutfak') return [];
    const ids = idList(stationIds);
    if (!ids.length) return [];
    const enabled = await BranchStation.findAll({
        where: { branch_id: user.branch_id, station_id: ids, is_enabled: true },
        include: [{ model: Station, required: true, where: { company_id: user.company_id }, attributes: ['id'] }]
    });
    if (enabled.length !== ids.length) {
        const error = new Error('İstasyon bu şubede açık değil.');
        error.status = 400;
        throw error;
    }
    await UserStation.bulkCreate(ids.map(stationId => ({ user_id: user.id, station_id: stationId })));
    return ids;
}

async function kitchenScope(user) {
    if (user.role === 'Admin' || user.role === 'Kasa') {
        const enabled = await BranchStation.findAll({
            where: { branch_id: user.branch_id, is_enabled: true },
            include: [{ model: Station, attributes: ['id', 'name'] }]
        });
        const openTickets = await OrderTicket.findAll({
            where: { branch_id: user.branch_id, status: 'Siparişte' },
            attributes: ['station_id']
        });
        const ids = new Set(enabled.map(row => row.station_id));
        openTickets.forEach(row => ids.add(row.station_id));
        const stations = await Station.findAll({
            where: { id: [...ids] },
            order: [['name', 'ASC']]
        });
        return {
            unassigned: false,
            stationIds: stations.map(station => station.id),
            stations: stations.map(station => ({ id: station.id, name: station.name }))
        };
    }

    const links = await UserStation.findAll({
        where: { user_id: user.id },
        include: [{ model: Station, attributes: ['id', 'name'] }]
    });
    if (!links.length) return { unassigned: true, stationIds: [], stations: [] };
    const stations = links
        .map(link => link.Station)
        .filter(Boolean)
        .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    return {
        unassigned: false,
        stationIds: stations.map(station => station.id),
        stations: stations.map(station => ({ id: station.id, name: station.name }))
    };
}

async function joinKitchenRooms(socket) {
    const user = socket.user;
    if (!user?.branch_id || !user.id) return;
    if (user.role === 'Admin' || user.role === 'Kasa') {
        socket.join(`kitchen-branch-${user.branch_id}`);
        return;
    }
    if (user.role !== 'Mutfak') return;
    const links = await UserStation.findAll({ where: { user_id: user.id }, attributes: ['station_id'] });
    links.forEach(link => socket.join(`kitchen-${user.branch_id}-${link.station_id}`));
}

async function enableStationsForBranch(branch) {
    const stations = await Station.findAll({ where: { company_id: branch.company_id }, attributes: ['id'] });
    for (const station of stations) {
        await BranchStation.findOrCreate({
            where: { branch_id: branch.id, station_id: station.id },
            defaults: { is_enabled: true }
        });
    }
}

async function seedCompanyStations(companyId) {
    const company = await Company.findByPk(companyId);
    if (!company || company.stations_seeded === true || company.stations_seeded === 1) return;

    let station = await Station.findOne({ where: { company_id: companyId, name: 'Mutfak' } });
    if (!station) station = await Station.create({ company_id: companyId, name: 'Mutfak' });

    const branches = await Branch.findAll({ where: { company_id: companyId } });
    for (const branch of branches) {
        await BranchStation.findOrCreate({
            where: { branch_id: branch.id, station_id: station.id },
            defaults: { is_enabled: true }
        });
    }

    const products = await Product.findAll({ where: { company_id: companyId }, attributes: ['id'] });
    for (const product of products) {
        const linked = await ProductStation.count({ where: { product_id: product.id } });
        if (!linked) await ProductStation.create({ product_id: product.id, station_id: station.id });
    }

    const cooks = await User.findAll({ where: { company_id: companyId, role: 'Mutfak' }, attributes: ['id'] });
    for (const cook of cooks) {
        const linked = await UserStation.count({ where: { user_id: cook.id } });
        if (!linked) await UserStation.create({ user_id: cook.id, station_id: station.id });
    }

    const branchIds = branches.map(branch => branch.id);
    if (branchIds.length) {
        const items = await OrderItem.findAll({
            where: { branch_id: branchIds, status: { [Op.in]: ['Siparişte', 'Hazır'] } },
            include: [{
                model: Order,
                required: true,
                attributes: ['id', 'is_fast_sale'],
                where: { [Op.or]: [{ is_fast_sale: false }, { is_fast_sale: null }] }
            }]
        });
        for (const item of items) {
            const existing = await OrderTicket.count({
                where: { order_item_id: item.id, station_id: station.id }
            });
            if (existing) continue;
            await OrderTicket.create({
                order_item_id: item.id,
                station_id: station.id,
                branch_id: item.branch_id,
                status: item.status === 'Hazır' ? 'Hazır' : 'Siparişte'
            });
        }
    }

    await company.update({ stations_seeded: true });
}

async function clearUnpaidFastTickets() {
    const items = await OrderItem.findAll({
        where: { status: { [Op.ne]: 'Ödendi' } },
        attributes: ['id'],
        include: [{
            model: Order,
            required: true,
            attributes: ['id'],
            where: { is_fast_sale: true }
        }]
    });
    if (!items.length) return;
    const itemIds = items.map(item => item.id);
    const tickets = await OrderTicket.findAll({
        where: { order_item_id: itemIds },
        attributes: ['id']
    });
    await dropWaiting(tickets.map(ticket => ticket.id));
    await OrderTicket.destroy({ where: { order_item_id: itemIds } });
}

async function ensureStations() {
    const mysql = sequelize.getDialect() === 'mysql';
    await addColumn('companies', 'stations_seeded', mysql ? 'TINYINT(1) NOT NULL DEFAULT 0' : 'INTEGER NOT NULL DEFAULT 0');
    const companies = await Company.findAll({ attributes: ['id', 'stations_seeded'] });
    for (const company of companies) {
        if (company.stations_seeded === true || company.stations_seeded === 1) continue;
        await seedCompanyStations(company.id);
    }
    await clearUnpaidFastTickets();
}

async function applyCategoryStations(companyId, categoryId, stationIds) {
    const category = await Category.findOne({ where: { id: categoryId, company_id: companyId } });
    if (!category) return null;
    const ids = await assertCompanyStations(companyId, stationIds);
    const products = await Product.findAll({
        where: { category_id: category.id, company_id: companyId },
        attributes: ['id']
    });
    const transaction = await sequelize.transaction();
    try {
        for (const product of products) {
            await replaceProductStations(product.id, companyId, ids, transaction);
        }
        await transaction.commit();
        return { updated: products.length };
    } catch (error) {
        await transaction.rollback();
        throw error;
    }
}

async function listStations(companyId, branchId) {
    const stations = await Station.findAll({
        where: { company_id: companyId },
        order: [['name', 'ASC']]
    });
    const links = await BranchStation.findAll({ where: { branch_id: branchId } });
    const enabled = new Map(links.map(link => [link.station_id, link.is_enabled === true || link.is_enabled === 1]));
    const counts = await ProductStation.findAll({
        where: { station_id: stations.map(station => station.id) },
        attributes: ['station_id']
    });
    const productCount = new Map();
    counts.forEach(row => productCount.set(row.station_id, (productCount.get(row.station_id) || 0) + 1));
    return stations.map(station => ({
        id: station.id,
        name: station.name,
        is_enabled: enabled.get(station.id) === true,
        product_count: productCount.get(station.id) || 0
    }));
}

function presentStation(station, isEnabled) {
    return {
        id: station.id,
        name: station.name,
        is_enabled: isEnabled === true || isEnabled === 1
    };
}

async function createStation(companyId, name) {
    const clean = cleanName(name);
    if (!clean) {
        const error = new Error('İstasyon adı zorunludur.');
        error.status = 400;
        throw error;
    }
    const taken = await Station.findOne({ where: { company_id: companyId, name: clean } });
    if (taken) {
        const error = new Error('Bu istasyon adı kullanılıyor.');
        error.status = 400;
        throw error;
    }
    const station = await Station.create({ company_id: companyId, name: clean });
    const branches = await Branch.findAll({ where: { company_id: companyId }, attributes: ['id'] });
    if (branches.length) {
        await BranchStation.bulkCreate(branches.map(branch => ({
            branch_id: branch.id,
            station_id: station.id,
            is_enabled: true
        })));
    }
    return station;
}

async function renameStation(companyId, stationId, name) {
    const station = await Station.findOne({ where: { id: stationId, company_id: companyId } });
    if (!station) return null;
    const clean = cleanName(name);
    if (!clean) {
        const error = new Error('İstasyon adı zorunludur.');
        error.status = 400;
        throw error;
    }
    if (clean !== station.name) {
        const taken = await Station.findOne({ where: { company_id: companyId, name: clean } });
        if (taken) {
            const error = new Error('Bu istasyon adı kullanılıyor.');
            error.status = 400;
            throw error;
        }
        await station.update({ name: clean });
    }
    return station;
}

async function deleteStation(companyId, stationId) {
    const station = await Station.findOne({ where: { id: stationId, company_id: companyId } });
    if (!station) return null;
    const productCount = await ProductStation.count({ where: { station_id: station.id } });
    const openCount = await OrderTicket.count({ where: { station_id: station.id, status: 'Siparişte' } });
    if (productCount || openCount) {
        const error = new Error('Bu istasyona bağlı ürün veya açık fiş var.');
        error.status = 400;
        throw error;
    }
    const tickets = await OrderTicket.findAll({
        where: { station_id: station.id },
        attributes: ['id']
    });
    await dropWaiting(tickets.map(ticket => ticket.id));
    await OrderTicket.destroy({ where: { station_id: station.id } });
    await UserStation.destroy({ where: { station_id: station.id } });
    await BranchStation.destroy({ where: { station_id: station.id } });
    await PrinterStation.destroy({ where: { station_id: station.id } });
    await station.destroy();
    return station;
}

async function setBranchEnabled(companyId, branchId, stationId, isEnabled) {
    const station = await Station.findOne({ where: { id: stationId, company_id: companyId } });
    if (!station) return null;
    const [row] = await BranchStation.findOrCreate({
        where: { branch_id: branchId, station_id: station.id },
        defaults: { is_enabled: isEnabled === true }
    });
    if (row.is_enabled !== (isEnabled === true)) await row.update({ is_enabled: isEnabled === true });
    return presentStation(station, isEnabled === true);
}

module.exports = {
    openStationIds,
    assertCompanyStations,
    replaceProductStations,
    replaceUserStations,
    kitchenScope,
    joinKitchenRooms,
    enableStationsForBranch,
    seedCompanyStations,
    ensureStations,
    clearUnpaidFastTickets,
    applyCategoryStations,
    listStations,
    createStation,
    renameStation,
    deleteStation,
    setBranchEnabled
};
