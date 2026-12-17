const { sequelize, Printer, PrinterStation, Station, PrintJob } = require('../models');

function fail(message) {
    const error = new Error(message);
    error.status = 400;
    throw error;
}

function cleanName(value) {
    const name = String(value || '').trim();
    if (!name || name.length > 40) return '';
    return name;
}

function parsePort(value) {
    if (value == null || value === '') return 9100;
    const port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65535) fail('Port 1 ile 65535 arasında olmalıdır.');
    return port;
}

function deviceNumber(value) {
    const number = Number(value);
    if (!Number.isInteger(number) || number <= 0 || number > 65535) return null;
    return number;
}

function parseConnection(body) {
    const connection = body.connection === 'network' || body.connection === 'usb' ? body.connection : '';
    if (!connection) fail('Bağlantı türü gerekli.');
    if (connection === 'network') {
        const host = String(body.host || '').trim();
        if (!host) fail('Ağ yazıcısı için adres gerekli.');
        return { connection, host, port: parsePort(body.port), vendor_id: null, product_id: null };
    }
    const vendorId = deviceNumber(body.vendor_id);
    const productId = deviceNumber(body.product_id);
    if (!vendorId || !productId) fail('USB yazıcısı için cihaz seçin.');
    return { connection, host: null, port: 9100, vendor_id: vendorId, product_id: productId };
}

async function stationIdsOf(companyId, value) {
    if (!Array.isArray(value)) return [];
    const ids = [...new Set(value.map(id => parseInt(id, 10)).filter(Number.isInteger))];
    if (!ids.length) return [];
    const found = await Station.count({ where: { id: ids, company_id: companyId } });
    if (found !== ids.length) fail('İstasyon bulunamadı.');
    return ids;
}

async function present(printer) {
    const links = await PrinterStation.findAll({
        where: { printer_id: printer.id },
        attributes: ['station_id']
    });
    return {
        id: printer.id,
        branch_id: printer.branch_id,
        name: printer.name,
        connection: printer.connection,
        host: printer.host || '',
        port: printer.port,
        vendor_id: printer.vendor_id,
        product_id: printer.product_id,
        is_cash: printer.is_cash === true || printer.is_cash === 1,
        station_ids: links.map(link => link.station_id)
    };
}

async function claimCash(branchId, printerId, isCash, transaction) {
    if (!isCash) {
        await Printer.update({ is_cash: false }, { where: { id: printerId, branch_id: branchId }, transaction });
        return;
    }
    await Printer.update({ is_cash: false }, { where: { branch_id: branchId }, transaction });
    await Printer.update({ is_cash: true }, { where: { id: printerId, branch_id: branchId }, transaction });
}

async function replaceLinks(printerId, stationIds, transaction) {
    await PrinterStation.destroy({ where: { printer_id: printerId }, transaction });
    if (!stationIds.length) return;
    await PrinterStation.bulkCreate(
        stationIds.map(stationId => ({ printer_id: printerId, station_id: stationId })),
        { transaction }
    );
}

async function listPrinters(branchId) {
    const printers = await Printer.findAll({
        where: { branch_id: branchId },
        order: [['name', 'ASC']]
    });
    return Promise.all(printers.map(present));
}

async function createPrinter(branchId, companyId, body) {
    const name = cleanName(body.name);
    if (!name) fail('Yazıcı adı zorunludur.');
    const taken = await Printer.findOne({ where: { branch_id: branchId, name } });
    if (taken) fail('Bu yazıcı adı kullanılıyor.');
    const link = parseConnection(body);
    const stationIds = body.station_ids === undefined ? [] : await stationIdsOf(companyId, body.station_ids);
    if (body.station_ids !== undefined && !Array.isArray(body.station_ids)) fail('İstasyon listesi gerekli.');
    const transaction = await sequelize.transaction();
    try {
        const printer = await Printer.create({
            branch_id: branchId,
            name,
            ...link,
            is_cash: false
        }, { transaction });
        if (body.is_cash === true) await claimCash(branchId, printer.id, true, transaction);
        if (stationIds.length) await replaceLinks(printer.id, stationIds, transaction);
        await transaction.commit();
        await printer.reload();
        return present(printer);
    } catch (error) {
        await transaction.rollback();
        throw error;
    }
}

async function updatePrinter(branchId, printerId, body) {
    const printer = await Printer.findOne({ where: { id: printerId, branch_id: branchId } });
    if (!printer) return null;
    const name = cleanName(body.name);
    if (!name) fail('Yazıcı adı zorunludur.');
    if (name !== printer.name) {
        const taken = await Printer.findOne({ where: { branch_id: branchId, name } });
        if (taken) fail('Bu yazıcı adı kullanılıyor.');
    }
    const link = parseConnection(body);
    await printer.update({ name, ...link });
    return present(printer);
}

async function bindPrinter(branchId, companyId, printerId, body) {
    const printer = await Printer.findOne({ where: { id: printerId, branch_id: branchId } });
    if (!printer) return null;
    if (body.is_cash !== true && body.is_cash !== false) fail('Kasa bağı belirtilmeli.');
    if (!Array.isArray(body.station_ids)) fail('İstasyon listesi gerekli.');
    const stationIds = await stationIdsOf(companyId, body.station_ids);
    const transaction = await sequelize.transaction();
    try {
        await claimCash(branchId, printer.id, body.is_cash === true, transaction);
        await replaceLinks(printer.id, stationIds, transaction);
        await transaction.commit();
    } catch (error) {
        await transaction.rollback();
        throw error;
    }
    await printer.reload();
    return present(printer);
}

async function deletePrinter(branchId, printerId) {
    const printer = await Printer.findOne({ where: { id: printerId, branch_id: branchId } });
    if (!printer) return null;
    await PrinterStation.destroy({ where: { printer_id: printer.id } });
    await PrintJob.destroy({ where: { printer_id: printer.id, status: 'Bekliyor' } });
    await printer.destroy();
    return printer;
}

module.exports = {
    listPrinters,
    createPrinter,
    updatePrinter,
    bindPrinter,
    deletePrinter
};
