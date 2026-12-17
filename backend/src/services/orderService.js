const { Op } = require('sequelize');
const {
    Order, OrderItem, OrderPayment, Product, ProductOption, ProductOptionGroup,
    Table, Recipe, BranchStock, Ingredient, OrderTicket, sequelize
} = require('../models');
const { openStationIds } = require('./stationService');
const { queueForTickets, dropWaiting, optionText } = require('./printService');

const MONEY_TOLERANCE = 0.01;
const PAYABLE_STATUSES = ['Siparişte', 'Hazır'];

function roundMoney(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return NaN;
    return Math.round((amount + Number.EPSILON) * 100) / 100;
}

async function recordPayment(orderId, branchId, amount, method, userId, transaction) {
    const paid = roundMoney(amount);
    if (!(paid > MONEY_TOLERANCE)) return;
    if (method !== 'Nakit' && method !== 'Kredi Kartı') return;
    await OrderPayment.create({
        order_id: orderId,
        branch_id: branchId,
        user_id: userId || null,
        amount: paid,
        method
    }, { transaction });
}

function parseStoredOptions(value) {
    let current = value;
    for (let i = 0; i < 2 && typeof current === 'string'; i += 1) {
        try { current = JSON.parse(current); } catch (error) { return []; }
    }
    return Array.isArray(current) ? current : [];
}

function optionKey(options) {
    return parseStoredOptions(options).map(opt => Number(opt.id)).filter(Number.isInteger).sort((a, b) => a - b).join(',');
}

function optionIdsFromItem(rawItem) {
    if (Array.isArray(rawItem.optionIds)) {
        return rawItem.optionIds.map(id => parseInt(id, 10)).filter(Number.isInteger);
    }
    const options = rawItem.selectedOptions || rawItem.selected_options || [];
    return options.map(opt => parseInt(typeof opt === 'object' && opt ? opt.id : opt, 10)).filter(Number.isInteger);
}

function stockShortError(shortages) {
    const error = new Error('Stok yetersiz.');
    error.code = 'STOCK_SHORT';
    error.shortages = shortages;
    return error;
}

async function resolveLine(companyId, rawItem, transaction) {
    const productId = parseInt(rawItem.productId || rawItem.id, 10);
    const quantity = Number(rawItem.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1) {
        throw new Error('Adet 1 veya daha büyük bir tam sayı olmalıdır.');
    }

    const product = await Product.findOne({
        where: { id: productId, company_id: companyId, is_active: true },
        include: [{ model: ProductOptionGroup, include: [ProductOption] }],
        transaction
    });
    if (!product) throw new Error('Ürün bulunamadı.');

    const optionIds = optionIdsFromItem(rawItem);
    if (new Set(optionIds).size !== optionIds.length) {
        throw new Error('Aynı opsiyon iki kez seçilemez.');
    }

    const groups = product.ProductOptionGroups || [];
    const optionById = new Map();
    for (const group of groups) {
        for (const opt of group.ProductOptions || []) optionById.set(opt.id, { opt, group });
    }

    const selected = optionIds.map(id => {
        const found = optionById.get(id);
        if (!found) throw new Error('Seçenek bu ürüne ait değil.');
        return found;
    });

    for (const group of groups) {
        if (group.type !== 'secim' || !(group.ProductOptions || []).length) continue;
        const picked = selected.filter(entry => entry.group.id === group.id);
        if (picked.length !== 1) throw new Error(`${group.name} için bir seçim zorunlu.`);
    }

    const selectedOptions = selected
        .map(entry => ({
            id: entry.opt.id,
            name: entry.opt.name,
            price_diff: roundMoney(entry.opt.price_diff || 0)
        }))
        .sort((a, b) => a.id - b.id);
    const unitPrice = roundMoney(roundMoney(product.price) + selectedOptions.reduce((sum, opt) => sum + opt.price_diff, 0));
    const note = String(rawItem.note || '').trim().slice(0, 200);
    return { product, quantity, selectedOptions, unitPrice, note };
}

async function recipeDeltas(lines, transaction) {
    const deltas = new Map();
    for (const line of lines) {
        const baseRecipes = await Recipe.findAll({
            where: { product_id: line.product.id, option_id: null },
            transaction
        });
        for (const recipe of baseRecipes) {
            const used = parseFloat(recipe.amount_used) * line.quantity;
            deltas.set(recipe.ingredient_id, (deltas.get(recipe.ingredient_id) || 0) - used);
        }
        for (const opt of line.selectedOptions) {
            const optRecipes = await Recipe.findAll({ where: { option_id: opt.id }, transaction });
            for (const recipe of optRecipes) {
                const used = parseFloat(recipe.amount_used) * line.quantity;
                deltas.set(recipe.ingredient_id, (deltas.get(recipe.ingredient_id) || 0) - used);
            }
        }
    }
    return deltas;
}

async function incrementStock(branchId, ingredientId, delta, transaction) {
    const [row] = await BranchStock.findOrCreate({
        where: { branch_id: branchId, ingredient_id: ingredientId },
        defaults: { stock_amount: 0 },
        transaction
    });
    await row.increment('stock_amount', { by: delta, transaction });
    return row;
}

