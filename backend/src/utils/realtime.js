function emitBranch(req, event, payload) {
    const io = req.app.get('io');
    const branchId = req.user?.branch_id;
    if (!io || !branchId) return;
    io.to(`branch-${branchId}`).emit(event, payload);
}

function emitUser(req, userId, event, payload) {
    const io = req.app.get('io');
    if (!io || !userId) return;
    io.to(`user-${userId}`).emit(event, payload);
}

function emitStationPrint(req) {
    const io = req.app?.get?.('io');
    const branchId = req.user?.branch_id;
    if (!io || !branchId) return;
    io.to(`branch-${branchId}`).emit('stationPrint');
}

function emitKitchen(req, stationIds) {
    const io = req.app.get('io');
    const branchId = req.user?.branch_id;
    if (!io || !branchId) return;
    const ids = [...new Set((stationIds || []).map(id => Number(id)).filter(Number.isInteger))];
    if (!ids.length) return;
    io.to(`kitchen-branch-${branchId}`).emit('updateKitchen');
    ids.forEach(id => io.to(`kitchen-${branchId}-${id}`).emit('updateKitchen'));
}

module.exports = { emitBranch, emitUser, emitKitchen, emitStationPrint };
