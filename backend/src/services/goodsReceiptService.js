const { Op } = require('sequelize');
const {
    sequelize, Ingredient, BranchStock, GoodsReceipt, GoodsReceiptLine, StockMovement
} = require('../models');

const OPEN_STATUSES = ['Taslak', 'Onaylandı'];

function fail(status, message) {
    const error = new Error(message);
    error.status = status;
    return error;
}

function round2(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return NaN;
    return Math.round((amount + Number.EPSILON) * 100) / 100;
}

function round4(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return NaN;
    return Math.round((amount + Number.EPSILON) * 10000) / 10000;
}

function rowLock(transaction) {
    if (sequelize.getDialect() !== 'mysql') return {};
    return { lock: transaction.LOCK.UPDATE };
}

function cleanText(value, max, label) {
    const text = String(value || '').trim();
    if (!text) throw fail(400, `${label} yazın.`);
    return text.slice(0, max);
}

function readDate(value) {
    const text = String(value || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(new Date(`${text}T00:00:00`).getTime())) {
        throw fail(400, 'Tarih yazın.');
    }
    return text;
}

function readPackCount(value) {
    if (value == null || value === '') throw fail(400, 'Paket adedi yazın.');
    const amount = round2(String(value).replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0) throw fail(400, 'Paket adedi pozitif olmalıdır.');
    return amount;
}

function readPackPrice(value) {
    if (value == null || value === '') throw fail(400, 'Paket fiyatı yazın.');
    const amount = round2(String(value).replace(',', '.'));
    if (!Number.isFinite(amount) || amount < 0) throw fail(400, 'Paket fiyatı negatif olamaz.');
    return amount;
}

function lineMath(ingredient, packCount, packPrice) {
    const size = ingredient?.pack_size == null ? null : Number(ingredient.pack_size);
    if (size > 0) {
        return { qty: round2(packCount * size), unitCost: round4(packPrice / size) };
    }
    return { qty: round2(packCount), unitCost: round4(packPrice) };
}

function nextAvg(onHand, oldAvg, qty, unitCost) {
    const have = round2(onHand);
    const old = oldAvg == null || oldAvg === '' ? null : Number(oldAvg);
    if (!(have > 0) || old == null || !Number.isFinite(old)) return round4(unitCost);
    return round4((have * old + qty * unitCost) / (have + qty));
}

function presentLine(line, status) {
    const ingredient = line.Ingredient;
    const frozen = status !== 'Taslak' && line.qty != null;
    const math = lineMath(ingredient, Number(line.pack_count), Number(line.pack_price));
    const qty = frozen ? round2(line.qty) : math.qty;
    const unitCost = frozen ? round4(line.unit_cost) : math.unitCost;
    const packCount = round2(line.pack_count);
    const packPrice = round2(line.pack_price);
    return {
        id: line.id,
        ingredient_id: line.ingredient_id,
        name: ingredient?.name || '',
        unit: ingredient?.unit || '',
        pack_size: ingredient?.pack_size == null ? null : round2(ingredient.pack_size),
        pack_count: packCount,
        pack_price: packPrice,
        qty,
        unit_cost: unitCost,
        line_total: round2(packCount * packPrice)
    };
}

function presentReceipt(receipt) {
    const lines = (receipt.Lines || []).map(line => presentLine(line, receipt.status));
    return {
        id: receipt.id,
        supplier_name: receipt.supplier_name,
        document_no: receipt.document_no,
        document_date: receipt.document_date,
        status: receipt.status,
        approved_at: receipt.approved_at || null,
        cancelled_at: receipt.cancelled_at || null,
        line_count: lines.length,
        total: round2(lines.reduce((sum, line) => sum + line.line_total, 0)),
        lines
    };
}

const lineInclude = [
    { model: Ingredient, attributes: ['id', 'name', 'unit', 'pack_size'] }
];