async function applyStockDeltas(branchId, deltas, confirmShortage, transaction) {
    const shortages = [];
    const prepared = [];
    for (const [ingredientId, delta] of deltas) {
        const [row] = await BranchStock.findOrCreate({
            where: { branch_id: branchId, ingredient_id: ingredientId },
            defaults: { stock_amount: 0 },
            transaction
        });
        const have = roundMoney(row.stock_amount || 0);
        if (have + delta < -0.001) {
            const ingredient = await Ingredient.findByPk(ingredientId, { transaction });
            shortages.push({
                name: ingredient?.name || 'Hammadde',
                unit: ingredient?.unit || '',
                need: roundMoney(Math.abs(delta)),
                have
            });
        }
        prepared.push({ ingredientId, delta });
    }
    if (shortages.length && !confirmShortage) throw stockShortError(shortages);
    for (const { ingredientId, delta } of prepared) {
        await incrementStock(branchId, ingredientId, delta, transaction);
    }
}

function isFastOrder(order) {
    return order?.is_fast_sale === true || order?.is_fast_sale === 1;
}

async function openPaidLineTickets(branchId, items, transaction) {
    const stationIds = new Set();
    const opened = [];
    for (const item of items) {
        if (!item) continue;
        const openIds = await openStationIds(branchId, item.product_id, transaction);
        for (const stationId of openIds) {
            const [ticket, created] = await OrderTicket.findOrCreate({
                where: { order_item_id: item.id, station_id: stationId },
                defaults: {
                    order_item_id: item.id,
                    station_id: stationId,
                    branch_id: branchId,
                    status: 'Siparişte'
                },
                transaction
            });
            if (!created) continue;
            stationIds.add(stationId);
            opened.push({ ticket, item });
        }
    }
    if (!opened.length) return { stationIds: [...stationIds], queued: 0 };
    const products = await Product.findAll({
        where: { id: [...new Set(opened.map(row => row.item.product_id))] },
        attributes: ['id', 'name'],
        transaction
    });
    const names = new Map(products.map(product => [product.id, product.name]));
    const slipAt = new Date();
    const queued = await queueForTickets(opened.map(({ ticket, item }) => ({
        ticket,
        quantity: item.quantity,
        place: 'Hızlı satış',
        productName: names.get(item.product_id),
        optionsText: optionText(item.selected_options),
        note: item.note,
        slipAt,
        isCopy: false
    })), transaction);
    return { stationIds: [...stationIds], queued };
}

async function appendResolvedLines(order, userId, branchId, lines, transaction) {
    let added = 0;
    const stationIds = new Set();
    const slips = [];
    const fast = isFastOrder(order);
    let place = 'Masa';
    if (!fast && order.table_id) {
        const table = await Table.findOne({
            where: { id: order.table_id, branch_id: branchId },
            attributes: ['name'],
            transaction
        });
        place = table?.name || 'Masa';
    }
    for (const line of lines) {
        const existingItems = await OrderItem.findAll({
            where: { order_id: order.id, product_id: line.product.id, status: 'Siparişte' },
            transaction
        });
        const wantedKey = optionKey(line.selectedOptions);
        const note = String(line.note || '').trim();
        const sameItem = existingItems.find(item => optionKey(item.selected_options) === wantedKey && String(item.note || '').trim() === note);
        if (sameItem) {
            await sameItem.increment('quantity', { by: line.quantity, transaction });
            if (!fast) {
                await OrderTicket.update(
                    { status: 'Siparişte' },
                    { where: { order_item_id: sameItem.id, status: 'Hazır' }, transaction }
                );
                const tickets = await OrderTicket.findAll({
                    where: { order_item_id: sameItem.id },
                    transaction
                });
                const slipAt = new Date();
                tickets.forEach(ticket => stationIds.add(ticket.station_id));
                tickets.forEach(ticket => slips.push({
                    ticket,
                    quantity: line.quantity,
                    place,
                    productName: line.product.name,
                    optionsText: optionText(line.selectedOptions),
                    note,
                    slipAt,
                    isCopy: false
                }));
            }
        } else {
            const created = await OrderItem.create({
                order_id: order.id,
                branch_id: branchId,
                user_id: userId,
                product_id: line.product.id,
                price: line.unitPrice,
                quantity: line.quantity,
                status: 'Siparişte',
                note,
                selected_options: line.selectedOptions.length ? line.selectedOptions : null
            }, { transaction });
            if (!fast) {
                const openIds = await openStationIds(branchId, line.product.id, transaction);
                if (openIds.length) {
                    await OrderTicket.bulkCreate(openIds.map(stationId => ({
                        order_item_id: created.id,
                        station_id: stationId,
                        branch_id: branchId,
                        status: 'Siparişte'
                    })), { transaction });
                    const tickets = await OrderTicket.findAll({
                        where: { order_item_id: created.id },
                        transaction
                    });
                    const slipAt = new Date();
                    tickets.forEach(ticket => stationIds.add(ticket.station_id));
                    tickets.forEach(ticket => slips.push({
                        ticket,
                        quantity: line.quantity,
                        place,
                        productName: line.product.name,
                        optionsText: optionText(line.selectedOptions),
                        note,
                        slipAt,
                        isCopy: false
                    }));
                }
            }
        }
        added = roundMoney(added + (line.unitPrice * line.quantity));
    }
    const queued = await queueForTickets(slips, transaction);
    await order.increment('total_amount', { by: added, transaction });
    return { stationIds: [...stationIds], queued };
}

async function findSeat(tableId, branchId, transaction) {
    const id = parseInt(tableId, 10);
    if (!Number.isInteger(id)) return null;
    return Table.findOne({ where: { id, branch_id: branchId }, transaction });
}

