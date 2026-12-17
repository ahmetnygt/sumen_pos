const { Op } = require('sequelize');
const orderService = require('../services/orderService');
const { SystemLog, Table } = require('../models');
const { emitBranch, emitKitchen, emitStationPrint } = require('../utils/realtime');
const { queueForTickets } = require('../services/printService');
const { kitchenScope } = require('../services/stationService');
const { notifyItemOwners } = require('../utils/readyNotice');
const { rememberCancels, listCancels } = require('../utils/kitchenNotices');
const { beginIdempotent, finishIdempotent, abortIdempotent, replayIdempotent } = require('../services/idempotency');

// GÜVENLİK DUVARI: Token'dan isim gelmezse sistemi patlatmasın diye güvenli isim çekici
const getPersonnelName = (user) => {
    if (!user) return 'Sistem';
    const name = user.name || user.username || 'Personel';
    const role = user.role || 'Yetkisiz';
    return `${name} (${role})`;
};

exports.getActiveOrder = async (req, res) => {
    try {
        const order = await orderService.getActiveOrder(req.params.tableId, req.user.branch_id);
        res.status(200).json(order || null);
    } catch (error) {
        console.error('Aktif adisyon alınamadı:', error);
        res.status(500).json({ message: 'Adisyon alınamadı.' });
    }
};

const sendOrderError = (res, error) => {
    if (error.code === 'STOCK_SHORT') {
        return res.status(409).json({ code: 'STOCK_SHORT', message: error.message, shortages: error.shortages || [] });
    }
    return res.status(400).json({ message: error.message });
};

async function runIdempotent(req, res, work) {
    const gate = await beginIdempotent(req);
    if (gate.invalid) return res.status(400).json({ message: 'Geçersiz istek anahtarı.' });
    if (gate.replay) return replayIdempotent(res, gate.replay);
    if (gate.busy) return res.status(409).json({ code: 'IDEMPOTENT_PENDING', message: 'Bu sipariş hâlâ işleniyor.' });
    try {
        const payload = await work();
        await finishIdempotent(gate.row, 200, payload);
        return res.status(200).json(payload);
    } catch (error) {
        await abortIdempotent(gate.row);
        return sendOrderError(res, error);
    }
}

exports.addItem = async (req, res) => {
    try {
        const { productId, quantity, selectedOptions, optionIds, confirmShortage } = req.body;

        const orderItem = await orderService.addItemToOrder(
            req.params.tableId,
            req.user.id,
            productId,
            quantity,
            selectedOptions || optionIds,
            req.user.branch_id,
            req.user.company_id,
            confirmShortage === true
        );

        const table = await Table.findOne({ where: { id: req.params.tableId, branch_id: req.user.branch_id } });
        if (table) {
            await SystemLog.create({
                branch_id: req.user.branch_id,
                table_name: table.name,
                personnel: getPersonnelName(req.user),
                message: `${quantity}x ürün siparişi girildi.`,
                status: 'Siparişte'
            });
        }
        emitBranch(req, 'updateTables');
        emitBranch(req, 'updateDashboard');
        emitKitchen(req, orderItem.stationIds);
        if (orderItem.queued) emitStationPrint(req);

        res.status(200).json({ message: 'Sipariş eklendi.', orderItem });
    } catch (error) { sendOrderError(res, error); }
};

exports.addItems = async (req, res) => {
    return runIdempotent(req, res, async () => {
        const { items, confirmShortage } = req.body;
        const result = await orderService.addItemsToOrder(
            req.params.tableId,
            req.user.id,
            items,
            req.user.branch_id,
            req.user.company_id,
            confirmShortage === true
        );
        const table = await Table.findOne({ where: { id: req.params.tableId, branch_id: req.user.branch_id } });
        if (table) {
            await SystemLog.create({
                branch_id: req.user.branch_id,
                table_name: table.name,
                personnel: getPersonnelName(req.user),
                message: `${Array.isArray(items) ? items.length : 0} kalem sipariş girildi.`,
                status: 'Siparişte'
            });
        }
        emitBranch(req, 'updateTables');
        emitBranch(req, 'updateDashboard');
        emitKitchen(req, result.stationIds);
        if (result.queued) emitStationPrint(req);
        return result;
    });
};

