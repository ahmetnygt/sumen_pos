function configuredOrigins() {
    return String(process.env.CORS_ORIGINS || '')
        .split(',')
        .map(item => item.trim())
        .filter(Boolean);
}

function isAllowedOrigin(origin) {
    if (!origin || origin === 'null' || String(origin).startsWith('file://')) return true;
    const allowed = new Set(configuredOrigins());
    if (process.env.NODE_ENV !== 'production') {
        allowed.add('http://localhost:5573');
        allowed.add('http://localhost:5574');
    }
    return allowed.has(origin);
}

function corsOrigin(origin, callback) {
    if (isAllowedOrigin(origin)) callback(null, true);
    else callback(new Error('CORS'));
}

module.exports = { isAllowedOrigin, corsOrigin };