async function findOpenOrder(tableId, branchId, transaction, lock) {
    const seat = await findSeat(tableId, branchId, transaction);
    if (!seat) return null;
    const homeId = seat.joined_table_id || seat.id;
    return Order.findOne({
        where: { table_id: homeId, branch_id: branchId, status: 'Açık' },
        transaction,
        lock: lock && transaction ? transaction.LOCK.UPDATE : undefined
    });
}

async function releaseGroup(ownerId, branchId, transaction) {
    if (!ownerId) return;
    await Table.update(
        { status: 'Boş', joined_table_id: null },
        { where: { id: ownerId, branch_id: branchId }, transaction }
    );
    await Table.update(
        { status: 'Boş', joined_table_id: null },
        { where: { joined_table_id: ownerId, branch_id: branchId }, transaction }
    );
}

async function pointGroupAt(oldHomeId, newHomeId, branchId, transaction) {
    if (!oldHomeId || oldHomeId === newHomeId) return;
    await Table.update(
        { joined_table_id: newHomeId, status: 'Dolu' },
        {
            where: {
                branch_id: branchId,
                id: { [Op.ne]: newHomeId },
                [Op.or]: [{ id: oldHomeId }, { joined_table_id: oldHomeId }]
            },
            transaction
        }
    );
}

async function occupyHome(tableId, branchId, transaction) {
    await Table.update(
        { status: 'Dolu', joined_table_id: null },
        { where: { id: tableId, branch_id: branchId }, transaction }
    );
}

async function absorbOrder(donor, survivor, transaction) {
    if (!donor || !survivor || donor.id === survivor.id) return null;
    const donorHome = donor.table_id;
    await OrderItem.update({ order_id: survivor.id }, { where: { order_id: donor.id }, transaction });
    await OrderPayment.update({ order_id: survivor.id }, { where: { order_id: donor.id }, transaction });
    const total = roundMoney(parseFloat(survivor.total_amount || 0) + parseFloat(donor.total_amount || 0));
    const paid = roundMoney(parseFloat(survivor.paid_amount || 0) + parseFloat(donor.paid_amount || 0));
    let discount = roundMoney(parseFloat(survivor.discount_amount || 0) + parseFloat(donor.discount_amount || 0));
    const unpaid = roundMoney(Math.max(0, total - paid));
    if (discount > unpaid) discount = unpaid;
    await survivor.update({ total_amount: total, paid_amount: paid, discount_amount: discount }, { transaction });
    await donor.destroy({ transaction });
    return donorHome;
}

async function claimHome(order, homeTable, branchId, transaction) {
    const oldHome = order.table_id;
    if (oldHome === homeTable.id) {
        await occupyHome(homeTable.id, branchId, transaction);
        return;
    }
    await order.update({ table_id: homeTable.id }, { transaction });
    await pointGroupAt(oldHome, homeTable.id, branchId, transaction);
    await occupyHome(homeTable.id, branchId, transaction);
}

exports.getActiveOrder = async (tableId, branchId) => {
    const table = await findSeat(tableId, branchId);
    if (!table) return null;
    const order = await Order.findOne({
        where: { table_id: table.joined_table_id || table.id, branch_id: branchId, status: 'Açık' },
        include: [{ model: OrderItem, include: [Product] }]
    });
    if (!order) {
        return {
            table_name: table.name,
            OrderItems: [],
            total_amount: 0,
            paid_amount: 0,
            discount_amount: 0
        };
    }
    const payload = order.toJSON();
    payload.table_name = table.name;
    return payload;
};

async function writeTableItems(tableId, userId, items, branchId, companyId, confirmShortage) {
    if (!Array.isArray(items) || items.length === 0) throw new Error('Sipariş kalemi yok.');
    const t = await sequelize.transaction();
    try {
        const seat = await findSeat(tableId, branchId, t);
        if (!seat) throw new Error('Masa bu şubeye ait değil.');
        const homeId = seat.joined_table_id || seat.id;
        let order = await Order.findOne({
            where: { table_id: homeId, branch_id: branchId, status: 'Açık' },
            transaction: t,
            lock: t.LOCK.UPDATE
        });
        if (!order) {
            order = await Order.create({
                table_id: homeId,
                branch_id: branchId,
                user_id: userId,
                status: 'Açık',
                total_amount: 0
            }, { transaction: t });
            await Table.update({ status: 'Dolu' }, { where: { id: homeId, branch_id: branchId }, transaction: t });
        }

        const lines = [];
        for (const item of items) lines.push(await resolveLine(companyId, item, t));
        await applyStockDeltas(branchId, await recipeDeltas(lines, t), confirmShortage, t);
        const printed = await appendResolvedLines(order, userId, branchId, lines, t);
        await t.commit();
        return { message: 'Sipariş başarıyla işlendi.', stationIds: printed.stationIds, queued: printed.queued };
    } catch (error) {
        await t.rollback();
        if (error.code === 'STOCK_SHORT') throw error;
        throw new Error(error.message || 'Sipariş eklenemedi.');
    }
}

exports.addItemToOrder = async (tableId, userId, productId, quantity, selectedOptions, branchId, companyId, confirmShortage = false) => {
    return writeTableItems(tableId, userId, [{ productId, quantity, selectedOptions }], branchId, companyId, confirmShortage);
};

