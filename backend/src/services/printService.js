const crypto = require('crypto');
const { Op } = require('sequelize');
const { sequelize, PrintJob, Printer, PrinterStation, Station } = require('../models');

const RETRY_MS = 15 * 1000;
const CLAIM_MS = 30 * 1000;
const BATCH = 20;

function optionText(value) {
    let current = value;
    for (let i = 0; i < 2 && typeof current === 'string'; i += 1) {
        try { current = JSON.parse(current); } catch (error) { return ''; }
    }
    if (!Array.isArray(current)) return '';
    return current.map(opt => opt && opt.name).filter(Boolean).join(', ').slice(0, 500);
}

function clip(value, max) {
    return String(value || '').trim().slice(0, max);
}

function idList(value) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.map(id => parseInt(id, 10)).filter(Number.isInteger))];
}

function slipTime(value) {
    const date = value ? new Date(value) : new Date();
    if (Number.isNaN(date.getTime())) return new Date();
    return date;
}

function presentJob(job) {
    const printer = job.Printer;
    return {
        id: job.id,
        quantity: job.quantity,
        place: job.place,
        station_name: job.station_name,
        product_name: job.product_name,
        options_text: job.options_text || '',
        note: job.note || '',
        is_copy: job.is_copy === true || job.is_copy === 1,
        slip_at: job.slip_at,
        printer: {
            id: printer.id,
            name: printer.name,
            connection: printer.connection,
            host: printer.host || '',
            port: printer.port,
            vendor_id: printer.vendor_id,
            product_id: printer.product_id
        }
    };
}

async function queueForTickets(entries, transaction) {
    const rows = (entries || []).filter(entry => entry && entry.ticket);
    if (!rows.length) return 0;
    const stationIds = [...new Set(rows.map(row => row.ticket.station_id))];
    const stations = await Station.findAll({
        where: { id: stationIds },
        attributes: ['id', 'name'],
        transaction
    });
    const names = new Map(stations.map(station => [station.id, station.name]));
    const links = await PrinterStation.findAll({
        where: { station_id: stationIds },
        include: [{ model: Printer, required: true }],
        transaction
    });
    const jobs = [];
    for (const row of rows) {
        const quantity = parseInt(row.quantity, 10);
        if (!Number.isInteger(quantity) || quantity < 1) continue;
        const printers = links.filter(link => (
            link.station_id === row.ticket.station_id
            && link.Printer
            && link.Printer.branch_id === row.ticket.branch_id
        ));
        for (const link of printers) {
            jobs.push({
                branch_id: row.ticket.branch_id,
                order_ticket_id: row.ticket.id,
                printer_id: link.Printer.id,
                quantity,
                place: clip(row.place, 50) || 'Masa',
                station_name: clip(row.stationName || names.get(row.ticket.station_id), 40),
                product_name: clip(row.productName, 100) || 'Ürün',
                options_text: clip(row.optionsText, 500),
                note: clip(row.note, 200),
                is_copy: row.isCopy === true,
                status: 'Bekliyor',
                slip_at: slipTime(row.slipAt),
                next_attempt_at: null,
                claimed_at: null,
                claim_token: null,
                last_error: null
            });
        }
    }
    if (!jobs.length) return 0;
    await PrintJob.bulkCreate(jobs, { transaction });
    return jobs.length;
}

async function dropWaiting(ticketIds, transaction) {
    const ids = idList(ticketIds);
    if (!ids.length) return;
    await PrintJob.destroy({
        where: { order_ticket_id: ids, status: 'Bekliyor' },
        transaction
    });
}

async function claimJobs(branchId) {
    const now = new Date();
    const lease = new Date(now.getTime() - CLAIM_MS);
    const token = crypto.randomUUID();
    const ready = {
        [Op.or]: [{ next_attempt_at: null }, { next_attempt_at: { [Op.lte]: now } }]
    };
    const free = {
        [Op.or]: [{ claimed_at: null }, { claimed_at: { [Op.lte]: lease } }]
    };
    const transaction = await sequelize.transaction();
    try {
        const waiting = await PrintJob.findAll({
            where: {
                branch_id: branchId,
                status: 'Bekliyor',
                [Op.and]: [ready, free]
            },
            order: [['id', 'ASC']],
            limit: BATCH,
            transaction
        });
        const ids = waiting.map(job => job.id);
        if (!ids.length) {
            await transaction.commit();
            return [];
        }
        await PrintJob.update(
            { claimed_at: now, claim_token: token },
            {
                where: {
                    id: ids,
                    branch_id: branchId,
                    status: 'Bekliyor',
                    [Op.and]: [free]
                },
                transaction
            }
        );
        const mine = await PrintJob.findAll({
            where: { claim_token: token, branch_id: branchId },
            include: [{ model: Printer, required: true }],
            order: [['id', 'ASC']],
            transaction
        });
        await transaction.commit();
        return mine.map(presentJob);
    } catch (error) {
        await transaction.rollback();
        throw error;
    }
}

async function completeJobs(branchId, ids) {
    const clean = idList(ids);
    if (!clean.length) return;
    await PrintJob.update(
        { status: 'Basıldı', claim_token: null },
        { where: { id: clean, branch_id: branchId, status: 'Bekliyor' } }
    );
}

async function releaseJobs(branchId, ids, error) {
    const clean = idList(ids);
    if (!clean.length) return;
    const message = clip(error, 200) || 'Basılamadı';
    await PrintJob.update(
        {
            claimed_at: null,
            claim_token: null,
            next_attempt_at: new Date(Date.now() + RETRY_MS),
            last_error: message
        },
        { where: { id: clean, branch_id: branchId, status: 'Bekliyor' } }
    );
}

module.exports = {
    optionText,
    queueForTickets,
    dropWaiting,
    claimJobs,
    completeJobs,
    releaseJobs
};
