const { emitUser } = require('./realtime');

function placeLabel(order) {
    if (!order) return 'Servis';
    if (order.is_fast_sale === true || order.is_fast_sale === 1) return 'Hızlı satış';
    if (order.Table?.name) return order.Table.name;
    if (order.table_id) return `Masa ${order.table_id}`;
    return 'Servis';
}

function lineLabel(item) {
    const name = item.name || 'Sipariş';
    return Number(item.quantity) > 1 ? `${name} ×${item.quantity}` : name;
}

function readyPayload(rows) {
    const items = rows.map(row => ({
        name: row.Product?.name || 'Sipariş',
        quantity: Number(row.quantity) || 1,
        tableName: placeLabel(row.Order)
    }));
    const place = [...new Set(items.map(item => item.tableName))].join(', ');
    const ids = rows.map(row => row.id).sort((a, b) => a - b).join('-');
    const id = `ready-${ids}-${Date.now()}`;

    if (items.length === 1) {
        const item = items[0];
        return {
            id,
            type: 'single',
            label: 'Servise hazır',
            title: item.name,
            body: `${place} · ${item.quantity} adet`,
            tableName: place,
            items
        };
    }

    const shown = items.slice(0, 8).map(lineLabel);
    const extra = items.length - shown.length;
    const names = shown.join(', ') + (extra > 0 ? ` +${extra}` : '');
    return {
        id,
        type: 'bulk',
        label: 'Servise hazır',
        title: `${items.length} ürün hazır`,
        body: `${place} · ${names}`,
        tableName: place,
        items
    };
}

async function notifyReady(req, userId, rows) {
    if (!userId || !rows?.length) return;
    const payload = readyPayload(rows);
    emitUser(req, userId, 'orderReadyToServe', payload);
    try {
        const { sendPush } = require('../services/pushService');
        await sendPush(userId, payload);
    } catch (error) {
        console.error('Hazır bildirimi iletilemedi:', error.message);
    }
}

async function notifyItemOwners(req, rows) {
    const groups = new Map();
    for (const row of rows) {
        if (!row.user_id) continue;
        const key = Number(row.user_id);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    await Promise.all([...groups.entries()].map(([userId, list]) => notifyReady(req, userId, list)));
}

module.exports = { readyPayload, notifyItemOwners };