exports.addItemsToOrder = async (tableId, userId, items, branchId, companyId, confirmShortage = false) => {
    return writeTableItems(tableId, userId, items, branchId, companyId, confirmShortage);
};

// YENİ: SATIR İPTALİ (Stoku geri koyar, hesaptan düşer)
async function cancelOne(itemId, branchId, t) {
        const item = await OrderItem.findOne({
            where: { id: itemId, branch_id: branchId },
            include: [{ model: Product, attributes: ['name'] }],
            transaction: t
        });
        if (!item || !PAYABLE_STATUSES.includes(item.status)) throw new Error('İptal edilecek uygun ürün bulunamadı.');

        const order = await Order.findByPk(item.order_id, { transaction: t, lock: t.LOCK.UPDATE });
        if (!order || order.status !== 'Açık') throw new Error('Açık adisyon yok.');

        const itemTotal = roundMoney(parseFloat(item.price) * item.quantity);
        const paid = roundMoney(order.paid_amount || 0);
        let newTotal = roundMoney(parseFloat(order.total_amount) - itemTotal);

        if (newTotal + MONEY_TOLERANCE < paid) {
            throw new Error('Bu ürünü iptal etmek tahsil edilmiş tutarın altına düşürür.');
        }
        if (newTotal < paid) newTotal = paid;

        const unpaidBase = roundMoney(Math.max(0, newTotal - paid));
        let discount = roundMoney(order.discount_amount || 0);
        if (!Number.isFinite(discount) || discount < 0) discount = 0;
        if (discount > unpaidBase) discount = unpaidBase;

        // 1. AŞAMA: Ana Ürün İadesi
        const baseRecipes = await Recipe.findAll({
            where: { product_id: item.product_id, option_id: null },
            transaction: t
        });
        for (const recipe of baseRecipes) {
            const totalRefund = parseFloat(recipe.amount_used) * item.quantity;
            await incrementStock(branchId, recipe.ingredient_id, totalRefund, t);
        }

        const parsedOptions = parseStoredOptions(item.selected_options);

        if (parsedOptions && parsedOptions.length > 0) {
            for (const opt of parsedOptions) {
                const optRecipes = await Recipe.findAll({
                    where: { option_id: opt.id },
                    transaction: t
                });
                for (const recipe of optRecipes) {
                    const totalRefund = parseFloat(recipe.amount_used) * item.quantity;
                    await incrementStock(branchId, recipe.ingredient_id, totalRefund, t);
                }
            }
        }

        const tickets = await OrderTicket.findAll({
            where: { order_item_id: item.id },
            attributes: ['id', 'station_id'],
            transaction: t
        });
        const stationIds = tickets.map(ticket => ticket.station_id);
        await dropWaiting(tickets.map(ticket => ticket.id), t);
        await OrderTicket.destroy({ where: { order_item_id: item.id }, transaction: t });
        await item.destroy({ transaction: t });

        const isFast = Boolean(order.is_fast_sale);
        let tableName = isFast ? 'GEL-AL (Masasız)' : 'GEL-AL';
        if (!isFast && order.table_id) {
            const table = await Table.findOne({ where: { id: order.table_id, branch_id: branchId }, transaction: t });
            tableName = table?.name || 'Masa';
        }
        const cancelled = {
            id: item.id,
            name: item.Product?.name || 'Ürün',
            quantity: item.quantity,
            options: parsedOptions.map(opt => opt && opt.name).filter(Boolean),
            amount: itemTotal,
            tableName,
            place: isFast ? 'Hızlı satış' : tableName,
            fast: isFast,
            groupKey: isFast ? `fast-${order.id}` : String(order.table_id),
            created_at: item.created_at || item.createdAt || null,
            stationIds
        };

        const patch = { total_amount: newTotal, discount_amount: discount };
        const remainingItems = await OrderItem.count({ where: { order_id: order.id }, transaction: t });
        if (remainingItems === 0 && paid <= MONEY_TOLERANCE) {
            patch.status = 'İptal';
            patch.discount_amount = 0;
            await releaseGroup(order.table_id, branchId, t);
        }
        await order.update(patch, { transaction: t });
        return { message: 'Ürün iptal edildi, stoklar iade edildi.', cancelled };
}

exports.cancelOrderItem = async (itemId, branchId) => {
    const t = await sequelize.transaction();
    try {
        const result = await cancelOne(itemId, branchId, t);
        await t.commit();
        return result;
    } catch (error) {
        await t.rollback();
        throw error;
    }
};

exports.cancelOrderItems = async (itemIds, branchId) => {
    const ids = [...new Set((itemIds || []).map(id => parseInt(id, 10)).filter(Number.isInteger))];
    if (!ids.length) throw new Error('İptal edilecek satır yok.');
    const t = await sequelize.transaction();
    try {
        const cancelled = [];
        for (const id of ids) {
            const result = await cancelOne(id, branchId, t);
            if (result.cancelled) cancelled.push(result.cancelled);
        }
        await t.commit();
        return { message: 'Satırlar iptal edildi.', cancelled };
    } catch (error) {
        await t.rollback();
        throw error;
    }
};