exports.cancelItems = async (req, res) => {
    try {
        const result = await orderService.cancelOrderItems(req.body.itemIds, req.user.branch_id);
        const lines = result.cancelled || [];
        if (lines.length) {
            await SystemLog.create({
                branch_id: req.user.branch_id,
                table_name: lines[0].tableName,
                personnel: getPersonnelName(req.user),
                message: lines.map(line => `✕ ${line.quantity}x ${line.name} — ${Number(line.amount).toFixed(2)} ₺`).join(', '),
                status: 'İptal'
            });
        }
        emitBranch(req, 'updateTables');
        emitBranch(req, 'updateDashboard');
        const kitchenLines = lines.filter(line => !line.fast && line.stationIds?.length);
        if (kitchenLines.length) {
            rememberCancels(req.user.branch_id, kitchenLines);
            emitKitchen(req, kitchenLines.flatMap(line => line.stationIds));
        }
        res.status(200).json(result);
    } catch (error) { res.status(400).json({ message: error.message }); }
};

exports.cancelItem = async (req, res) => {
    try {
        const result = await orderService.cancelOrderItem(req.params.itemId, req.user.branch_id);
        const line = result.cancelled;
        if (line) {
            await SystemLog.create({
                branch_id: req.user.branch_id,
                table_name: line.tableName,
                personnel: getPersonnelName(req.user),
                message: `✕ ${line.quantity}x ${line.name} — ${Number(line.amount).toFixed(2)} ₺`,
                status: 'İptal'
            });
        }
        emitBranch(req, 'updateTables');
        emitBranch(req, 'updateDashboard');
        if (line && !line.fast && line.stationIds?.length) {
            rememberCancels(req.user.branch_id, [line]);
            emitKitchen(req, line.stationIds);
        }
        res.status(200).json(result);
    } catch (error) { res.status(400).json({ message: error.message }); }
};

exports.applyDiscount = async (req, res) => {
    try {
        const { type, value } = req.body;
        const result = await orderService.applyDiscount(req.params.tableId, type, value, req.user.branch_id);

        const table = await Table.findOne({ where: { id: req.params.tableId, branch_id: req.user.branch_id } });
        if (table) {
            await SystemLog.create({
                branch_id: req.user.branch_id,
                table_name: table.name,
                personnel: getPersonnelName(req.user),
                message: `₺${result.discount_amount} İskonto uygulandı.`,
                status: 'İskonto'
            });
        }
        emitBranch(req, 'updateDashboard');

        res.status(200).json(result);
    } catch (error) { res.status(400).json({ message: error.message }); }
};

exports.payOrder = async (req, res) => {
    try {
        const { pay_amount, payment_method, paidItems } = req.body;
        const result = await orderService.processPayment(req.params.tableId, pay_amount, payment_method, paidItems, req.user.branch_id, req.user.id);

        const table = await Table.findOne({ where: { id: req.params.tableId, branch_id: req.user.branch_id } });
        if (table) {
            await SystemLog.create({
                branch_id: req.user.branch_id,
                table_name: table.name,
                personnel: getPersonnelName(req.user),
                message: result.isFullyPaid ? 'HESAP KAPATILDI.' : `₺${pay_amount} kısmi tahsilat.`,
                status: result.isFullyPaid ? 'Kapatıldı' : 'Ödendi'
            });
        }

        emitBranch(req, 'updateTables');
        emitBranch(req, 'updateDashboard');

        res.status(200).json(result);
    } catch (error) { res.status(400).json({ message: error.message }); }
};

