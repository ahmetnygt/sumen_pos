const { Op } = require('sequelize');
const {
    sequelize, Ingredient, BranchStock, StockCount, StockCountItem, StockMovement, SystemLog, User
} = require('../models');

const OPEN_STATUSES = ['Taslak', 'Onay Bekliyor'];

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

function personName(user) {
    if (!user) return '';
    return [user.name, user.surname].filter(Boolean).join(' ');
}

function rowLock(transaction) {
    if (sequelize.getDialect() !== 'mysql') return {};
    return { lock: transaction.LOCK.UPDATE };
}

function cleanText(value, max) {
    const text = String(value || '').trim();
    if (!text) return null;
    return text.slice(0, max);
}

function readAmount(value, label) {
    if (value == null || value === '') return 0;
    const amount = round2(String(value).replace(',', '.'));
    if (!Number.isFinite(amount) || amount < 0) throw fail(400, `${label} negatif olamaz.`);
    return amount;
}

function isBlindRequest(query, user) {
    if (user.role !== 'Admin') return true;
    const flag = query?.blind;
    return flag === true || flag === 'true' || flag === '1';
}

function presentItem(item, blind) {
    const row = {
        counted_amount: round2(item.counted_amount),
        pack_count: item.pack_count == null ? null : round2(item.pack_count),
        open_amount: item.open_amount == null ? null : round2(item.open_amount),
        counted_at: item.counted_at,
        counted_by_name: personName(item.Counter)
    };
    if (!blind) {
        row.expected_amount = round2(item.expected_amount);
        row.diff_amount = round2(item.diff_amount);
    }
    return row;
}

function presentSession(count) {
    if (!count) return null;
    return {
        id: count.id,
        status: count.status,
        zone: count.zone || null,
        note: count.note || null,
        started_at: count.started_at,
        completed_at: count.completed_at || null,
        started_by_name: personName(count.Starter),
        approved_by_name: personName(count.Approver)
    };
}

const itemInclude = [
    { model: User, as: 'Counter', attributes: ['id', 'name', 'surname'] },
    { model: Ingredient, attributes: ['id', 'name', 'unit', 'zone', 'pack_size'] }
];

const sessionInclude = [
    { model: User, as: 'Starter', attributes: ['id', 'name', 'surname'] },
    { model: User, as: 'Approver', attributes: ['id', 'name', 'surname'] }
];

async function loadSession(id, branchId, transaction) {
    return StockCount.findOne({
        where: { id, branch_id: branchId },
        include: sessionInclude,
        transaction
    });
}

async function lockCount(id, branchId, transaction) {
    return StockCount.findOne({
        where: { id, branch_id: branchId },
        transaction,
        ...rowLock(transaction)
    });
}

async function lockActive(branchId, transaction) {
    return StockCount.findOne({
        where: { branch_id: branchId, status: { [Op.in]: OPEN_STATUSES } },
        order: [['id', 'DESC']],
        transaction,
        ...rowLock(transaction)
    });
}

function resolveCounted(ingredient, body) {
    if (ingredient.pack_size == null) {
        if (body.counted_amount == null || body.counted_amount === '') throw fail(400, 'Miktar girin.');
        return {
            counted: readAmount(body.counted_amount, 'Miktar'),
            packCount: null,
            openAmount: null
        };
    }
    const packCount = readAmount(body.pack_count, 'Kapalı adet');
    const openAmount = readAmount(body.open_amount, 'Açık miktar');
    return {
        counted: round2(packCount * round2(ingredient.pack_size) + openAmount),
        packCount,
        openAmount
    };
}

exports.getActive = async (branchId, companyId, user, query) => {
    const blind = isBlindRequest(query, user);
    const count = await loadOpenSession(branchId);
    const ingredients = await Ingredient.findAll({
        where: { company_id: companyId },
        attributes: ['id', 'name', 'unit', 'zone', 'pack_size'],
        order: [['name', 'ASC']]
    });
    const items = count
        ? await StockCountItem.findAll({
            where: { stock_count_id: count.id },
            include: [{ model: User, as: 'Counter', attributes: ['id', 'name', 'surname'] }]
        })
        : [];
    const byIngredient = new Map(items.map(item => [item.ingredient_id, item]));
    let stocks = new Map();
    if (!blind) {
        const rows = await BranchStock.findAll({ where: { branch_id: branchId }, attributes: ['ingredient_id', 'stock_amount'] });
        stocks = new Map(rows.map(row => [row.ingredient_id, round2(row.stock_amount)]));
    }
    return {
        count: presentSession(count),
        ingredients: ingredients.map(ingredient => {
            const row = {
                id: ingredient.id,
                name: ingredient.name,
                unit: ingredient.unit,
                zone: ingredient.zone || null,
                pack_size: ingredient.pack_size == null ? null : round2(ingredient.pack_size),
                item: byIngredient.has(ingredient.id) ? presentItem(byIngredient.get(ingredient.id), blind) : null
            };
            if (!blind) row.stock_amount = stocks.has(ingredient.id) ? stocks.get(ingredient.id) : 0;
            return row;
        })
    };
};