// YENİ: İNDİRİM UYGULAMA (Yüzde veya Direkt Para)
exports.applyDiscount = async (tableId, type, value, branchId) => {
    const order = await findOpenOrder(tableId, branchId);
    if (!order) throw new Error('Açık adisyon yok.');

    const total = roundMoney(order.total_amount);
    const paid = roundMoney(order.paid_amount || 0);
    const base = roundMoney(Math.max(0, total - paid));
    const raw = parseFloat(value);

    if (!Number.isFinite(raw)) throw new Error('Geçerli bir iskonto değeri girin.');

    let discountAmt = 0;
    if (type === 'percent') {
        if (raw < 0 || raw > 100) throw new Error('İskonto yüzdesi 0 ile 100 arasında olmalıdır.');
        discountAmt = roundMoney(base * (raw / 100));
    } else if (type === 'amount') {
        if (raw < 0) throw new Error('İskonto tutarı negatif olamaz.');
        discountAmt = roundMoney(raw);
    } else {
        throw new Error('Geçersiz iskonto tipi.');
    }

    if (discountAmt > base + MONEY_TOLERANCE) {
        throw new Error('İskonto tutarı ödenmemiş tutardan büyük olamaz.');
    }
    if (discountAmt > base) discountAmt = base;

    await order.update({ discount_amount: discountAmt });
    return {
        message: discountAmt === 0 ? 'İskonto silindi.' : 'İndirim uygulandı.',
        discount_amount: discountAmt
    };
};

// GÜNCELLENDİ: ÖDEME ALMA (Adet Seçmeli ve Satır Bölmeli)
exports.processPayment = async (tableId, payAmount, paymentMethod, paidItems = [], branchId, userId = null) => {
    // Veritabanı işlemlerini güvene almak için Transaction başlatıyoruz
    const t = await sequelize.transaction();

    try {
        // 1. Masadaki açık siparişi bul
        const order = await findOpenOrder(tableId, branchId, t, true);

        if (!order) throw new Error('Bu masada açık hesap bulunamadı.');

        // 2. Matematiksel hesaplamaları yap
        const amountToPay = roundMoney(payAmount);
        const total = roundMoney(order.total_amount);
        const discount = roundMoney(order.discount_amount || 0);
        const currentPaid = roundMoney(order.paid_amount || 0);
        const netDue = roundMoney(Math.max(0, total - discount));
        const remaining = roundMoney(Math.max(0, netDue - currentPaid));

        if (!Number.isFinite(amountToPay) || amountToPay < 0) {
            throw new Error('Geçerli bir tutar girin.');
        }
        if (amountToPay > remaining + MONEY_TOLERANCE) {
            throw new Error(`Kalan tutardan (${remaining.toFixed(2)} ₺) fazla para çekemezsin!`);
        }
        if (amountToPay <= MONEY_TOLERANCE && remaining > MONEY_TOLERANCE) {
            throw new Error('Kalan varken sıfır tutarlı ödeme alınamaz.');
        }

        if (paidItems && paidItems.length > 0) {
            for (const pItem of paidItems) {
                const qty = parseInt(pItem.qty, 10);
                const orderItem = await OrderItem.findOne({
                    where: { id: pItem.id, order_id: order.id, status: { [Op.in]: PAYABLE_STATUSES } },
                    transaction: t
                });

                if (!orderItem || !Number.isInteger(qty) || qty <= 0 || qty > orderItem.quantity) {
                    throw new Error('Ödeme adedi satır miktarından büyük olamaz.');
                }

                if (orderItem.quantity === qty) {
                    await orderItem.update({ status: 'Ödendi' }, { transaction: t });
                } else {
                    await orderItem.update({
                        quantity: orderItem.quantity - qty
                    }, { transaction: t });

                    await OrderItem.create({
                        order_id: order.id,
                        branch_id: branchId,
                        user_id: orderItem.user_id,
                        product_id: orderItem.product_id,
                        price: orderItem.price,
                        quantity: qty,
                        status: 'Ödendi',
                        selected_options: orderItem.selected_options
                    }, { transaction: t });
                }
            }
        }

        const newPaidAmount = roundMoney(currentPaid + amountToPay);
        const methodToSave = paymentMethod;
        await recordPayment(order.id, branchId, amountToPay, paymentMethod, userId, t);

        if (newPaidAmount >= netDue - MONEY_TOLERANCE) {
            await order.update({
                paid_amount: netDue,
                status: 'Ödendi',
                payment_method: methodToSave
            }, { transaction: t });

            await releaseGroup(order.table_id, branchId, t);
            await OrderItem.update(
                { status: 'Ödendi' },
                { where: { order_id: order.id, status: { [Op.in]: PAYABLE_STATUSES } }, transaction: t }
            );

            await t.commit();
            return { message: 'Hesap komple kapatıldı.', isFullyPaid: true };
        }

        await order.update({
            paid_amount: newPaidAmount,
            payment_method: methodToSave
        }, { transaction: t });

        await t.commit();
        return { message: 'Kısmi ödeme alındı.', isFullyPaid: false, remaining: roundMoney(remaining - amountToPay) };
    } catch (error) {
        // Hata durumunda veritabanını eski haline al (Kilitlenme ve veri kaybını önle)
        await t.rollback();
        throw error;
    }
};

function emptyFastTicket() {
    return {
        OrderItems: [],
        total_amount: 0,
        paid_amount: 0,
        discount_amount: 0,
        is_fast_sale: true,
        table_name: 'Hızlı satış'
    };
}

function findOpenFast(branchId, userId, transaction, lock) {
    return Order.findOne({
        where: { branch_id: branchId, user_id: userId, status: 'Açık', is_fast_sale: true },
        order: [['id', 'ASC']],
        transaction,
        lock: lock && transaction ? transaction.LOCK.UPDATE : undefined
    });
}