async function loadReceipt(id, branchId, transaction) {
    const receipt = await GoodsReceipt.findOne({
        where: { id, branch_id: branchId },
        include: [{
            model: GoodsReceiptLine,
            as: 'Lines',
            include: lineInclude,
            separate: true,
            order: [['id', 'ASC']]
        }],
        transaction
    });
    if (!receipt) throw fail(404, 'Belge bulunamadı.');
    return receipt;
}

async function assertUnique(branchId, supplier, documentNo, documentDate, exceptId, transaction) {
    const existing = await GoodsReceipt.findOne({
        where: {
            branch_id: branchId,
            supplier_name: supplier,
            document_no: documentNo,
            document_date: documentDate,
            status: { [Op.in]: OPEN_STATUSES },
            ...(exceptId ? { id: { [Op.ne]: exceptId } } : {})
        },
        transaction
    });
    if (existing) throw fail(400, 'Bu belge bu şubede zaten var.');
}

function headerFrom(body) {
    return {
        supplier_name: cleanText(body.supplier_name, 80, 'Tedarikçi'),
        document_no: cleanText(body.document_no, 40, 'Belge no'),
        document_date: readDate(body.document_date)
    };
}

async function ownIngredient(id, companyId, transaction) {
    const ingredient = await Ingredient.findOne({
        where: { id, company_id: companyId },
        transaction
    });
    if (!ingredient) throw fail(400, 'Hammadde bulunamadı.');
    return ingredient;
}

async function replaceLines(receipt, companyId, lines, transaction) {
    if (!Array.isArray(lines)) return;
    const seen = new Set();
    const prepared = [];
    for (const raw of lines) {
        const packCount = readPackCount(raw?.pack_count);
        const packPrice = readPackPrice(raw?.pack_price);
        const ingredient = await ownIngredient(raw?.ingredient_id, companyId, transaction);
        if (seen.has(ingredient.id)) throw fail(400, 'Bu hammadde belgede zaten var.');
        seen.add(ingredient.id);
        const math = lineMath(ingredient, packCount, packPrice);
        prepared.push({
            goods_receipt_id: receipt.id,
            ingredient_id: ingredient.id,
            pack_count: packCount,
            pack_price: packPrice,
            qty: math.qty,
            unit_cost: math.unitCost
        });
    }
    await GoodsReceiptLine.destroy({ where: { goods_receipt_id: receipt.id }, transaction });
    if (prepared.length) await GoodsReceiptLine.bulkCreate(prepared, { transaction });
}

exports.listReceipts = async (branchId) => {
    const rows = await GoodsReceipt.findAll({
        where: { branch_id: branchId },
        include: [{ model: GoodsReceiptLine, as: 'Lines' }],
        order: [['document_date', 'DESC'], ['id', 'DESC']]
    });
    return rows.map(receipt => {
        const presented = presentReceipt(receipt);
        delete presented.lines;
        return presented;
    });
};

exports.getReceipt = async (id, branchId) => presentReceipt(await loadReceipt(id, branchId));

exports.createReceipt = async (branchId, userId, companyId, body) => {
    const header = headerFrom(body);
    return sequelize.transaction(async (transaction) => {
        await assertUnique(branchId, header.supplier_name, header.document_no, header.document_date, null, transaction);
        const receipt = await GoodsReceipt.create({
            ...header,
            branch_id: branchId,
            created_by: userId,
            status: 'Taslak'
        }, { transaction });
        await replaceLines(receipt, companyId, body.lines, transaction);
        return presentReceipt(await loadReceipt(receipt.id, branchId, transaction));
    });
};

exports.updateReceipt = async (id, branchId, companyId, body) => {
    const header = headerFrom(body);
    return sequelize.transaction(async (transaction) => {
        const receipt = await GoodsReceipt.findOne({
            where: { id, branch_id: branchId },
            transaction,
            ...rowLock(transaction)
        });
        if (!receipt) throw fail(404, 'Belge bulunamadı.');
        if (receipt.status !== 'Taslak') throw fail(400, 'Yalnız taslak düzenlenir.');
        await assertUnique(branchId, header.supplier_name, header.document_no, header.document_date, receipt.id, transaction);
        await receipt.update(header, { transaction });
        await replaceLines(receipt, companyId, body.lines, transaction);
        return presentReceipt(await loadReceipt(receipt.id, branchId, transaction));
    });
};