exports.moveTableOrder = async (req, res) => {
    try {
        const result = await orderService.moveOrder(req.params.tableId, req.body.targetTableId, req.user.branch_id);
        await SystemLog.create({
            branch_id: req.user.branch_id,
            table_name: result.sourceName,
            personnel: getPersonnelName(req.user),
            message: `Hesap ${result.targetName} masasına taşındı.`,
            status: 'Taşındı'
        });
        emitBranch(req, 'updateTables');
        emitBranch(req, 'updateDashboard');
        res.status(200).json(result);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
};

exports.mergeTableOrders = async (req, res) => {
    try {
        const result = await orderService.mergeOrders(
            req.params.tableId,
            req.body.targetTableId,
            req.body.mode,
            req.user.branch_id,
            req.user.id
        );
        const source = await Table.findOne({ where: { id: req.params.tableId, branch_id: req.user.branch_id } });
        const other = await Table.findOne({ where: { id: req.body.targetTableId, branch_id: req.user.branch_id } });
        await SystemLog.create({
            branch_id: req.user.branch_id,
            table_name: source?.name || 'Masa',
            personnel: getPersonnelName(req.user),
            message: `Hesap ${other?.name || 'masa'} ile birleştirildi.`,
            status: 'Birleştirildi'
        });
        emitBranch(req, 'updateTables');
        emitBranch(req, 'updateDashboard');
        res.status(200).json(result);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
};

exports.getLiveSummary = async (req, res) => {
    try {
        const recentLogs = await SystemLog.findAll({
            where: { branch_id: req.user.branch_id },
            limit: 25,
            order: [['id', 'DESC']]
        });

        const logs = recentLogs.map(log => ({
            id: `log-${log.id}`,
            time: log.created_at || log.createdAt || new Date(),
            table: log.table_name,
            personnel: log.personnel,
            message: log.message,
            status: log.status
        }));

        res.status(200).json({ logs });
    } catch (error) {
        console.error("Radar Verisi Çekilemedi:", error);
        res.status(500).json({ message: 'Özet alınamadı' });
    }
};

// --- MUTFAK (KDS) MOTORU ---

const ticketItemInclude = (itemWhere) => {
    const { Product, User, Order, Table, OrderItem } = require('../models');
    const include = {
        model: OrderItem,
        required: true,
        include: [
            { model: Product, attributes: ['id', 'name', 'instructions'] },
            { model: User, attributes: ['id', 'name', 'surname'] },
            { model: Order, required: true, include: [{ model: Table, attributes: ['name'] }] }
        ]
    };
    if (itemWhere) include.where = itemWhere;
    return include;
};

function presentTicket(ticket) {
    const item = ticket.OrderItem;
    return {
        id: ticket.id,
        order_item_id: item.id,
        station_id: ticket.station_id,
        station_name: ticket.Station?.name || '',
        quantity: item.quantity,
        note: item.note || '',
        selected_options: item.selected_options,
        created_at: item.created_at || item.createdAt,
        updated_at: ticket.updated_at || ticket.updatedAt,
        user_id: item.user_id,
        Product: item.Product,
        User: item.User,
        Order: item.Order
    };
}

function seesStation(scope, stationId) {
    return scope.stationIds.map(Number).includes(Number(stationId));
}

function fastOrder(order) {
    return order?.is_fast_sale === true || order?.is_fast_sale === 1;
}

function showsOnKitchen(ticket) {
    const item = ticket.OrderItem;
    if (!item) return false;
    if (item.status === 'Siparişte') return true;
    return fastOrder(item.Order) && item.status === 'Ödendi';
}

async function finishTicket(ticket, transaction) {
    const { OrderTicket, OrderItem } = require('../models');
    await ticket.update({ status: 'Hazır' }, { transaction });
    const pending = await OrderTicket.count({
        where: { order_item_id: ticket.order_item_id, status: 'Siparişte' },
        transaction
    });
    if (pending > 0) return null;
    const item = await OrderItem.findByPk(ticket.order_item_id, {
        transaction,
        include: ticketItemInclude().include
    });
    if (!item) return null;
    if (item.status === 'Ödendi') return fastOrder(item.Order) ? item : null;
    if (item.status !== 'Siparişte') return null;
    await item.update({ status: 'Hazır' }, { transaction });
    return item;
}

exports.getKitchenOrders = async (req, res) => {
    try {
        const { OrderTicket, Station } = require('../models');
        const scope = await kitchenScope(req.user);
        if (scope.unassigned || !scope.stationIds.length) {
            return res.status(200).json({
                items: [],
                cancelled: [],
                unassigned: scope.unassigned,
                stations: scope.stations
            });
        }
        const tickets = await OrderTicket.findAll({
            where: { branch_id: req.user.branch_id, status: 'Siparişte', station_id: scope.stationIds },
            include: [
                { model: Station, attributes: ['id', 'name'] },
                ticketItemInclude()
            ],
            order: [['id', 'ASC']]
        });
        const visibleTickets = tickets.filter(showsOnKitchen);
        const visible = new Set(scope.stationIds.map(Number));
        const cancelled = listCancels(req.user.branch_id).filter(row => (
            (row.stationIds || []).some(id => visible.has(Number(id)))
        ));
        res.status(200).json({
            items: visibleTickets.map(presentTicket),
            cancelled,
            unassigned: false,
            stations: scope.stations
        });
    } catch (error) {
        console.error('Mutfak siparişleri alınamadı:', error);
        res.status(500).json({ message: 'Mutfak siparişleri alınamadı.' });
    }
};

async function readyTickets(req, ticketIds) {
    const { OrderTicket, Station, sequelize } = require('../models');
    const scope = await kitchenScope(req.user);
    if (scope.unassigned) {
        const error = new Error('İstasyon atanmadı.');
        error.status = 403;
        throw error;
    }
    const ids = [...new Set(ticketIds.map(id => parseInt(id, 10)).filter(Number.isInteger))];
    if (!ids.length) {
        const error = new Error('Ürün seçilmedi');
        error.status = 400;
        throw error;
    }
    const transaction = await sequelize.transaction();
    try {
        const tickets = await OrderTicket.findAll({
            where: { id: ids, branch_id: req.user.branch_id, status: 'Siparişte' },
            include: [{ model: Station, attributes: ['id', 'name'] }],
            transaction,
            lock: transaction.LOCK.UPDATE
        });
        if (tickets.length !== ids.length) {
            const error = new Error('Seçilen fişler bu şubeye ait değil.');
            error.status = 403;
            throw error;
        }
        if (tickets.some(ticket => !seesStation(scope, ticket.station_id))) {
            const error = new Error('Bu istasyonun fişi hazır işaretlenemez.');
            error.status = 403;
            throw error;
        }
        const readyItems = [];
        for (const ticket of tickets) {
            const item = await finishTicket(ticket, transaction);
            if (item) readyItems.push(item);
        }
        await transaction.commit();
        return {
            stationIds: tickets.map(ticket => ticket.station_id),
            readyItems
        };
    } catch (error) {
        await transaction.rollback();
        throw error;
    }
}

exports.markItemReady = async (req, res) => {
    try {
        const result = await readyTickets(req, [req.params.itemId]);
        emitKitchen(req, result.stationIds);
        emitBranch(req, 'updateTables');
        if (result.readyItems.length) await notifyItemOwners(req, result.readyItems);
        res.status(200).json({ message: 'Sipariş hazır olarak işaretlendi.' });
    } catch (error) {
        console.error('Sipariş hazır işaretlenemedi:', error);
        res.status(error.status || 400).json({ message: error.message });
    }
};

exports.markBulkReady = async (req, res) => {
    try {
        const result = await readyTickets(req, req.body.itemIds || []);
        emitKitchen(req, result.stationIds);
        emitBranch(req, 'updateTables');
        if (result.readyItems.length) await notifyItemOwners(req, result.readyItems);
        res.status(200).json({ message: 'Tümü hazır' });
    } catch (error) {
        console.error('Toplu hazır hatası:', error);
        res.status(error.status || 500).json({ message: error.message || 'Siparişler hazır işaretlenemedi.' });
    }
};

exports.recallItem = async (req, res) => {
    try {
        const { OrderTicket, OrderItem, Station, sequelize } = require('../models');
        const scope = await kitchenScope(req.user);
        const transaction = await sequelize.transaction();
        try {
            const ticket = await OrderTicket.findOne({
                where: { id: req.params.itemId, branch_id: req.user.branch_id },
                include: [{ model: Station, attributes: ['id', 'name'] }, { model: OrderItem }],
                transaction,
                lock: transaction.LOCK.UPDATE
            });
            if (!ticket) {
                await transaction.rollback();
                return res.status(404).json({ message: 'Sipariş bulunamadı.' });
            }
            if (!seesStation(scope, ticket.station_id)) {
                await transaction.rollback();
                return res.status(403).json({ message: 'Bu fiş geri alınamaz.' });
            }
            if (ticket.status !== 'Hazır') {
                await transaction.rollback();
                return res.status(400).json({ message: 'Bu satır geri alınamaz.' });
            }
            const item = ticket.OrderItem;
            if (!item || item.status === 'Ödendi' || item.status === 'İptal') {
                await transaction.rollback();
                return res.status(400).json({ message: 'Ödenmiş satır geri alınamaz.' });
            }
            await ticket.update({ status: 'Siparişte' }, { transaction });
            await item.update({ status: 'Siparişte', served_at: null }, { transaction });
            await transaction.commit();
            emitKitchen(req, [ticket.station_id]);
            emitBranch(req, 'updateTables');
            res.status(200).json({ message: 'Satır fişe alındı.' });
        } catch (error) {
            await transaction.rollback();
            throw error;
        }
    } catch (error) {
        console.error('Satır geri alınamadı:', error);
        res.status(400).json({ message: 'Satır geri alınamadı.' });
    }
};

exports.reprintTicket = async (req, res) => {
    try {
        const { OrderTicket, OrderItem, Station, Product, Order, Table } = require('../models');
        const scope = await kitchenScope(req.user);
        if (scope.unassigned) return res.status(403).json({ message: 'İstasyon atanmadı.' });
        const ticket = await OrderTicket.findOne({
            where: { id: req.params.itemId, branch_id: req.user.branch_id },
            include: [
                { model: Station, attributes: ['id', 'name'] },
                {
                    model: OrderItem,
                    required: true,
                    include: [
                        { model: Product, attributes: ['name'] },
                        { model: Order, include: [{ model: Table, attributes: ['name'] }] }
                    ]
                }
            ]
        });
        if (!ticket) return res.status(404).json({ message: 'Sipariş bulunamadı.' });
        if (!seesStation(scope, ticket.station_id)) return res.status(403).json({ message: 'Bu fiş basılamaz.' });
        const item = ticket.OrderItem;
        const order = item.Order;
        const fast = order?.is_fast_sale === true || order?.is_fast_sale === 1;
        const queued = await queueForTickets([{
            ticket,
            quantity: item.quantity,
            place: fast ? 'Hızlı satış' : (order?.Table?.name || 'Masa'),
            stationName: ticket.Station?.name || '',
            productName: item.Product?.name || 'Ürün',
            optionsText: optionText(item.selected_options),
            note: item.note,
            slipAt: item.created_at || item.createdAt || new Date(),
            isCopy: true
        }]);
        if (!queued) return res.status(400).json({ message: 'İstasyona bağlı yazıcı yok.' });
        emitStationPrint(req);
        res.status(200).json({ message: 'Kopya kuyruğa alındı.' });
    } catch (error) {
        console.error('Fiş kuyruğa alınamadı:', error);
        res.status(error.status || 500).json({ message: error.status ? error.message : 'Fiş kuyruğa alınamadı.' });
    }
};

exports.getKitchenHistory = async (req, res) => {
    try {
        const { OrderTicket, Station } = require('../models');
        const scope = await kitchenScope(req.user);
        if (scope.unassigned || !scope.stationIds.length) return res.status(200).json([]);
        const history = await OrderTicket.findAll({
            where: { status: 'Hazır', branch_id: req.user.branch_id, station_id: scope.stationIds },
            limit: 20,
            order: [['updated_at', 'DESC']],
            include: [
                { model: Station, attributes: ['id', 'name'] },
                ticketItemInclude()
            ]
        });
        res.status(200).json(history.map(presentTicket));
    } catch (error) {
        console.error('Mutfak geçmişi alınamadı:', error);
        res.status(500).json({ message: 'Mutfak geçmişi alınamadı.' });
    }
};

const FAST_TABLE = 'GEL-AL (Masasız)';

exports.getFastSale = async (req, res) => {
    try {
        const order = await orderService.getFastSale(req.user.branch_id, req.user.id);
        res.status(200).json(order);
    } catch (error) {
        console.error('Hızlı satış alınamadı:', error);
        res.status(500).json({ message: 'Adisyon alınamadı.' });
    }
};

exports.addFastItems = async (req, res) => {
    return runIdempotent(req, res, async () => {
        const { items, confirmShortage } = req.body;
        const order = await orderService.addFastItems(
            req.user.id,
            items,
            req.user.branch_id,
            req.user.company_id,
            confirmShortage === true
        );
        await SystemLog.create({
            branch_id: req.user.branch_id,
            table_name: FAST_TABLE,
            personnel: getPersonnelName(req.user),
            message: `${Array.isArray(items) ? items.length : 0} kalem sipariş girildi.`,
            status: 'Siparişte'
        });
        emitBranch(req, 'updateDashboard');
        return { order };
    });
};

exports.discountFastSale = async (req, res) => {
    try {
        const { type, value } = req.body;
        const result = await orderService.discountFastSale(type, value, req.user.branch_id, req.user.id);
        await SystemLog.create({
            branch_id: req.user.branch_id,
            table_name: FAST_TABLE,
            personnel: getPersonnelName(req.user),
            message: `₺${Number(result.discount_amount).toFixed(2)} iskonto uygulandı.`,
            status: 'İskonto'
        });
        emitBranch(req, 'updateDashboard');
        res.status(200).json(result);
    } catch (error) { res.status(400).json({ message: error.message }); }
};

exports.payFastSale = async (req, res) => {
    try {
        const { pay_amount, payment_method, paidItems } = req.body;
        const result = await orderService.payFastSale(pay_amount, payment_method, req.user.branch_id, req.user.id, paidItems);
        await SystemLog.create({
            branch_id: req.user.branch_id,
            table_name: FAST_TABLE,
            personnel: getPersonnelName(req.user),
            message: result.isFullyPaid ? 'HESAP KAPATILDI.' : `${payment_method} tahsil: ₺${Number(pay_amount).toFixed(2)}`,
            status: result.isFullyPaid ? 'Kapatıldı' : 'Ödendi'
        });
        emitBranch(req, 'updateDashboard');
        emitKitchen(req, result.stationIds);
        if (result.queued) emitStationPrint(req);
        res.status(200).json(result);
    } catch (error) { res.status(400).json({ message: error.message }); }
};

exports.decreaseFastItem = async (req, res) => {
    try {
        const result = await orderService.decreaseFastItem(req.params.itemId, req.user.branch_id, req.user.id);
        await SystemLog.create({
            branch_id: req.user.branch_id,
            table_name: FAST_TABLE,
            personnel: getPersonnelName(req.user),
            message: `✕ 1x ${result.name} — ${Number(result.amount).toFixed(2)} ₺`,
            status: 'İptal'
        });
        if (result.isFullyPaid) {
            await SystemLog.create({
                branch_id: req.user.branch_id,
                table_name: FAST_TABLE,
                personnel: getPersonnelName(req.user),
                message: 'HESAP KAPATILDI.',
                status: 'Kapatıldı'
            });
        }
        emitBranch(req, 'updateDashboard');
        res.status(200).json(result);
    } catch (error) { res.status(400).json({ message: error.message }); }
};

function optionText(value) {
    let current = value;
    for (let i = 0; i < 2 && typeof current === 'string'; i += 1) {
        try { current = JSON.parse(current); } catch (error) { return ''; }
    }
    if (!Array.isArray(current)) return '';
    return current.map(opt => opt && opt.name).filter(Boolean).join(', ');
}

function placeName(order) {
    if (order?.Table?.name) return order.Table.name;
    return 'Hızlı satış';
}

function presentMineItem(row) {
    const order = row.Order;
    return {
        id: row.id,
        at: row.createdAt || row.created_at,
        table_id: order ? order.table_id : null,
        table_name: placeName(order),
        name: row.Product ? row.Product.name : '',
        quantity: row.quantity,
        options: optionText(row.selected_options),
        status: row.status
    };
}

function todayBounds() {
    const now = new Date();
    return {
        start: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0),
        end: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
    };
}

function mineInclude() {
    const { Product, Order, Table } = require('../models');
    return [
        { model: Product, attributes: ['name'] },
        { model: Order, include: [{ model: Table, attributes: ['name'] }] }
    ];
}

exports.markItemServed = async (req, res) => {
    try {
        const { OrderItem } = require('../models');
        const item = await OrderItem.findOne({
            where: {
                id: req.params.itemId,
                branch_id: req.user.branch_id,
                user_id: req.user.id
            }
        });
        if (!item) return res.status(404).json({ message: 'Sipariş bulunamadı.' });
        if (item.status !== 'Hazır') return res.status(400).json({ message: 'Henüz hazır değil.' });
        if (!item.served_at) await item.update({ served_at: new Date() });
        res.status(200).json({ message: 'Servis edildi.' });
    } catch (error) {
        console.error('Sipariş götürülemedi:', error);
        res.status(400).json({ message: 'Sipariş götürülemedi.' });
    }
};

exports.listMyPending = async (req, res) => {
    try {
        const { Op } = require('sequelize');
        const { OrderItem } = require('../models');
        const rows = await OrderItem.findAll({
            where: {
                user_id: req.user.id,
                branch_id: req.user.branch_id,
                served_at: null,
                status: { [Op.in]: ['Siparişte', 'Hazır'] }
            },
            include: mineInclude(),
            order: [['created_at', 'ASC']]
        });
        res.status(200).json(rows.map(presentMineItem));
    } catch (error) {
        console.error('Bekleyen siparişler alınamadı:', error);
        res.status(500).json({ message: 'Bekleyen siparişler alınamadı.' });
    }
};

exports.listMyToday = async (req, res) => {
    try {
        const { Op } = require('sequelize');
        const { OrderItem, OrderPayment, Order, Table } = require('../models');
        const { start, end } = todayBounds();
        const span = { [Op.between]: [start, end] };
        const items = await OrderItem.findAll({
            where: { user_id: req.user.id, branch_id: req.user.branch_id, created_at: span },
            include: mineInclude(),
            order: [['created_at', 'DESC']]
        });
        const payments = await OrderPayment.findAll({
            where: { user_id: req.user.id, branch_id: req.user.branch_id, created_at: span },
            include: [{ model: Order, include: [{ model: Table, attributes: ['name'] }] }],
            order: [['created_at', 'DESC']]
        });
        res.status(200).json({
            items: items.map(presentMineItem),
            payments: payments.map(row => ({
                id: row.id,
                at: row.createdAt || row.created_at,
                table_name: placeName(row.Order),
                method: row.method,
                amount: Number(row.amount)
            }))
        });
    } catch (error) {
        console.error('Günlük geçmiş alınamadı:', error);
        res.status(500).json({ message: 'Günlük geçmiş alınamadı.' });
    }
};