async function presentFast(order, transaction) {
    if (!order || order.status !== 'Açık') return emptyFastTicket();
    const full = await Order.findByPk(order.id, {
        include: [{ model: OrderItem, include: [Product] }],
        transaction
    });
    if (!full || full.status !== 'Açık') return emptyFastTicket();
    const payload = full.toJSON();
    payload.table_name = 'Hızlı satış';
    return payload;
}

async function refundUnit(item, branchId, transaction) {
    const baseRecipes = await Recipe.findAll({
        where: { product_id: item.product_id, option_id: null },
        transaction
    });
    for (const recipe of baseRecipes) {
        await incrementStock(branchId, recipe.ingredient_id, parseFloat(recipe.amount_used), transaction);
    }
    for (const opt of parseStoredOptions(item.selected_options)) {
        const optRecipes = await Recipe.findAll({ where: { option_id: opt.id }, transaction });
        for (const recipe of optRecipes) {
            await incrementStock(branchId, recipe.ingredient_id, parseFloat(recipe.amount_used), transaction);
        }
    }
}

function discountAmountFor(order, type, value) {
    const total = roundMoney(order.total_amount);
    const paid = roundMoney(order.paid_amount || 0);
    const base = roundMoney(Math.max(0, total - paid));
    const raw = parseFloat(value);
    if (!Number.isFinite(raw)) throw new Error('Geçerli bir iskonto değeri girin.');
    let discountAmt = 0;
    if (type === 'percent') {
        if (raw < 0 || raw > 100) throw new Error('İskonto yüzdesi 0 ile 100 arasında olmalıdır.');
        discountAmt = roundMoney(base * (raw / 100));
    } else if (type === 'amount') {
        if (raw < 0) throw new Error('İskonto tutarı negatif olamaz.');
        discountAmt = roundMoney(raw);
    } else {
        throw new Error('Geçersiz iskonto tipi.');
    }
    if (discountAmt > base + MONEY_TOLERANCE) {
        throw new Error('İskonto tutarı ödenmemiş tutardan büyük olamaz.');
    }
    if (discountAmt > base) discountAmt = base;
    return discountAmt;
}

exports.getFastSale = async (branchId, userId) => presentFast(await findOpenFast(branchId, userId));

exports.addFastItems = async (userId, items, branchId, companyId, confirmShortage = false) => {
    if (!Array.isArray(items) || items.length === 0) throw new Error('Sipariş kalemi yok.');
    const t = await sequelize.transaction();
    try {
        let order = await findOpenFast(branchId, userId, t, true);
        if (!order) {
            order = await Order.create({
                table_id: null,
                branch_id: branchId,
                user_id: userId,
                status: 'Açık',
                total_amount: 0,
                paid_amount: 0,
                discount_amount: 0,
                is_fast_sale: true
            }, { transaction: t });
        }
        const lines = [];
        for (const item of items) lines.push(await resolveLine(companyId, item, t));
        await applyStockDeltas(branchId, await recipeDeltas(lines, t), confirmShortage, t);
        await appendResolvedLines(order, userId, branchId, lines, t);
        const payload = await presentFast(order, t);
        await t.commit();
        return payload;
    } catch (error) {
        await t.rollback();
        if (error.code === 'STOCK_SHORT') throw error;
        throw error;
    }
};

exports.discountFastSale = async (type, value, branchId, userId) => {
    const t = await sequelize.transaction();
    try {
        const order = await findOpenFast(branchId, userId, t, true);
        if (!order) throw new Error('Açık adisyon yok.');
        const discountAmt = discountAmountFor(order, type, value);
        await order.update({ discount_amount: discountAmt }, { transaction: t });
        const payload = await presentFast(order, t);
        await t.commit();
        return {
            message: discountAmt === 0 ? 'İskonto silindi.' : 'İndirim uygulandı.',
            discount_amount: discountAmt,
            order: payload
        };
    } catch (error) {
        await t.rollback();
        throw error;
    }
};

