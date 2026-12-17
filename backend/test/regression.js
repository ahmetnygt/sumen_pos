process.env.DB_DIALECT = 'sqlite';
process.env.DB_STORAGE = './data/regression.sqlite';

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const dbFile = path.resolve(__dirname, '../data/regression.sqlite');
for (const file of [dbFile, `${dbFile}-journal`, `${dbFile}-wal`, `${dbFile}-shm`]) {
    if (fs.existsSync(file)) fs.unlinkSync(file);
}

const {
    sequelize, Company, Branch, User, Table, Product, Ingredient, Recipe, BranchStock, Order, OrderItem, FloorDecoration, FloorSalon,
    StockMovement, SystemLog
} = require('../src/models');
const reservationController = require('../src/controllers/reservationController');
const orderService = require('../src/services/orderService');
const shiftService = require('../src/services/shiftService');
const branchController = require('../src/controllers/branchController');
const userController = require('../src/controllers/userController');
const reportController = require('../src/controllers/reportController');
const tableController = require('../src/controllers/tableController');
const stockCountController = require('../src/controllers/stockCountController');
const goodsReceiptController = require('../src/controllers/goodsReceiptController');
const inventoryService = require('../src/services/inventoryService');
const orderController = require('../src/controllers/orderController');
const { shouldSeedLocalDummy, seedLocalDummy } = require('../src/seed/localDummy');
const { isAllowedOrigin } = require('../src/utils/corsOrigins');

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function invoke(handler, req) {
    return new Promise((resolve, reject) => {
        const res = {
            statusCode: 200,
            body: null,
            status(code) { this.statusCode = code; return this; },
            json(payload) { this.body = payload; resolve(this); return this; }
        };
        Promise.resolve(handler(req, res)).catch(reject);
    });
}