exports.addLine = async (id, branchId, companyId, body) => {
    const packCount = readPackCount(body.pack_count);
    const packPrice = readPackPrice(body.pack_price);
    return sequelize.transaction(async (transaction) => {
        const receipt = await GoodsReceipt.findOne({
            where: { id, branch_id: branchId },
            transaction,
            ...rowLock(transaction)
        });
        if (!receipt) throw fail(404, 'Belge bulunamadı.');
        if (receipt.status !== 'Taslak') throw fail(400, 'Yalnız taslak düzenlenir.');
        const ingredient = await ownIngredient(body.ingredient_id, companyId, transaction);
        const math = lineMath(ingredient, packCount, packPrice);
        try {
            await GoodsReceiptLine.create({
                goods_receipt_id: receipt.id,
                ingredient_id: ingredient.id,
                pack_count: packCount,
                pack_price: packPrice,
                qty: math.qty,
                unit_cost: math.unitCost
            }, { transaction });
        } catch (error) {
            if (error.name === 'SequelizeUniqueConstraintError') throw fail(400, 'Bu hammadde belgede zaten var.');
            throw error;
        }
        return presentReceipt(await loadReceipt(receipt.id, branchId, transaction));
    });
};

exports.removeLine = async (id, lineId, branchId) => {
    return sequelize.transaction(async (transaction) => {
        const receipt = await GoodsReceipt.findOne({
            where: { id, branch_id: branchId },
            transaction,
            ...rowLock(transaction)
        });
        if (!receipt) throw fail(404, 'Belge bulunamadı.');
        if (receipt.status !== 'Taslak') throw fail(400, 'Yalnız taslak düzenlenir.');
        const line = await GoodsReceiptLine.findOne({
            where: { id: lineId, goods_receipt_id: receipt.id },
            transaction
        });
        if (!line) throw fail(404, 'Satır bulunamadı.');
        await line.destroy({ transaction });
        return presentReceipt(await loadReceipt(receipt.id, branchId, transaction));
    });
};

async function stockRow(branchId, ingredientId, transaction) {
    let row = await BranchStock.findOne({
        where: { branch_id: branchId, ingredient_id: ingredientId },
        transaction,
        ...rowLock(transaction)
    });
    if (!row) {
        row = await BranchStock.create({
            branch_id: branchId,
            ingredient_id: ingredientId,
            stock_amount: 0,
            avg_unit_cost: null
        }, { transaction });
    }
    return row;
}

exports.approveReceipt = async (id, branchId, companyId, userId) => {
    return sequelize.transaction(async (transaction) => {
        const receipt = await GoodsReceipt.findOne({
            where: { id, branch_id: branchId },
            transaction,
            ...rowLock(transaction)
        });
        if (!receipt) throw fail(404, 'Belge bulunamadı.');
        if (receipt.status !== 'Taslak') throw fail(400, 'Yalnız taslak onaylanır.');
        const lines = await GoodsReceiptLine.findAll({
            where: { goods_receipt_id: receipt.id },
            order: [['id', 'ASC']],
            transaction
        });
        if (!lines.length) throw fail(400, 'Belgede satır yok.');
        const approvedAt = new Date();
        for (const line of lines) {
            const ingredient = await ownIngredient(line.ingredient_id, companyId, transaction);
            if (line.pack_price == null || line.pack_price === '') throw fail(400, 'Paket fiyatı yazın.');
            const math = lineMath(ingredient, Number(line.pack_count), Number(line.pack_price));
            const row = await stockRow(branchId, ingredient.id, transaction);
            const beforeQty = round2(row.stock_amount || 0);
            const beforeAvg = row.avg_unit_cost == null ? null : round4(row.avg_unit_cost);
            const avg = nextAvg(beforeQty, beforeAvg, math.qty, math.unitCost);
            await row.increment('stock_amount', { by: math.qty, transaction });
            await row.update({ avg_unit_cost: avg }, { transaction });
            await line.update({
                qty: math.qty,
                unit_cost: math.unitCost,
                stock_qty_before: beforeQty,
                avg_cost_before: beforeAvg
            }, { transaction });
            await StockMovement.create({
                branch_id: branchId,
                ingredient_id: ingredient.id,
                user_id: userId,
                type: 'mal_kabul',
                delta_amount: math.qty,
                reference_id: receipt.id,
                note: null
            }, { transaction });
        }
        await receipt.update({
            status: 'Onaylandı',
            approved_by: userId,
            approved_at: approvedAt
        }, { transaction });
        return presentReceipt(await loadReceipt(receipt.id, branchId, transaction));
    });
};