exports.payFastSale = async (payAmount, paymentMethod, branchId, userId, paidItems = []) => {
    const t = await sequelize.transaction();
    try {
        const order = await findOpenFast(branchId, userId, t, true);
        if (!order) throw new Error('Açık adisyon yok.');
        const amountToPay = roundMoney(payAmount);
        const total = roundMoney(order.total_amount);
        const discount = roundMoney(order.discount_amount || 0);
        const currentPaid = roundMoney(order.paid_amount || 0);
        const netDue = roundMoney(Math.max(0, total - discount));
        const remaining = roundMoney(Math.max(0, netDue - currentPaid));

        if (!Number.isFinite(amountToPay) || amountToPay < 0) throw new Error('Geçerli bir tutar girin.');
        if (amountToPay > remaining + MONEY_TOLERANCE) {
            throw new Error(`Kalan tutardan (${remaining.toFixed(2)} ₺) fazla para çekemezsin!`);
        }
        if (amountToPay <= MONEY_TOLERANCE && remaining > MONEY_TOLERANCE) {
            throw new Error('Kalan varken sıfır tutarlı ödeme alınamaz.');
        }

        const paidLines = [];
        if (paidItems && paidItems.length > 0) {
            for (const pItem of paidItems) {
                const qty = parseInt(pItem.qty, 10);
                const orderItem = await OrderItem.findOne({
                    where: { id: pItem.id, order_id: order.id, status: { [Op.in]: PAYABLE_STATUSES } },
                    transaction: t
                });
                if (!orderItem || !Number.isInteger(qty) || qty <= 0 || qty > orderItem.quantity) {
                    throw new Error('Ödeme adedi satır miktarından büyük olamaz.');
                }
                if (orderItem.quantity === qty) {
                    await orderItem.update({ status: 'Ödendi' }, { transaction: t });
                    paidLines.push(orderItem);
                } else {
                    await orderItem.update({ quantity: orderItem.quantity - qty }, { transaction: t });
                    const paidLine = await OrderItem.create({
                        order_id: order.id,
                        branch_id: branchId,
                        user_id: orderItem.user_id,
                        product_id: orderItem.product_id,
                        price: orderItem.price,
                        quantity: qty,
                        status: 'Ödendi',
                        note: orderItem.note,
                        selected_options: orderItem.selected_options
                    }, { transaction: t });
                    paidLines.push(paidLine);
                }
            }
        }

        const methodToSave = paymentMethod;
        await recordPayment(order.id, branchId, amountToPay, paymentMethod, userId, t);
        const newPaidAmount = roundMoney(currentPaid + amountToPay);
        const opened = await openPaidLineTickets(branchId, paidLines, t);
        let stationIds = opened.stationIds;
        let queued = opened.queued;
        if (newPaidAmount >= netDue - MONEY_TOLERANCE) {
            const stillOpen = await OrderItem.findAll({
                where: { order_id: order.id, status: { [Op.in]: PAYABLE_STATUSES } },
                transaction: t
            });
            if (stillOpen.length) {
                await OrderItem.update(
                    { status: 'Ödendi' },
                    { where: { id: stillOpen.map(item => item.id) }, transaction: t }
                );
                const closed = await openPaidLineTickets(branchId, stillOpen, t);
                stationIds = [...new Set([...stationIds, ...closed.stationIds])];
                queued += closed.queued;
            }
            await order.update({
                paid_amount: netDue,
                status: 'Ödendi',
                payment_method: methodToSave
            }, { transaction: t });
            await t.commit();
            return {
                message: 'Hesap komple kapatıldı.',
                isFullyPaid: true,
                remaining: 0,
                order: emptyFastTicket(),
                stationIds,
                queued
            };
        }
        await order.update({ paid_amount: newPaidAmount, payment_method: methodToSave }, { transaction: t });
        const payload = await presentFast(order, t);
        await t.commit();
        return {
            message: 'Kısmi ödeme alındı.',
            isFullyPaid: false,
            remaining: roundMoney(remaining - amountToPay),
            order: payload,
            stationIds,
            queued
        };
    } catch (error) {
        await t.rollback();
        throw error;
    }
};

exports.decreaseFastItem = async (itemId, branchId, userId) => {
    const t = await sequelize.transaction();
    try {
        const order = await findOpenFast(branchId, userId, t, true);
        if (!order) throw new Error('Açık adisyon yok.');
        const item = await OrderItem.findOne({
            where: { id: itemId, order_id: order.id, branch_id: branchId, status: 'Siparişte' },
            include: [{ model: Product, attributes: ['name'] }],
            transaction: t
        });
        if (!item) throw new Error('İptal edilecek uygun ürün bulunamadı.');
        const unit = roundMoney(item.price);
        const paid = roundMoney(order.paid_amount || 0);
        let newTotal = roundMoney(parseFloat(order.total_amount) - unit);
        if (newTotal + MONEY_TOLERANCE < paid) {
            throw new Error('Bu ürünü iptal etmek tahsil edilmiş tutarın altına düşürür.');
        }
        if (newTotal < paid) newTotal = paid;
        await refundUnit(item, branchId, t);
        if (item.quantity > 1) await item.decrement('quantity', { by: 1, transaction: t });
        else await item.destroy({ transaction: t });

        const unpaidBase = roundMoney(Math.max(0, newTotal - paid));
        let discount = roundMoney(order.discount_amount || 0);
        if (!Number.isFinite(discount) || discount < 0) discount = 0;
        if (discount > unpaidBase) discount = unpaidBase;
        const netDue = roundMoney(Math.max(0, newTotal - discount));
        const remaining = roundMoney(Math.max(0, netDue - paid));
        const remainingItems = await OrderItem.count({
            where: { order_id: order.id, status: 'Siparişte' },
            transaction: t
        });
        const patch = { total_amount: newTotal, discount_amount: discount };
        let isFullyPaid = false;
        if (remainingItems === 0 && paid <= MONEY_TOLERANCE) {
            patch.status = 'İptal';
            patch.discount_amount = 0;
        } else if (remaining <= MONEY_TOLERANCE) {
            patch.status = 'Ödendi';
            patch.paid_amount = netDue;
            isFullyPaid = true;
        }
        await order.update(patch, { transaction: t });
        if (isFullyPaid) {
            await OrderItem.update(
                { status: 'Ödendi' },
                { where: { order_id: order.id, status: 'Siparişte' }, transaction: t }
            );
        }
        const payload = isFullyPaid || patch.status === 'İptal' ? emptyFastTicket() : await presentFast(order, t);
        await t.commit();
        return {
            name: item.Product?.name || 'Ürün',
            amount: unit,
            isFullyPaid,
            order: payload
        };
    } catch (error) {
        await t.rollback();
        throw error;
    }
};