async function loadOpenSession(branchId) {
    return StockCount.findOne({
        where: { branch_id: branchId, status: { [Op.in]: OPEN_STATUSES } },
        include: sessionInclude,
        order: [['id', 'DESC']]
    });
}

exports.startCount = async (branchId, user, body) => {
    const createdId = await sequelize.transaction(async (transaction) => {
        const existing = await lockActive(branchId, transaction);
        if (existing) throw fail(400, 'Bu şubede açık bir sayım var.');
        const count = await StockCount.create({
            branch_id: branchId,
            started_by: user.id,
            status: 'Taslak',
            zone: cleanText(body?.zone, 40),
            note: cleanText(body?.note, 200),
            started_at: new Date()
        }, { transaction });
        return count.id;
    });
    return presentSession(await loadSession(createdId, branchId));
};

exports.saveItem = async (countId, branchId, companyId, user, body, query) => {
    const blind = isBlindRequest(query, user);
    const ingredientId = parseInt(body?.ingredient_id, 10);
    if (!ingredientId) throw fail(400, 'Hammadde seçin.');

    const saved = await sequelize.transaction(async (transaction) => {
        const count = await lockCount(countId, branchId, transaction);
        if (!count) throw fail(404, 'Sayım bulunamadı.');
        const editable = count.status === 'Taslak' || (count.status === 'Onay Bekliyor' && user.role === 'Admin');
        if (!editable) throw fail(400, 'Bu sayım düzenlenemez.');

        const ingredient = await Ingredient.findOne({
            where: { id: ingredientId, company_id: companyId },
            transaction
        });
        if (!ingredient) throw fail(404, 'Hammadde bulunamadı.');

        const { counted, packCount, openAmount } = resolveCounted(ingredient, body || {});
        let item = await StockCountItem.findOne({
            where: { stock_count_id: count.id, ingredient_id: ingredient.id },
            transaction,
            ...rowLock(transaction)
        });
        let expected;
        if (!item) {
            const stock = await BranchStock.findOne({
                where: { branch_id: branchId, ingredient_id: ingredient.id },
                transaction,
                ...rowLock(transaction)
            });
            expected = round2(stock ? stock.stock_amount : 0);
        } else {
            expected = round2(item.expected_amount);
        }
        const payload = {
            counted_by: user.id,
            expected_amount: expected,
            counted_amount: counted,
            diff_amount: round2(counted - expected),
            pack_count: packCount,
            open_amount: openAmount,
            counted_at: new Date()
        };
        if (!item) {
            try {
                item = await StockCountItem.create({
                    stock_count_id: count.id,
                    ingredient_id: ingredient.id,
                    ...payload
                }, { transaction });
            } catch (error) {
                if (error.name !== 'SequelizeUniqueConstraintError') throw error;
                item = await StockCountItem.findOne({
                    where: { stock_count_id: count.id, ingredient_id: ingredient.id },
                    transaction
                });
                payload.expected_amount = round2(item.expected_amount);
                payload.diff_amount = round2(counted - payload.expected_amount);
                await item.update(payload, { transaction });
            }
        } else {
            await item.update(payload, { transaction });
        }
        return item.id;
    });

    const item = await StockCountItem.findByPk(saved, { include: itemInclude });
    return { item: presentItem(item, blind) };
};

exports.removeItem = async (countId, ingredientId, branchId, user) => {
    await sequelize.transaction(async (transaction) => {
        const count = await lockCount(countId, branchId, transaction);
        if (!count) throw fail(404, 'Sayım bulunamadı.');
        const editable = count.status === 'Taslak' || (count.status === 'Onay Bekliyor' && user.role === 'Admin');
        if (!editable) throw fail(400, 'Bu sayımdan kalem silinemez.');
        const item = await StockCountItem.findOne({
            where: { stock_count_id: count.id, ingredient_id: ingredientId },
            transaction
        });
        if (!item) throw fail(404, 'Sayım kalemi bulunamadı.');
        await item.destroy({ transaction });
    });
};