function timeOf(receipt) {
    const value = receipt?.approved_at ? new Date(receipt.approved_at).getTime() : 0;
    return Number.isFinite(value) ? value : 0;
}

function replayAvg(lines) {
    const ordered = [...lines].sort((a, b) => {
        const gap = timeOf(a.Receipt) - timeOf(b.Receipt);
        if (gap) return gap;
        return a.id - b.id;
    });
    let running = null;
    let seenSkip = false;
    let kept = false;
    for (const line of ordered) {
        const skipped = line.Receipt.status !== 'Onaylandı';
        if (skipped) {
            if (!seenSkip) running = line.avg_cost_before == null ? null : round4(line.avg_cost_before);
            seenSkip = true;
            continue;
        }
        const excluded = ordered.reduce((sum, other) => {
            if (other.Receipt.status === 'Onaylandı') return sum;
            if (timeOf(other.Receipt) < timeOf(line.Receipt) || (timeOf(other.Receipt) === timeOf(line.Receipt) && other.id < line.id)) {
                return sum + round2(other.qty);
            }
            return sum;
        }, 0);
        const onHand = round2(Number(line.stock_qty_before) - excluded);
        const incoming = seenSkip ? running : (line.avg_cost_before == null ? null : round4(line.avg_cost_before));
        running = nextAvg(onHand, incoming, round2(line.qty), round4(line.unit_cost));
        kept = true;
    }
    if (!kept) return running;
    return running;
}

exports.reverseReceipt = async (id, branchId, userId) => {
    return sequelize.transaction(async (transaction) => {
        const receipt = await GoodsReceipt.findOne({
            where: { id, branch_id: branchId },
            include: [{ model: GoodsReceiptLine, as: 'Lines' }],
            transaction,
            ...rowLock(transaction)
        });
        if (!receipt) throw fail(404, 'Belge bulunamadı.');
        if (receipt.status !== 'Onaylandı') throw fail(400, 'Yalnız onaylı belge geri alınır.');
        const lines = receipt.Lines || [];
        for (const line of lines) {
            const row = await stockRow(branchId, line.ingredient_id, transaction);
            await row.increment('stock_amount', { by: -round2(line.qty), transaction });
            await StockMovement.create({
                branch_id: branchId,
                ingredient_id: line.ingredient_id,
                user_id: userId,
                type: 'mal_kabul',
                delta_amount: round2(-Number(line.qty)),
                reference_id: receipt.id,
                note: null
            }, { transaction });
        }
        const cancelledAt = new Date();
        await receipt.update({ status: 'İptal', cancelled_at: cancelledAt }, { transaction });
        for (const line of lines) {
            const history = await GoodsReceiptLine.findAll({
                where: { ingredient_id: line.ingredient_id },
                include: [{
                    model: GoodsReceipt,
                    as: 'Receipt',
                    where: { branch_id: branchId, status: { [Op.in]: ['Onaylandı', 'İptal'] } },
                    required: true
                }],
                transaction
            });
            const row = await stockRow(branchId, line.ingredient_id, transaction);
            const avg = replayAvg(history);
            await row.update({ avg_unit_cost: avg }, { transaction });
        }
        return presentReceipt(await loadReceipt(receipt.id, branchId, transaction));
    });
};