async function main() {
    await sequelize.sync({ force: true });

    const company = await Company.create({ name: 'Deneme', code: '1001' });
    const branch = await Branch.create({ company_id: company.id, name: 'Merkez', code: '2001' });
    const keep = await Branch.create({ company_id: company.id, name: 'Duracak', code: '2002' });
    const cashier = await User.create({
        name: 'Kasa', surname: 'Bir', user_pin: '1000', pass_pin: '1000', role: 'Kasa',
        company_id: company.id, branch_id: branch.id
    });
    const admin = await User.create({
        name: 'Yonetici', surname: 'Bir', user_pin: '2000', pass_pin: '2000', role: 'Admin',
        company_id: company.id, branch_id: null
    });
    const product = await Product.create({ name: 'Cay', price: 100, company_id: company.id, is_active: true });
    const milk = await Ingredient.create({ name: 'Sut', unit: 'adet', company_id: company.id, stock_amount: 0 });
    const stockProduct = await Product.create({ name: 'Latte', price: 50, company_id: company.id, is_active: true });
    await Recipe.create({ product_id: stockProduct.id, option_id: null, ingredient_id: milk.id, amount_used: 3 });
    await BranchStock.create({ branch_id: branch.id, ingredient_id: milk.id, stock_amount: 1 });

    const tablePay = await Table.create({ name: 'Masa 1', branch_id: branch.id, status: 'Boş' });
    await orderService.addItemsToOrder(
        tablePay.id, cashier.id,
        [{ productId: product.id, quantity: 1, price: 1 }],
        branch.id, company.id, false
    );
    const priced = await OrderItem.findOne({ where: { product_id: product.id } });
    assert(Number(priced.price) === 100, 'istemci fiyatı yok sayılmadı');

    const partial = await orderService.processPayment(tablePay.id, 40, 'Nakit', [], branch.id);
    assert(partial.isFullyPaid === false, 'kısmi ödeme hesabı kapatmamalı');
    let openOrder = await Order.findOne({ where: { table_id: tablePay.id } });
    assert(openOrder.status === 'Açık' && Number(openOrder.paid_amount) === 40, 'kısmi ödeme 40 yazılmalı');

    await orderService.applyDiscount(tablePay.id, 'percent', 100, branch.id);
    openOrder = await Order.findOne({ where: { table_id: tablePay.id } });
    assert(openOrder.status === 'Açık' && Number(openOrder.discount_amount) === 60, 'iskonto adisyonu kapatmamalı');

    const closedPay = await orderService.processPayment(tablePay.id, 0, 'Nakit', [], branch.id);
    assert(closedPay.isFullyPaid === true, 'kalan sıfırken ödeme kapatmalı');

    const tableStock = await Table.create({ name: 'Masa 2', branch_id: branch.id, status: 'Boş' });
    let shortFailed = false;
    try {
        await orderService.addItemToOrder(tableStock.id, cashier.id, stockProduct.id, 1, [], branch.id, company.id, false);
    } catch (error) {
        shortFailed = error.code === 'STOCK_SHORT';
    }
    assert(shortFailed, 'stok uyarısı dönmeli');
    let milkRow = await BranchStock.findOne({ where: { branch_id: branch.id, ingredient_id: milk.id } });
    assert(Number(milkRow.stock_amount) === 1, 'onaysız satış stoku düşürmemeli');

    await orderService.addItemToOrder(tableStock.id, cashier.id, stockProduct.id, 1, [], branch.id, company.id, true);
    milkRow = await BranchStock.findOne({ where: { branch_id: branch.id, ingredient_id: milk.id } });
    assert(Number(milkRow.stock_amount) === -2, 'onaylı satış eksi stoka inebilmeli');

    const opened = await shiftService.openShift(branch.id, cashier.id, 100);
    assert(Number(opened.shift.starting_cash) === 100, 'açılış tutarı yazılmalı');
    let secondOpenFailed = false;
    try {
        await shiftService.openShift(branch.id, cashier.id, 10);
    } catch (error) {
        secondOpenFailed = error.message === 'Bu şubede açık vardiya var.';
    }
    assert(secondOpenFailed, 'ikinci açık vardiya reddedilmeli');

    const shiftProduct = await Product.create({ name: 'Su', price: 30, company_id: company.id, is_active: true });
    const tableShift = await Table.create({ name: 'Masa 3', branch_id: branch.id, status: 'Boş' });
    await orderService.addItemToOrder(tableShift.id, cashier.id, shiftProduct.id, 1, [], branch.id, company.id, false);
    await orderService.processPayment(tableShift.id, 30, 'Nakit', [], branch.id);
    const current = await shiftService.currentShift(branch.id);
    assert(current.nakit === 30 && current.revenue === 30, 'vardiya cirosu açılıştan sonraki nakit olmalı');
    assert(current.expected_cash === 130, 'beklenen kasa açılış artı nakit olmalı');
    const closedShift = await shiftService.closeShift(branch.id, 120);
    assert(closedShift.difference === -10 && closedShift.shift.status === 'Kapalı', 'kapanış farkı yazılmalı');
    const afterClose = await shiftService.currentShift(branch.id);
    assert(afterClose.shift === null && afterClose.revenue === 0, 'kapalı vardiya boş dönmeli');

    const report = await invoke(reportController.getSalesReport, {
        user: { branch_id: branch.id },
        query: { page: '1', limit: '1' }
    });
    assert(report.statusCode === 200 && report.body.records.length === 1, 'satış listesi sayfalanmalı');
    assert(report.body.total >= 2 && report.body.summary.total === 70, 'özet filtrenin tamamını tutmalı');
    assert(report.body.summary.indirim === 60, 'iskonto özetinde durmalı');
    assert(report.body.records[0].description && report.body.records[0].payments, 'kayıt açıklama ve tahsilat taşımalı');
    const reportPage2 = await invoke(reportController.getSalesReport, {
        user: { branch_id: branch.id },
        query: { page: '2', limit: '1' }
    });
    assert(reportPage2.body.records.length === 1 && reportPage2.body.page === 2, 'ikinci sayfa gelmeli');

    const oldHash = admin.pass_pin;
    const pinUpdate = await invoke(userController.updateUser, {
        user: { company_id: company.id },
        params: { id: String(admin.id) },
        body: { name: 'Yeni', surname: 'Ad', pin: '2222', password: '', role: 'Admin' }
    });
    assert(pinUpdate.statusCode === 200 && pinUpdate.body.user.user_pin === '2222', 'PIN güncellenmeli');
    await admin.reload();
    assert(admin.pass_pin === oldHash && admin.name === 'Yeni', 'boş şifre eski hash’i korumalı');

    const passUpdate = await invoke(userController.updateUser, {
        user: { company_id: company.id },
        params: { id: String(admin.id) },
        body: { password: '3333', role: 'Admin' }
    });
    assert(passUpdate.statusCode === 200, 'şifre güncellenmeli');
    await admin.reload();
    assert(await bcrypt.compare('3333', admin.pass_pin), 'yeni şifre hash’lenmeli');

    const duplicate = await invoke(userController.updateUser, {
        user: { company_id: company.id },
        params: { id: String(cashier.id) },
        body: { pin: '2222', role: 'Kasa', branch_id: branch.id }
    });
    assert(duplicate.statusCode === 400, 'aynı PIN reddedilmeli');

    const waiter = await User.create({
        name: 'Garson', surname: 'Bir', user_pin: '3000', pass_pin: '3000', role: 'Garson',
        company_id: company.id, branch_id: branch.id
    });
    await Order.create({
        branch_id: branch.id, user_id: waiter.id, status: 'Ödendi', total_amount: 10, paid_amount: 10
    });
    const blockedDelete = await invoke(userController.deleteUser, {
        user: { company_id: company.id },
        params: { id: String(waiter.id) }
    });
    assert(
        blockedDelete.statusCode === 400 && blockedDelete.body.message.includes('PIN'),
        'siparişi olan personel açık mesajla silinmemeli'
    );
    const adminDelete = await invoke(userController.deleteUser, {
        user: { company_id: company.id },
        params: { id: String(admin.id) }
    });
    assert(adminDelete.statusCode === 400, 'yönetici silinmemeli');

    const staffed = await Branch.create({ company_id: company.id, name: 'Personelli', code: '2003' });
    await User.create({
        name: 'Sube', surname: 'Personel', user_pin: '4000', pass_pin: '4000', role: 'Garson',
        company_id: company.id, branch_id: staffed.id
    });
    const staffedDelete = await invoke(branchController.deleteBranch, {
        user: { company_id: company.id },
        params: { id: String(staffed.id) }
    });
    assert(staffedDelete.statusCode === 400, 'personelli şube silinmemeli');
    const staffedRow = await Branch.findByPk(staffed.id);
    assert(staffedRow.is_active === true, 'personelli şube aktif kalmalı');

    const empty = await Branch.create({ company_id: company.id, name: 'Bos', code: '2004' });
    const emptyDelete = await invoke(branchController.deleteBranch, {
        user: { company_id: company.id },
        params: { id: String(empty.id) }
    });
    assert(emptyDelete.statusCode === 200 && !(await Branch.findByPk(empty.id)), 'boş şube silinmeli');

    const historic = await Branch.create({ company_id: company.id, name: 'Gecmis', code: '2005' });
    await Order.create({
        branch_id: historic.id, user_id: null, status: 'Ödendi', total_amount: 5, paid_amount: 5
    });
    const historicDelete = await invoke(branchController.deleteBranch, {
        user: { company_id: company.id },
        params: { id: String(historic.id) }
    });
    const historicRow = await Branch.findByPk(historic.id);
    assert(historicDelete.statusCode === 200 && historicRow.is_active === false, 'geçmişi olan şube pasife alınmalı');
    assert(keep.is_active === true, 'diğer şube durmalı');

    const wide = await Table.create({ name: 'Tas', branch_id: branch.id, status: 'Boş' });
    const kept = await Table.create({ name: 'Orta', branch_id: branch.id, status: 'Boş' });
    const layout = await invoke(tableController.saveLayout, {
        user: { company_id: company.id },
        body: {
            items: [
                { id: wide.id, canvas_x: -40, canvas_y: 5000, canvas_w: 10, canvas_h: 9000 },
                { id: kept.id, canvas_x: 100, canvas_y: 80, canvas_w: 140, canvas_h: 90 }
            ]
        }
    });
    assert(layout.statusCode === 200, 'plan kaydı dönmeli');
    await wide.reload();
    await kept.reload();
    assert(wide.canvas_x === 0 && wide.canvas_w === 80 && wide.canvas_h === 800 && wide.canvas_y === 0, 'sınır dışı plan içeri alınmalı');
    assert(kept.canvas_x === 100 && kept.canvas_y === 80 && kept.canvas_w === 140 && kept.canvas_h === 90, 'geçerli plan olduğu gibi yazılmalı');

    const home = await FloorSalon.create({ branch_id: branch.id, name: 'Salon', sort_order: 0 });
    await wide.update({ salon_id: home.id });
    await kept.update({ salon_id: home.id });

    const decor = await invoke(tableController.saveLayout, {
        user: { company_id: company.id },
        body: {
            branch_id: branch.id,
            salon_id: home.id,
            decorations: [
                { kind: 'wall', canvas_x: -100, canvas_y: 9000, canvas_w: 10, canvas_h: 5 }
            ]
        }
    });
    assert(decor.statusCode === 200, 'süs kaydı dönmeli');
    const wall = await FloorDecoration.findOne({ where: { branch_id: branch.id, kind: 'wall' } });
    assert(wall && wall.canvas_x === 0 && wall.canvas_y === 784 && wall.canvas_w === 40 && wall.canvas_h === 16 && wall.label === 'Duvar', 'sınır dışı duvar içeri alınmalı');

    const blank = await invoke(tableController.saveLayout, {
        user: { company_id: company.id },
        body: {
            branch_id: branch.id,
            salon_id: home.id,
            decorations: [
                { id: wall.id, kind: 'wall', canvas_x: 0, canvas_y: 0, canvas_w: 480, canvas_h: 28 },
                { kind: 'label', label: '   ', canvas_x: 10, canvas_y: 10, canvas_w: 180, canvas_h: 48 }
            ]
        }
    });
    assert(blank.statusCode === 200, 'boş alan kaydedilmeli');
    const emptyArea = await FloorDecoration.findOne({ where: { branch_id: branch.id, kind: 'label' } });
    assert(emptyArea && emptyArea.label === '', 'boş yazı kayda geçmeli');
    assert(await FloorDecoration.count({ where: { branch_id: branch.id } }) === 2, 'boş alan duvarı silmemeli');

    const tablesOnly = await invoke(tableController.saveLayout, {
        user: { company_id: company.id },
        body: {
            items: [{ id: kept.id, canvas_x: 100, canvas_y: 80, canvas_w: 140, canvas_h: 90 }]
        }
    });
    assert(tablesOnly.statusCode === 200, 'yalnız masa kaydı dönmeli');
    assert(await FloorDecoration.count({ where: { branch_id: branch.id } }) === 2, 'yalnız masa kaydı süsü silmemeli');

    const named = await invoke(tableController.saveLayout, {
        user: { company_id: company.id },
        body: {
            branch_id: branch.id,
            salon_id: home.id,
            decorations: [
                { id: wall.id, kind: 'wall', canvas_x: 0, canvas_y: 0, canvas_w: 480, canvas_h: 28 },
                { kind: 'bar', label: 'Tezgah', canvas_x: 40, canvas_y: 40, canvas_w: 320, canvas_h: 90 },
                { kind: 'label', label: '  Sahne  ', canvas_x: 80, canvas_y: 80, canvas_w: 180, canvas_h: 48 }
            ]
        }
    });
    assert(named.statusCode === 200, 'adlı süs kaydı dönmeli');
    const rows = await FloorDecoration.findAll({ where: { branch_id: branch.id }, order: [['id', 'ASC']] });
    assert(rows.length === 3, 'üç süs durmalı');
    assert(rows.find(row => row.kind === 'bar').label === 'Bar', 'bar yazısı sabit olmalı');
    assert(rows.find(row => row.kind === 'label').label === 'Sahne', 'yazı kırpılmalı');

    const listed = await invoke(tableController.listDecorations, { user: { branch_id: branch.id } });
    const tableList = await invoke(tableController.getAllTables, { user: { branch_id: branch.id } });
    assert(listed.statusCode === 200 && listed.body.length === 3, 'süs listesi gelmeli');
    assert(Array.isArray(tableList.body) && tableList.body.every(row => row.kind == null), 'masa listesi süs taşımaz');

    const garden = await invoke(tableController.createSalon, {
        user: { company_id: company.id },
        body: { branch_id: branch.id, name: '  Bahçe  ' }
    });
    assert(garden.statusCode === 201 && garden.body.name === 'Bahçe', 'salon adı kırpılmalı');
    const gardenDecor = await invoke(tableController.saveLayout, {
        user: { company_id: company.id },
        body: {
            branch_id: branch.id,
            salon_id: garden.body.id,
            decorations: [{ kind: 'label', label: 'Bahçe', canvas_x: 20, canvas_y: 20, canvas_w: 180, canvas_h: 48 }]
        }
    });
    assert(gardenDecor.statusCode === 200, 'ikinci salon kaydı dönmeli');
    assert(await FloorDecoration.count({ where: { salon_id: home.id } }) === 3, 'ikinci salon birincinin alanını silmemeli');

    const blocked = await invoke(tableController.deleteSalon, {
        user: { company_id: company.id },
        params: { id: String(home.id) }
    });
    assert(blocked.statusCode === 400, 'masalı salon silinmemeli');
    const removedGarden = await invoke(tableController.deleteSalon, {
        user: { company_id: company.id },
        params: { id: String(garden.body.id) }
    });
    assert(removedGarden.statusCode === 200, 'masasız salon silinmeli');
    const last = await invoke(tableController.deleteSalon, {
        user: { company_id: company.id },
        params: { id: String(home.id) }
    });
    assert(last.statusCode === 400, 'son salon silinmemeli');

    const countAdmin = await User.create({
        name: 'Sayim', surname: 'Patron', user_pin: '6100', pass_pin: '6100', role: 'Admin',
        company_id: company.id, branch_id: null
    });
    const whisky = await Ingredient.create({
        name: 'Viski', unit: 'cl', company_id: company.id, stock_amount: 0, zone: 'Bar', pack_size: 70
    });
    const sugar = await Ingredient.create({
        name: 'Seker', unit: 'kg', company_id: company.id, stock_amount: 0, zone: 'Mutfak'
    });
    await BranchStock.create({ branch_id: branch.id, ingredient_id: whisky.id, stock_amount: 100 });
    await BranchStock.create({ branch_id: branch.id, ingredient_id: sugar.id, stock_amount: 40 });
    const countApp = { get() { return null; } };
    const waiterActor = {
        id: waiter.id, role: 'Garson', company_id: company.id, branch_id: branch.id,
        name: waiter.name, surname: waiter.surname
    };
    const adminActor = {
        id: countAdmin.id, role: 'Admin', company_id: company.id, branch_id: branch.id,
        name: countAdmin.name, surname: countAdmin.surname
    };
    const deniedCount = await invoke(stockCountController.create, {
        app: countApp, user: waiterActor, body: {}
    });
    assert(deniedCount.statusCode === 403, 'yetkisiz garson sayım açamamalı');
    await waiter.update({ can_count_stock: true });
    const openedCount = await invoke(stockCountController.create, {
        app: countApp, user: waiterActor, body: { zone: 'Bar', note: 'Gece' }
    });
    assert(openedCount.statusCode === 201 && openedCount.body.status === 'Taslak', 'yetkili garson sayım açmalı');
    const savedCount = await invoke(stockCountController.saveItem, {
        app: countApp,
        user: waiterActor,
        params: { id: String(openedCount.body.id) },
        body: { ingredient_id: whisky.id, pack_count: 1, open_amount: 20 }
    });
    assert(savedCount.statusCode === 200 && savedCount.body.item.counted_amount === 90, 'şişe ve açık miktar toplanmalı');
    const blind = await invoke(stockCountController.active, {
        app: countApp, user: waiterActor, query: { blind: 'true' }
    });
    const blindText = JSON.stringify(blind.body);
    assert(blind.statusCode === 200, 'kör sayım listesi dönmeli');
    assert(
        !blindText.includes('expected_amount') && !blindText.includes('diff_amount') && !blindText.includes('stock_amount'),
        'kör sayım stok göstermemeli'
    );
    const waiterApprove = await invoke(stockCountController.approve, {
        app: countApp, user: waiterActor, params: { id: String(openedCount.body.id) }
    });
    assert(waiterApprove.statusCode === 403, 'garson sayımı onaylayamamalı');
    const submitted = await invoke(stockCountController.submit, {
        app: countApp, user: waiterActor, params: { id: String(openedCount.body.id) }
    });
    assert(submitted.statusCode === 200 && submitted.body.status === 'Onay Bekliyor', 'sayım onaya gitmeli');
    const shot = await Product.create({ name: 'Shot', price: 10, company_id: company.id, is_active: true });
    await Recipe.create({ product_id: shot.id, option_id: null, ingredient_id: whisky.id, amount_used: 15 });
    const countTable = await Table.create({ name: 'Sayim', branch_id: branch.id, status: 'Boş' });
    await orderService.addItemToOrder(countTable.id, cashier.id, shot.id, 1, [], branch.id, company.id, true);
    let whiskyRow = await BranchStock.findOne({ where: { branch_id: branch.id, ingredient_id: whisky.id } });
    assert(Number(whiskyRow.stock_amount) === 85, 'onay öncesi satış stoğu düşürmeli');
    const approved = await invoke(stockCountController.approve, {
        app: countApp, user: adminActor, params: { id: String(openedCount.body.id) }
    });
    assert(approved.statusCode === 200 && approved.body.count.status === 'Tamamlandı', 'yönetici sayımı onaylamalı');
    await whiskyRow.reload();
    assert(Number(whiskyRow.stock_amount) === 75, 'onay sayılan değeri değil farkı işlemeli');
    const sugarRow = await BranchStock.findOne({ where: { branch_id: branch.id, ingredient_id: sugar.id } });
    assert(Number(sugarRow.stock_amount) === 40, 'sayılmayan hammadde durmalı');
    const movement = await StockMovement.findOne({ where: { ingredient_id: whisky.id, type: 'sayim' } });
    assert(movement && Number(movement.delta_amount) === -10, 'sayım hareketi farkı yazmalı');
    const sugarMove = await StockMovement.count({ where: { ingredient_id: sugar.id } });
    assert(sugarMove === 0, 'sayılmayan hammaddeye hareket yazılmamalı');
    const countLog = await SystemLog.findOne({ where: { branch_id: branch.id, table_name: 'Stok Sayımı' } });
    assert(countLog && countLog.message.includes('onaylandı'), 'sayım günlüğü oluşmalı');

    const reserveReq = {
        app: { get() { return null; } },
        user: { branch_id: branch.id, role: 'Kasa' }
    };
    const reserved = await invoke(reservationController.createReservation, {
        ...reserveReq,
        body: {
            guest_name: 'Ayse',
            party_size: 4,
            table_id: tablePay.id,
            starts_at: '2026-10-16T20:00',
            phone: '555'
        }
    });
    assert(reserved.statusCode === 201 && reserved.body.status === 'Bekliyor' && reserved.body.table_name === 'Masa 1', 'rezervasyon açılmalı');
    await tablePay.reload();
    assert(tablePay.status === 'Boş', 'rezervasyon masayı doldurmamalı');
    const clash = await invoke(reservationController.createReservation, {
        ...reserveReq,
        body: { guest_name: 'Ali', party_size: 2, table_id: tablePay.id, starts_at: '2026-10-16T21:00' }
    });
    assert(clash.statusCode === 400, 'çakışan rezervasyon reddedilmeli');
    const otherTable = await invoke(reservationController.createReservation, {
        ...reserveReq,
        body: { guest_name: 'Veli', party_size: 2, table_id: tableShift.id, starts_at: '2026-10-16T20:30' }
    });
    assert(otherTable.statusCode === 201, 'başka masa aynı saatte alınmalı');
    const dayList = await invoke(reservationController.listReservations, {
        ...reserveReq,
        query: { date: '2026-10-16' }
    });
    assert(dayList.statusCode === 200 && dayList.body.length === 2, 'gün listesi iki kayıt döndürmeli');
    const arrived = await invoke(reservationController.updateReservationStatus, {
        ...reserveReq,
        user: { branch_id: branch.id, role: 'Garson' },
        params: { id: String(reserved.body.id) },
        body: { status: 'Geldi' }
    });
    assert(arrived.statusCode === 200 && arrived.body.status === 'Geldi', 'garson geldi işaretlemeli');
    const waiterCancel = await invoke(reservationController.updateReservationStatus, {
        ...reserveReq,
        user: { branch_id: branch.id, role: 'Garson' },
        params: { id: String(otherTable.body.id) },
        body: { status: 'İptal' }
    });
    assert(waiterCancel.statusCode === 403, 'garson iptal edememeli');

    const gin = await Ingredient.create({
        name: 'Cin', unit: 'cl', company_id: company.id, stock_amount: 0, pack_size: 70
    });
    await BranchStock.create({ branch_id: branch.id, ingredient_id: gin.id, stock_amount: 10, avg_unit_cost: 10 });
    const receiptApp = { get() { return null; } };
    const kasaActor = {
        id: cashier.id, role: 'Kasa', company_id: company.id, branch_id: branch.id
    };
    const deniedReceipt = await invoke(goodsReceiptController.create, {
        app: receiptApp,
        user: kasaActor,
        body: { supplier_name: 'Depo', document_no: 'A1', document_date: '2026-12-06' }
    });
    assert(deniedReceipt.statusCode === 403, 'kasa mal kabul açamamalı');
    const openedReceipt = await invoke(goodsReceiptController.create, {
        app: receiptApp,
        user: adminActor,
        body: { supplier_name: 'Depo', document_no: 'A1', document_date: '2026-12-06' }
    });
    assert(openedReceipt.statusCode === 201 && openedReceipt.body.status === 'Taslak', 'yönetici belge açmalı');
    const duplicateReceipt = await invoke(goodsReceiptController.create, {
        app: receiptApp,
        user: adminActor,
        body: { supplier_name: 'Depo', document_no: 'A1', document_date: '2026-12-06' }
    });
    assert(duplicateReceipt.statusCode === 400, 'aynı belge ikinci kez açılmamalı');
    const lined = await invoke(goodsReceiptController.addLine, {
        app: receiptApp,
        user: adminActor,
        params: { id: String(openedReceipt.body.id) },
        body: { ingredient_id: gin.id, pack_count: 2, pack_price: 1400 }
    });
    assert(lined.statusCode === 201 && lined.body.lines[0].qty === 140 && lined.body.lines[0].unit_cost === 20, 'paket stoğa ve birim maliyete bölünmeli');
    const approvedReceipt = await invoke(goodsReceiptController.approve, {
        app: receiptApp,
        user: adminActor,
        params: { id: String(openedReceipt.body.id) }
    });
    assert(approvedReceipt.statusCode === 200 && approvedReceipt.body.status === 'Onaylandı', 'belge onaylanmalı');
    let ginRow = await BranchStock.findOne({ where: { branch_id: branch.id, ingredient_id: gin.id } });
    assert(Number(ginRow.stock_amount) === 150 && Number(ginRow.avg_unit_cost) === 19.3333, 'ilk alış ortalamayı kurmalı');
    const again = await invoke(goodsReceiptController.approve, {
        app: receiptApp,
        user: adminActor,
        params: { id: String(openedReceipt.body.id) }
    });
    assert(again.statusCode === 400, 'aynı belge ikinci kez onaylanmamalı');
    const secondReceipt = await invoke(goodsReceiptController.create, {
        app: receiptApp,
        user: adminActor,
        body: { supplier_name: 'Depo', document_no: 'A2', document_date: '2026-12-07' }
    });
    await invoke(goodsReceiptController.addLine, {
        app: receiptApp,
        user: adminActor,
        params: { id: String(secondReceipt.body.id) },
        body: { ingredient_id: gin.id, pack_count: 1, pack_price: 2100 }
    });
    const secondApproved = await invoke(goodsReceiptController.approve, {
        app: receiptApp,
        user: adminActor,
        params: { id: String(secondReceipt.body.id) }
    });
    assert(secondApproved.statusCode === 200, 'ikinci alış onaylanmalı');
    await ginRow.reload();
    assert(Number(ginRow.stock_amount) === 220 && Number(ginRow.avg_unit_cost) === 22.7273, 'ikinci alış ortalamayı birleştirmeli');
    const ginShot = await Product.create({ name: 'Cin Shot', price: 10, company_id: company.id, is_active: true });
    await Recipe.create({ product_id: ginShot.id, option_id: null, ingredient_id: gin.id, amount_used: 10 });
    const ginTable = await Table.create({ name: 'Cin', branch_id: branch.id, status: 'Boş' });
    await orderService.addItemToOrder(ginTable.id, cashier.id, ginShot.id, 1, [], branch.id, company.id, true);
    await ginRow.reload();
    assert(Number(ginRow.stock_amount) === 210 && Number(ginRow.avg_unit_cost) === 22.7273, 'satış şube fiyatını bozmamalı');
    const reversed = await invoke(goodsReceiptController.reverse, {
        app: receiptApp,
        user: adminActor,
        params: { id: String(openedReceipt.body.id) }
    });
    assert(reversed.statusCode === 200 && reversed.body.status === 'İptal', 'onaylı belge geri alınmalı');
    await ginRow.reload();
    assert(Number(ginRow.stock_amount) === 70 && Number(ginRow.avg_unit_cost) === 27.5, 'geri alma maliyeti baştan kurmalı');
    const listedIngredients = await inventoryService.getAllIngredients(company.id, branch.id);
    const listedGin = listedIngredients.find(row => row.id === gin.id);
    assert(listedGin && Number(listedGin.avg_unit_cost) === 27.5, 'hammadde listesi şube fiyatını döndürmeli');
    const receiptMove = await StockMovement.findAll({ where: { ingredient_id: gin.id, type: 'mal_kabul', reference_id: openedReceipt.body.id } });
    assert(receiptMove.length === 2 && receiptMove.some(row => Number(row.delta_amount) === -140), 'geri alma eksi hareket yazmalı');
    const bundled = await invoke(goodsReceiptController.create, {
        app: receiptApp,
        user: adminActor,
        body: {
            supplier_name: 'Depo',
            document_no: 'A3',
            document_date: '2026-12-08',
            lines: [{ ingredient_id: gin.id, pack_count: 1, pack_price: 700 }]
        }
    });
    assert(
        bundled.statusCode === 201
        && bundled.body.lines.length === 1
        && bundled.body.lines[0].qty === 70
        && Number(bundled.body.lines[0].unit_cost) === 10,
        'başlık ve satır birlikte kaydolmalı'
    );
    const cleared = await invoke(goodsReceiptController.update, {
        app: receiptApp,
        user: adminActor,
        params: { id: String(bundled.body.id) },
        body: {
            supplier_name: 'Depo',
            document_no: 'A3',
            document_date: '2026-12-08',
            lines: []
        }
    });
    assert(cleared.statusCode === 200 && cleared.body.lines.length === 0, 'kayıt satırları baştan yazmalı');

    console.log('FAZ6_OK');

    const prevNode = process.env.NODE_ENV;
    const prevSeed = process.env.SEED_LOCAL_DUMMY;
    const prevCors = process.env.CORS_ORIGINS;
    const quiet = { get() { return null; } };
    try {
        delete process.env.SEED_LOCAL_DUMMY;
        process.env.NODE_ENV = 'production';
        assert(shouldSeedLocalDummy('sqlite') === false, 'production sqlite seed kapalı olmalı');
        assert(shouldSeedLocalDummy('mysql') === false, 'mysql seed kapalı olmalı');
        const beforeDublin = await Company.count({ where: { code: '2000' } });
        await seedLocalDummy();
        const afterDublin = await Company.count({ where: { code: '2000' } });
        assert(beforeDublin === 0 && afterDublin === 0, 'production seed firma 2000 yazmamalı');

        process.env.SEED_LOCAL_DUMMY = 'true';
        assert(shouldSeedLocalDummy('mysql') === true, 'SEED_LOCAL_DUMMY seed açmalı');
        process.env.SEED_LOCAL_DUMMY = 'false';
        process.env.NODE_ENV = 'development';
        assert(shouldSeedLocalDummy('sqlite') === false, 'SEED_LOCAL_DUMMY=false seed kapatmalı');

        process.env.NODE_ENV = 'production';
        process.env.CORS_ORIGINS = 'https://sumenadisyon.com.tr';
        assert(isAllowedOrigin(undefined) === true, 'originsuz istek kabul edilmeli');
        assert(isAllowedOrigin('null') === true, 'null origin kabul edilmeli');
        assert(isAllowedOrigin('file://') === true, 'file origin kabul edilmeli');
        assert(isAllowedOrigin('https://sumenadisyon.com.tr') === true, 'izinli origin kabul edilmeli');
        assert(isAllowedOrigin('http://localhost:5573') === false, 'production localhost kapalı olmalı');
        process.env.NODE_ENV = 'development';
        assert(isAllowedOrigin('http://localhost:5574') === true, 'geliştirme pwa portu açık olmalı');
        assert(isAllowedOrigin('https://evil.example') === false, 'listede olmayan origin kapalı olmalı');

        const savedReceipt = await invoke(branchController.updateBranch, {
            user: { company_id: company.id },
            params: { id: String(branch.id) },
            body: { review_qr_url: 'https://g.page/r/test/review', receipt_footer: 'Afiyet olsun' }
        });
        assert(savedReceipt.statusCode === 200 && savedReceipt.body.review_qr_url === 'https://g.page/r/test/review' && savedReceipt.body.receipt_footer === 'Afiyet olsun', 'fiş alanları yazılmalı');

        const badReceipt = await invoke(branchController.updateBranch, {
            user: { company_id: company.id },
            params: { id: String(branch.id) },
            body: { review_qr_url: 'javascript:alert(1)' }
        });
        assert(badReceipt.statusCode === 400, 'javascript linki reddedilmeli');

        const keptReceipt = await invoke(branchController.updateBranch, {
            user: { company_id: company.id },
            params: { id: String(branch.id) },
            body: { name: 'Merkez' }
        });
        assert(keptReceipt.statusCode === 200 && keptReceipt.body.review_qr_url === 'https://g.page/r/test/review', 'fiş alanı korunmalı');

        const clearedReceipt = await invoke(branchController.updateBranch, {
            user: { company_id: company.id },
            params: { id: String(branch.id) },
            body: { review_qr_url: '   ', receipt_footer: '' }
        });
        assert(clearedReceipt.statusCode === 200 && !clearedReceipt.body.review_qr_url && !clearedReceipt.body.receipt_footer, 'boş fiş alanı temizlenmeli');

        await invoke(branchController.updateBranch, {
            user: { company_id: company.id },
            params: { id: String(branch.id) },
            body: { review_qr_url: 'https://g.page/r/test/review', receipt_footer: 'Afiyet olsun' }
        });
        const receiptRead = await invoke(branchController.receiptSettings, {
            user: { company_id: company.id, branch_id: branch.id, role: 'Kasa' }
        });
        assert(receiptRead.statusCode === 200 && receiptRead.body.company_name === 'Deneme' && receiptRead.body.review_qr_url === 'https://g.page/r/test/review', 'fiş ayarı okunmalı');

        const idemTable = await Table.create({ name: 'Idem', branch_id: branch.id, status: 'Boş' });
        const idemUser = { id: cashier.id, branch_id: branch.id, company_id: company.id, name: 'Kasa', role: 'Kasa' };
        const idemBody = {
            client_request_id: 'idem-key-0001',
            items: [{ productId: product.id, quantity: 1 }]
        };
        const firstAdd = await invoke(orderController.addItems, {
            app: quiet,
            user: idemUser,
            params: { tableId: String(idemTable.id) },
            body: idemBody
        });
        const secondAdd = await invoke(orderController.addItems, {
            app: quiet,
            user: idemUser,
            params: { tableId: String(idemTable.id) },
            body: { ...idemBody }
        });
        assert(firstAdd.statusCode === 200 && secondAdd.statusCode === 200, 'aynı anahtar 200 dönmeli');
        assert(JSON.stringify(firstAdd.body) === JSON.stringify(secondAdd.body), 'aynı anahtar aynı gövdeyi dönmeli');
        const idemOrder = await Order.findOne({ where: { table_id: idemTable.id, branch_id: branch.id } });
        const idemRow = await OrderItem.findOne({ where: { order_id: idemOrder.id } });
        assert(idemRow && Number(idemRow.quantity) === 1, 'aynı anahtar ikinci kalem yazmamalı');

        const plainAdd = await invoke(orderController.addItems, {
            app: quiet,
            user: idemUser,
            params: { tableId: String(idemTable.id) },
            body: { items: [{ productId: product.id, quantity: 1 }] }
        });
        await idemRow.reload();
        assert(plainAdd.statusCode === 200 && Number(idemRow.quantity) === 2, `anahtarsız ikinci çağrı kalem yazmalı (${plainAdd.statusCode} / ${Number(idemRow.quantity)})`);
    } finally {
        if (prevNode === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevNode;
        if (prevSeed === undefined) delete process.env.SEED_LOCAL_DUMMY;
        else process.env.SEED_LOCAL_DUMMY = prevSeed;
        if (prevCors === undefined) delete process.env.CORS_ORIGINS;
        else process.env.CORS_ORIGINS = prevCors;
    }

    console.log('FAZ7_OK');
}

main()
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await sequelize.close();
        for (const file of [dbFile, `${dbFile}-journal`, `${dbFile}-wal`, `${dbFile}-shm`]) {
            if (fs.existsSync(file)) fs.unlinkSync(file);
        }
    });
