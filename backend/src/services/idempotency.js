const { ClientRequest } = require('../models');

const KEY = /^[A-Za-z0-9_-]{8,64}$/;
const STALE_MS = 2 * 60 * 1000;

function ageMs(row) {
    const at = new Date(row.created_at).getTime();
    if (!Number.isFinite(at)) return 0;
    return Date.now() - at;
}

async function claim(req, key) {
    return ClientRequest.create({
        company_id: req.user.company_id,
        branch_id: req.user.branch_id || null,
        user_id: req.user.id || null,
        client_request_id: key,
        status: 'pending'
    });
}

async function beginIdempotent(req) {
    const raw = req.body?.client_request_id;
    if (raw == null || String(raw).trim() === '') return { enabled: false };
    const key = String(raw).trim();
    if (!KEY.test(key)) return { invalid: true };

    const where = { company_id: req.user.company_id, client_request_id: key };
    const existing = await ClientRequest.findOne({ where });
    if (existing) {
        if (existing.status === 'done') return { replay: existing };
        if (ageMs(existing) < STALE_MS) return { busy: true };
        await existing.destroy();
    }

    try {
        const row = await claim(req, key);
        return { row };
    } catch (error) {
        const again = await ClientRequest.findOne({ where });
        if (!again) throw error;
        if (again.status === 'done') return { replay: again };
        if (ageMs(again) >= STALE_MS) {
            await again.destroy();
            const row = await claim(req, key);
            return { row };
        }
        return { busy: true };
    }
}

async function finishIdempotent(row, statusCode, body) {
    if (!row) return;
    await row.update({
        status: 'done',
        status_code: statusCode,
        response_body: JSON.stringify(body ?? {})
    });
}

async function abortIdempotent(row) {
    if (!row) return;
    await row.destroy();
}

function replayIdempotent(res, row) {
    let body = {};
    try { body = JSON.parse(row.response_body || '{}'); } catch (error) { body = {}; }
    return res.status(row.status_code || 200).json(body);
}

module.exports = { beginIdempotent, finishIdempotent, abortIdempotent, replayIdempotent };