async function targetTaken(target, branchId, transaction) {
    if (target.status === 'Dolu' || target.joined_table_id) return true;
    const own = await Order.findOne({
        where: { table_id: target.id, branch_id: branchId, status: 'Açık' },
        transaction
    });
    if (own) return true;
    const member = await Table.findOne({
        where: { joined_table_id: target.id, branch_id: branchId },
        transaction
    });
    return Boolean(member);
}

async function freshOrder(tableId, branchId, userId, transaction) {
    const order = await Order.create({
        table_id: tableId,
        branch_id: branchId,
        user_id: userId || null,
        status: 'Açık',
        total_amount: 0,
        paid_amount: 0,
        discount_amount: 0
    }, { transaction });
    await occupyHome(tableId, branchId, transaction);
    return order;
}

exports.moveOrder = async (sourceId, targetId, branchId) => {
    const source = await findSeat(sourceId, branchId);
    const target = await findSeat(targetId, branchId);
    if (!source || !target) throw new Error('Masa bulunamadı.');
    if (source.id === target.id) throw new Error('Aynı masaya taşınamaz.');
    const t = await sequelize.transaction();
    try {
        const order = await findOpenOrder(source.id, branchId, t, true);
        if (!order) throw new Error('Bu masada açık hesap yok.');
        if (await targetTaken(target, branchId, t)) throw new Error('Bu masa dolu.');
        const oldHome = order.table_id;
        await order.update({ table_id: target.id }, { transaction: t });
        await pointGroupAt(oldHome, target.id, branchId, t);
        await Table.update(
            { status: 'Boş', joined_table_id: null },
            { where: { id: source.id, branch_id: branchId }, transaction: t }
        );
        await occupyHome(target.id, branchId, t);
        await t.commit();
        return { targetTableId: target.id, targetName: target.name, sourceName: source.name };
    } catch (error) {
        await t.rollback();
        throw error;
    }
};

exports.mergeOrders = async (sourceId, targetId, mode, branchId, userId) => {
    if (!['here', 'there', 'both'].includes(mode)) throw new Error('Geçersiz birleştirme.');
    const source = await findSeat(sourceId, branchId);
    const target = await findSeat(targetId, branchId);
    if (!source || !target) throw new Error('Masa bulunamadı.');
    if (source.id === target.id) throw new Error('Aynı masayla birleştirilemez.');
    const t = await sequelize.transaction();
    try {
        let sourceOrder = await findOpenOrder(source.id, branchId, t, true);
        let targetOrder = await findOpenOrder(target.id, branchId, t, true);
        if (sourceOrder && targetOrder && sourceOrder.id === targetOrder.id) {
            throw new Error('Bu masalar zaten birleşik.');
        }
        if (!sourceOrder && !targetOrder) throw new Error('Açık hesap yok.');

        let emptiedTableId = null;
        let homeTable = source;

        if (mode === 'here') {
            if (!targetOrder) throw new Error('Seçilen masada açık hesap yok.');
            if (!sourceOrder) sourceOrder = await freshOrder(source.id, branchId, userId, t);
            if (sourceOrder.table_id !== source.id) await claimHome(sourceOrder, source, branchId, t);
            if (targetOrder.id !== sourceOrder.id) {
                const donorHome = await absorbOrder(targetOrder, sourceOrder, t);
                await pointGroupAt(donorHome, source.id, branchId, t);
            }
            await Table.update(
                { status: 'Boş', joined_table_id: null },
                { where: { id: target.id, branch_id: branchId }, transaction: t }
            );
            await occupyHome(source.id, branchId, t);
            emptiedTableId = target.id;
            homeTable = source;
        } else if (mode === 'there') {
            if (!sourceOrder) throw new Error('Bu masada açık hesap yok.');
            if (!targetOrder) {
                await claimHome(sourceOrder, target, branchId, t);
            } else {
                if (targetOrder.table_id !== target.id) await claimHome(targetOrder, target, branchId, t);
                if (sourceOrder.id !== targetOrder.id) {
                    const donorHome = await absorbOrder(sourceOrder, targetOrder, t);
                    await pointGroupAt(donorHome, target.id, branchId, t);
                }
            }
            await Table.update(
                { status: 'Boş', joined_table_id: null },
                { where: { id: source.id, branch_id: branchId }, transaction: t }
            );
            await occupyHome(target.id, branchId, t);
            emptiedTableId = source.id;
            homeTable = target;
        } else {
            if (!sourceOrder && targetOrder) {
                sourceOrder = targetOrder;
                await claimHome(sourceOrder, source, branchId, t);
                targetOrder = null;
            }
            if (!sourceOrder) sourceOrder = await freshOrder(source.id, branchId, userId, t);
            if (sourceOrder.table_id !== source.id) await claimHome(sourceOrder, source, branchId, t);
            if (targetOrder && targetOrder.id !== sourceOrder.id) {
                const donorHome = await absorbOrder(targetOrder, sourceOrder, t);
                await pointGroupAt(donorHome, source.id, branchId, t);
            }
            await occupyHome(source.id, branchId, t);
            await Table.update(
                { status: 'Dolu', joined_table_id: source.id },
                { where: { id: target.id, branch_id: branchId }, transaction: t }
            );
            homeTable = source;
        }

        await t.commit();
        return {
            homeTableId: homeTable.id,
            homeName: homeTable.name,
            emptiedTableId,
            mode
        };
    } catch (error) {
        await t.rollback();
        throw error;
    }
};