exports.submitCount = async (countId, branchId) => {
    const count = await loadSession(countId, branchId);
    if (!count) throw fail(404, 'Sayım bulunamadı.');
    if (count.status !== 'Taslak') throw fail(400, 'Yalnız taslak sayım onaya gönderilir.');
    const items = await StockCountItem.count({ where: { stock_count_id: count.id } });
    if (items < 1) throw fail(400, 'En az bir kalem sayılmalı.');
    await count.update({ status: 'Onay Bekliyor' });
    return presentSession(count);
};

exports.listCounts = async (branchId) => {
    const counts = await StockCount.findAll({
        where: { branch_id: branchId },
        include: [
            ...sessionInclude,
            { model: StockCountItem, attributes: ['id'] }
        ],
        order: [['id', 'DESC']]
    });
    return counts.map(count => ({
        ...presentSession(count),
        item_count: count.StockCountItems?.length || 0
    }));
};

exports.reviewCount = async (countId, branchId) => {
    const count = await StockCount.findOne({
        where: { id: countId, branch_id: branchId },
        include: sessionInclude
    });
    if (!count) throw fail(404, 'Sayım bulunamadı.');
    const items = await StockCountItem.findAll({
        where: { stock_count_id: count.id },
        include: itemInclude
    });
    const rows = items.map(item => ({
        ingredient_id: item.ingredient_id,
        name: item.Ingredient?.name || 'Hammadde',
        unit: item.Ingredient?.unit || '',
        zone: item.Ingredient?.zone || null,
        pack_size: item.Ingredient?.pack_size == null ? null : round2(item.Ingredient.pack_size),
        ...presentItem(item, false)
    }));
    rows.sort((a, b) => Math.abs(b.diff_amount) - Math.abs(a.diff_amount));
    return { count: presentSession(count), items: rows };
};

exports.reopenCount = async (countId, branchId) => {
    const count = await loadSession(countId, branchId);
    if (!count) throw fail(404, 'Sayım bulunamadı.');
    if (count.status !== 'Onay Bekliyor') throw fail(400, 'Yalnız onay bekleyen sayım taslağa alınır.');
    const other = await StockCount.findOne({
        where: {
            branch_id: branchId,
            status: 'Taslak',
            id: { [Op.ne]: count.id }
        }
    });
    if (other) throw fail(400, 'Bu şubede açık bir sayım var.');
    await count.update({ status: 'Taslak' });
    return presentSession(count);
};

exports.cancelCount = async (countId, branchId) => {
    const count = await loadSession(countId, branchId);
    if (!count) throw fail(404, 'Sayım bulunamadı.');
    if (!OPEN_STATUSES.includes(count.status)) throw fail(400, 'Bu sayım iptal edilemez.');
    await count.update({ status: 'İptal', completed_at: new Date() });
    return presentSession(count);
};

exports.approveCount = async (countId, branchId, user) => {
    const result = await sequelize.transaction(async (transaction) => {
        const count = await lockCount(countId, branchId, transaction);
        if (!count) throw fail(404, 'Sayım bulunamadı.');
        if (count.status !== 'Onay Bekliyor') throw fail(400, 'Yalnız onay bekleyen sayım stoğa işlenir.');
        const items = await StockCountItem.findAll({
            where: { stock_count_id: count.id },
            transaction,
            ...rowLock(transaction)
        });
        if (!items.length) throw fail(400, 'En az bir kalem sayılmalı.');
        let net = 0;
        let moved = 0;
        for (const item of items) {
            const diff = round2(item.diff_amount);
            if (!diff) continue;
            let row = await BranchStock.findOne({
                where: { branch_id: branchId, ingredient_id: item.ingredient_id },
                transaction,
                ...rowLock(transaction)
            });
            if (!row) {
                row = await BranchStock.create({
                    branch_id: branchId,
                    ingredient_id: item.ingredient_id,
                    stock_amount: 0
                }, { transaction });
            }
            await row.increment('stock_amount', { by: diff, transaction });
            await StockMovement.create({
                branch_id: branchId,
                ingredient_id: item.ingredient_id,
                user_id: user.id,
                type: 'sayim',
                delta_amount: diff,
                reference_id: count.id,
                note: null
            }, { transaction });
            net = round2(net + diff);
            moved += 1;
        }
        await count.update({
            status: 'Tamamlandı',
            approved_by: user.id,
            completed_at: new Date()
        }, { transaction });
        await SystemLog.create({
            branch_id: branchId,
            table_name: 'Stok Sayımı',
            personnel: personName(user),
            message: `Stok sayımı onaylandı. ${items.length} kalem, net fark ${net}.`,
            status: 'Tamamlandı'
        }, { transaction });
        return { id: count.id, moved };
    });
    return {
        count: presentSession(await loadSession(result.id, branchId)),
        moved: result.moved
    };
};
