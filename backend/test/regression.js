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
    sequelize, Company, Branch, User, Table, Product, Ingredient, Recipe, BranchStock, Order, OrderItem, FloorDecoration, FloorSalon, Category,
    StockMovement, SystemLog, Station, BranchStation, ProductStation, UserStation, OrderTicket, PrintJob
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
const menuController = require('../src/controllers/menuController');
const { clearUnpaidFastTickets, deleteStation } = require('../src/services/stationService');
const printerController = require('../src/controllers/printerController');
const printController = require('../src/controllers/printController');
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

    const kitchenStation = await Station.create({ company_id: company.id, name: 'Mutfak' });
    const barStation = await Station.create({ company_id: company.id, name: 'Bar' });
    await BranchStation.bulkCreate([
        { branch_id: branch.id, station_id: kitchenStation.id, is_enabled: true },
        { branch_id: branch.id, station_id: barStation.id, is_enabled: true },
        { branch_id: keep.id, station_id: barStation.id, is_enabled: false }
    ]);
    const dual = await Product.create({ name: 'Irish', price: 80, company_id: company.id, is_active: true });
    const cashOnly = await Product.create({ name: 'Maden Suyu', price: 10, company_id: company.id, is_active: true });
    const barOnly = await Product.create({ name: 'Bira', price: 40, company_id: company.id, is_active: true });
    await ProductStation.bulkCreate([
        { product_id: dual.id, station_id: kitchenStation.id },
        { product_id: dual.id, station_id: barStation.id },
        { product_id: barOnly.id, station_id: barStation.id }
    ]);
    const stationWaiter = await User.create({
        name: 'Garson', surname: 'Fis', user_pin: '3101', pass_pin: '3101', role: 'Garson',
        company_id: company.id, branch_id: branch.id
    });
    const stationTable = await Table.create({ name: 'Masa Istasyon', branch_id: branch.id, status: 'Boş' });
    await orderService.addItemsToOrder(
        stationTable.id, stationWaiter.id,
        [{ productId: dual.id, quantity: 1 }, { productId: cashOnly.id, quantity: 1 }],
        branch.id, company.id, false
    );
    const dualItem = await OrderItem.findOne({ where: { product_id: dual.id } });
    const cashItem = await OrderItem.findOne({ where: { product_id: cashOnly.id } });
    const dualTickets = await OrderTicket.findAll({ where: { order_item_id: dualItem.id } });
    assert(dualTickets.length === 2, 'iki istasyonlu ürün iki fiş açmalı');
    assert(await OrderTicket.count({ where: { order_item_id: cashItem.id } }) === 0, 'istasyonsuz ürün fiş açmamalı');

    const closedTable = await Table.create({ name: 'Kapali Bar', branch_id: keep.id, status: 'Boş' });
    await orderService.addItemsToOrder(
        closedTable.id, cashier.id,
        [{ productId: barOnly.id, quantity: 1 }],
        keep.id, company.id, false
    );
    const closedItem = await OrderItem.findOne({ where: { product_id: barOnly.id, branch_id: keep.id } });
    assert(await OrderTicket.count({ where: { order_item_id: closedItem.id } }) === 0, 'şubede kapalı istasyon atlanmalı');

    const quietKitchen = { get() { return null; } };
    const bareCook = await User.create({
        name: 'Asci', surname: 'Bos', user_pin: '3102', pass_pin: '3102', role: 'Mutfak',
        company_id: company.id, branch_id: branch.id
    });
    const bareView = await invoke(orderController.getKitchenOrders, {
        user: { id: bareCook.id, role: 'Mutfak', branch_id: branch.id, company_id: company.id }
    });
    assert(
        bareView.statusCode === 200 && bareView.body.unassigned === true && bareView.body.items.length === 0,
        'atanmamış mutfak personeli boş liste almalı'
    );

    const barCook = await User.create({
        name: 'Bar', surname: 'Ci', user_pin: '3103', pass_pin: '3103', role: 'Mutfak',
        company_id: company.id, branch_id: branch.id
    });
    await UserStation.create({ user_id: barCook.id, station_id: barStation.id });
    const barActor = { id: barCook.id, role: 'Mutfak', branch_id: branch.id, company_id: company.id, app: quietKitchen };
    const barView = await invoke(orderController.getKitchenOrders, { user: barActor });
    assert(
        barView.statusCode === 200 && barView.body.items.length === 1 && barView.body.items[0].station_id === barStation.id,
        'bar personeli mutfak fişini görmemeli'
    );

    const kitchenCook = await User.create({
        name: 'Asci', surname: 'Var', user_pin: '3104', pass_pin: '3104', role: 'Mutfak',
        company_id: company.id, branch_id: branch.id
    });
    await UserStation.create({ user_id: kitchenCook.id, station_id: kitchenStation.id });
    const kitchenActor = { id: kitchenCook.id, role: 'Mutfak', branch_id: branch.id, company_id: company.id };
    const kitchenTicket = dualTickets.find(ticket => ticket.station_id === kitchenStation.id);
    const barTicket = dualTickets.find(ticket => ticket.station_id === barStation.id);
    const oneReady = await invoke(orderController.markItemReady, {
        app: quietKitchen,
        user: kitchenActor,
        params: { itemId: String(kitchenTicket.id) }
    });
    await dualItem.reload();
    assert(oneReady.statusCode === 200 && dualItem.status === 'Siparişte', 'tek fiş satırı hazır yapmamalı');

    await orderService.addItemsToOrder(
        stationTable.id, stationWaiter.id,
        [{ productId: dual.id, quantity: 1 }],
        branch.id, company.id, false
    );
    await kitchenTicket.reload();
    assert(kitchenTicket.status === 'Siparişte', 'adet artışı hazır fişi geri almalı');

    const readyAgain = await invoke(orderController.markItemReady, {
        app: quietKitchen,
        user: kitchenActor,
        params: { itemId: String(kitchenTicket.id) }
    });
    const bothReady = await invoke(orderController.markItemReady, {
        app: quietKitchen,
        user: barActor,
        params: { itemId: String(barTicket.id) }
    });
    await dualItem.reload();
    assert(readyAgain.statusCode === 200 && bothReady.statusCode === 200 && dualItem.status === 'Hazır', 'iki fiş satırı hazır yapmalı');

    const recalled = await invoke(orderController.recallItem, {
        app: quietKitchen,
        user: barActor,
        params: { itemId: String(barTicket.id) }
    });
    await dualItem.reload();
    assert(recalled.statusCode === 200 && dualItem.status === 'Siparişte', 'tek fişi geri almak satırı siparişte yapmalı');

    const removed = await orderService.cancelOrderItem(dualItem.id, branch.id);
    assert(await OrderTicket.count({ where: { order_item_id: dualItem.id } }) === 0, 'iptal fişleri silmeli');
    assert((removed.cancelled.stationIds || []).length === 2, 'iptal her istasyonu taşımalı');

    console.log('FAZ_STATION_OK');

    await orderService.addFastItems(
        cashier.id,
        [{ productId: dual.id, quantity: 2 }, { productId: cashOnly.id, quantity: 1 }],
        branch.id, company.id, false
    );
    const fastOrder = await Order.findOne({ where: { user_id: cashier.id, branch_id: branch.id, is_fast_sale: true, status: 'Açık' } });
    const fastDual = await OrderItem.findOne({ where: { order_id: fastOrder.id, product_id: dual.id } });
    const fastCash = await OrderItem.findOne({ where: { order_id: fastOrder.id, product_id: cashOnly.id } });
    assert(await OrderTicket.count({ where: { order_item_id: fastDual.id } }) === 0, 'hızlı satış eklemek fiş açmamalı');
    await OrderTicket.create({
        order_item_id: fastDual.id, station_id: kitchenStation.id, branch_id: branch.id, status: 'Siparişte'
    });
    await clearUnpaidFastTickets();
    assert(await OrderTicket.count({ where: { order_item_id: fastDual.id } }) === 0, 'ödenmemiş hızlı satış fişi silinmeli');

    const partPay = await orderService.payFastSale(80, 'Nakit', branch.id, cashier.id, [{ id: fastDual.id, qty: 1 }]);
    const paidSlice = await OrderItem.findOne({ where: { order_id: fastOrder.id, product_id: dual.id, status: 'Ödendi' } });
    const remain = await OrderItem.findOne({ where: { order_id: fastOrder.id, product_id: dual.id, status: 'Siparişte' } });
    assert(partPay.stationIds.length === 2, 'tahsilat açık istasyonları dönmeli');
    assert(
        paidSlice.quantity === 1 && await OrderTicket.count({ where: { order_item_id: paidSlice.id } }) === 2,
        'ödenen adet açık istasyonlara fiş açmalı'
    );
    assert(
        remain.quantity === 1 && await OrderTicket.count({ where: { order_item_id: remain.id } }) === 0,
        'ödenmemiş kalan fiş açmamalı'
    );

    const lump = await orderService.payFastSale(5, 'Nakit', branch.id, cashier.id, []);
    assert(lump.stationIds.length === 0, 'tutar olarak kısmi tahsilat fiş açmamalı');
    assert(await OrderTicket.count({ where: { order_item_id: fastCash.id } }) === 0, 'istasyonsuz ürün fiş açmamalı');

    const fastView = await invoke(orderController.getKitchenOrders, { user: kitchenActor });
    const shown = fastView.body.items.filter(row => row.order_item_id === paidSlice.id);
    assert(
        shown.length === 1 && shown[0].Order.is_fast_sale,
        'ödenmiş fiş hazır denene kadar listede kalmalı'
    );
    const paidKitchen = await OrderTicket.findOne({ where: { order_item_id: paidSlice.id, station_id: kitchenStation.id } });
    const paidBar = await OrderTicket.findOne({ where: { order_item_id: paidSlice.id, station_id: barStation.id } });
    await invoke(orderController.markItemReady, {
        app: quietKitchen,
        user: kitchenActor,
        params: { itemId: String(paidKitchen.id) }
    });
    await paidSlice.reload();
    assert(paidSlice.status === 'Ödendi', 'tek fiş ödenmiş satırı bitirmemeli');
    await invoke(orderController.markItemReady, {
        app: quietKitchen,
        user: barActor,
        params: { itemId: String(paidBar.id) }
    });
    await paidSlice.reload();
    await paidBar.reload();
    assert(paidSlice.status === 'Ödendi' && paidBar.status === 'Hazır', 'bütün fişler bitince satır ödendi kalmalı');
    const blockedRecall = await invoke(orderController.recallItem, {
        app: quietKitchen,
        user: barActor,
        params: { itemId: String(paidBar.id) }
    });
    await paidSlice.reload();
    await paidBar.reload();
    assert(
        blockedRecall.statusCode === 400 && paidSlice.status === 'Ödendi' && paidBar.status === 'Hazır',
        'ödenmiş satır geri alınamaz'
    );
    await clearUnpaidFastTickets();
    assert(await OrderTicket.count({ where: { order_item_id: paidSlice.id } }) === 2, 'ödenmiş fiş silinmemeli');

    const closedFast = await orderService.payFastSale(lump.remaining, 'Nakit', branch.id, cashier.id, []);
    await remain.reload();
    assert(closedFast.isFullyPaid && remain.status === 'Ödendi', 'hesap kapanınca kalan satır ödenmeli');
    assert(await OrderTicket.count({ where: { order_item_id: remain.id } }) === 2, 'kapanışta açık istasyonlara fiş açılmalı');
    assert(await OrderTicket.count({ where: { order_item_id: fastCash.id } }) === 0, 'istasyonsuz ürün fiş açmamalı');

    await orderService.addFastItems(cashier.id, [{ productId: barOnly.id, quantity: 1 }], keep.id, company.id, false);
    const skippedPay = await orderService.payFastSale(40, 'Nakit', keep.id, cashier.id, []);
    const keepOrder = await Order.findOne({ where: { branch_id: keep.id, user_id: cashier.id, is_fast_sale: true } });
    const keepLine = await OrderItem.findOne({ where: { order_id: keepOrder.id, product_id: barOnly.id } });
    assert(
        skippedPay.stationIds.length === 0 && await OrderTicket.count({ where: { order_item_id: keepLine.id } }) === 0,
        'şubede kapalı istasyon atlanmalı'
    );

    const drinks = await Category.create({ name: 'Icecek', company_id: company.id });
    const food = await Category.create({ name: 'Yemek', company_id: company.id });
    await dual.update({ category_id: drinks.id });
    await barOnly.update({ category_id: drinks.id });
    await cashOnly.update({ category_id: food.id });
    const ticketsBefore = (await OrderTicket.findAll({
        where: { order_item_id: remain.id },
        order: [['station_id', 'ASC']]
    })).map(ticket => ticket.station_id);
    const applied = await invoke(menuController.applyCategoryStations, {
        user: { id: admin.id, role: 'Admin', company_id: company.id },
        params: { id: String(drinks.id) },
        body: { station_ids: [kitchenStation.id] }
    });
    const dualLinks = await ProductStation.findAll({ where: { product_id: dual.id } });
    const barLinks = await ProductStation.findAll({ where: { product_id: barOnly.id } });
    const ticketsAfter = (await OrderTicket.findAll({
        where: { order_item_id: remain.id },
        order: [['station_id', 'ASC']]
    })).map(ticket => ticket.station_id);
    assert(applied.statusCode === 200 && applied.body.updated === 2, 'kategori ürünlere yazılmalı');
    assert(dualLinks.length === 1 && Number(dualLinks[0].station_id) === kitchenStation.id, 'seçim eski istasyonun yerine geçmeli');
    assert(barLinks.length === 1 && Number(barLinks[0].station_id) === kitchenStation.id, 'kategorideki diğer ürün de yazılmalı');
    assert(await ProductStation.count({ where: { product_id: cashOnly.id } }) === 0, 'başka kategori değişmemeli');
    assert(ticketsBefore.join() === ticketsAfter.join() && ticketsAfter.length === 2, 'açık fiş yeniden yazılmamalı');

    const wiped = await invoke(menuController.applyCategoryStations, {
        user: { id: admin.id, role: 'Admin', company_id: company.id },
        params: { id: String(drinks.id) },
        body: { station_ids: [] }
    });
    const fresh = await Product.create({
        name: 'Yeni Bira', price: 30, company_id: company.id, category_id: drinks.id, is_active: true
    });
    assert(wiped.statusCode === 200 && await ProductStation.count({ where: { product_id: dual.id } }) === 0, 'boş seçim ürünü yalnız kasaya almalı');
    assert(await ProductStation.count({ where: { product_id: fresh.id } }) === 0, 'yeni ürün kategori seçimini almamalı');
    assert(
        (await OrderTicket.findAll({ where: { order_item_id: remain.id } })).length === 2,
        'açık fiş kategori yazımından sonra durmalı'
    );

    console.log('FAZ_FAST_OK');

    const printerActor = { id: cashier.id, role: 'Kasa', company_id: company.id, branch_id: branch.id };
    const keepPrinterActor = { id: cashier.id, role: 'Kasa', company_id: company.id, branch_id: keep.id };
    const barPrinter = await invoke(printerController.create, {
        user: printerActor,
        body: {
            name: 'Bar Yazici',
            connection: 'network',
            host: '10.0.0.8',
            port: '',
            is_cash: true,
            station_ids: [kitchenStation.id]
        }
    });
    assert(
        barPrinter.statusCode === 201
        && barPrinter.body.is_cash === true
        && barPrinter.body.port === 9100
        && barPrinter.body.station_ids.length === 1,
        'adresten ağ yazıcısı ve istasyon bağı kaydolmalı'
    );
    const usbRejected = await invoke(printerController.create, {
        user: printerActor,
        body: { name: 'Usb Bos', connection: 'usb' }
    });
    assert(usbRejected.statusCode === 400, 'USB numarasız yazıcı reddedilmeli');
    const cashPrinter = await invoke(printerController.create, {
        user: printerActor,
        body: {
            name: 'Kasa Yazici',
            connection: 'network',
            host: '10.0.0.9',
            port: 9100,
            is_cash: true,
            station_ids: []
        }
    });
    const homeList = await invoke(printerController.list, { user: printerActor });
    const firstCash = homeList.body.printers.find(printer => printer.id === barPrinter.body.id);
    assert(
        cashPrinter.statusCode === 201
        && cashPrinter.body.is_cash === true
        && firstCash.is_cash === false,
        'ikinci kasa bağı ilkinin kasa bağını kaldırmalı'
    );
    await invoke(printerController.create, {
        user: keepPrinterActor,
        body: { name: 'Depo', connection: 'network', host: '10.0.0.7' }
    });
    const afterOther = await invoke(printerController.list, { user: printerActor });
    const keepView = await invoke(printerController.list, { user: keepPrinterActor });
    assert(
        !afterOther.body.printers.some(printer => printer.name === 'Depo')
        && !keepView.body.printers.some(printer => printer.id === cashPrinter.body.id),
        'başka şubenin yazıcısı görünmemeli'
    );
    const otherCompany = await Company.create({ name: 'Baska', code: '1098' });
    const foreignStation = await Station.create({ company_id: otherCompany.id, name: 'Mutfak' });
    const foreignBind = await invoke(printerController.bind, {
        user: printerActor,
        params: { id: String(cashPrinter.body.id) },
        body: { is_cash: true, station_ids: [foreignStation.id] }
    });
    assert(foreignBind.statusCode === 400, 'başka firmanın istasyonu bağlanmamalı');
    const tempStation = await Station.create({ company_id: company.id, name: 'Gecici Yazici' });
    const linked = await invoke(printerController.bind, {
        user: printerActor,
        params: { id: String(cashPrinter.body.id) },
        body: { is_cash: true, station_ids: [tempStation.id] }
    });
    assert(linked.statusCode === 200 && linked.body.station_ids.length === 1, 'istasyon bağı yazılmalı');
    await deleteStation(company.id, tempStation.id);
    const afterDelete = await invoke(printerController.list, { user: printerActor });
    const stillCash = afterDelete.body.printers.find(printer => printer.id === cashPrinter.body.id);
    assert(
        stillCash.is_cash === true && stillCash.station_ids.length === 0,
        'istasyon silinince bağ kalkmalı'
    );

    console.log('FAZ_PRINTER_OK');

    assert(await PrintJob.count() === 0, 'eski fişler kuyruğa yazılmamalı');
    const slipProduct = await Product.create({ name: 'Baski', price: 10, company_id: company.id, is_active: true });
    await ProductStation.create({ product_id: slipProduct.id, station_id: kitchenStation.id });
    await ProductStation.create({ product_id: slipProduct.id, station_id: barStation.id });
    const slipTable = await Table.create({ name: 'Baski Masa', branch_id: branch.id, status: 'Boş' });
    await orderService.addItemsToOrder(
        slipTable.id, cashier.id,
        [{ productId: slipProduct.id, quantity: 2, note: 'az buz' }],
        branch.id, company.id, false
    );
    const slipOrder = await Order.findOne({ where: { table_id: slipTable.id, branch_id: branch.id, status: 'Açık' } });
    const slipItem = await OrderItem.findOne({ where: { order_id: slipOrder.id, product_id: slipProduct.id } });
    const slipTickets = await OrderTicket.findAll({ where: { order_item_id: slipItem.id } });
    const kitchenSlip = slipTickets.find(ticket => ticket.station_id === kitchenStation.id);
    const barSlip = slipTickets.find(ticket => ticket.station_id === barStation.id);
    const firstJobs = await PrintJob.findAll({ where: { order_ticket_id: kitchenSlip.id }, order: [['id', 'ASC']] });
    assert(
        firstJobs.length === 1
        && firstJobs[0].quantity === 2
        && firstJobs[0].place === 'Baski Masa'
        && firstJobs[0].station_name === 'Mutfak'
        && firstJobs[0].product_name === 'Baski'
        && firstJobs[0].note === 'az buz'
        && !firstJobs[0].is_copy,
        'ilk masa kaydı kuyruğa girmeli'
    );
    assert(await PrintJob.count({ where: { order_ticket_id: barSlip.id } }) === 0, 'yazıcısız istasyon kuyruk açmamalı');

    await orderService.addItemsToOrder(
        slipTable.id, cashier.id,
        [{ productId: slipProduct.id, quantity: 1, note: 'az buz' }],
        branch.id, company.id, false
    );
    const addedJobs = await PrintJob.findAll({ where: { order_ticket_id: kitchenSlip.id }, order: [['id', 'ASC']] });
    assert(
        addedJobs.length === 2 && addedJobs[0].quantity === 2 && addedJobs[1].quantity === 1,
        'eklenen adet ayrı ve küçük adetle girmeli'
    );

    const beforeFast = await PrintJob.count();
    await orderService.addFastItems(
        cashier.id,
        [{ productId: slipProduct.id, quantity: 2 }],
        branch.id, company.id, false
    );
    assert(await PrintJob.count() === beforeFast, 'hızlı satış ödemeden önce kuyruğa girmemeli');
    const printFastOrder = await Order.findOne({
        where: { branch_id: branch.id, user_id: cashier.id, is_fast_sale: true, status: 'Açık' }
    });
    const fastLine = await OrderItem.findOne({
        where: { order_id: printFastOrder.id, product_id: slipProduct.id, status: 'Siparişte' }
    });
    await orderService.payFastSale(10, 'Nakit', branch.id, cashier.id, [{ id: fastLine.id, qty: 1 }]);
    const paidLine = await OrderItem.findOne({
        where: { order_id: printFastOrder.id, product_id: slipProduct.id, status: 'Ödendi' }
    });
    const fastKitchen = await OrderTicket.findOne({
        where: { order_item_id: paidLine.id, station_id: kitchenStation.id }
    });
    const fastBar = await OrderTicket.findOne({
        where: { order_item_id: paidLine.id, station_id: barStation.id }
    });
    const fastJobs = await PrintJob.findAll({ where: { order_ticket_id: fastKitchen.id } });
    assert(
        fastJobs.length === 1 && fastJobs[0].quantity === 1 && fastJobs[0].place === 'Hızlı satış',
        'ödemede ödenen adet girmeli'
    );
    assert(await PrintJob.count({ where: { order_ticket_id: fastBar.id } }) === 0, 'ödemede yazıcısız istasyon kuyruk açmamalı');

    await orderService.cancelOrderItem(slipItem.id, branch.id);
    assert(
        await PrintJob.count({ where: { order_ticket_id: slipTickets.map(ticket => ticket.id) } }) === 0,
        'iptal bekleyen işi silmeli'
    );

    const quietPrint = { get() { return null; } };
    const firstClaim = await invoke(printController.claim, { user: printerActor });
    const secondClaim = await invoke(printController.claim, { user: printerActor });
    assert(firstClaim.statusCode === 200 && firstClaim.body.jobs.length === 1, 'bekleyen fiş üstlenilmeli');
    assert(secondClaim.statusCode === 200 && secondClaim.body.jobs.length === 0, 'iki üstlenme aynı işi iki kez vermemeli');
    await invoke(printController.fail, {
        user: printerActor,
        body: { ids: [firstClaim.body.jobs[0].id], error: 'kapali' }
    });
    const earlyClaim = await invoke(printController.claim, { user: printerActor });
    const held = await PrintJob.findByPk(firstClaim.body.jobs[0].id);
    assert(earlyClaim.body.jobs.length === 0 && held.status === 'Bekliyor' && !held.claimed_at, 'bekleme süresi dolmadan fiş yeniden alınmamalı');

    const missingPrinter = await invoke(orderController.reprintTicket, {
        user: { id: barCook.id, role: 'Mutfak', branch_id: branch.id, company_id: company.id },
        params: { itemId: String(fastBar.id) },
        app: quietPrint
    });
    assert(
        missingPrinter.statusCode === 400 && missingPrinter.body.message === 'İstasyona bağlı yazıcı yok.',
        'yazıcısız kopya reddedilmeli'
    );
    const copy = await invoke(orderController.reprintTicket, {
        user: kitchenActor,
        params: { itemId: String(fastKitchen.id) },
        app: quietPrint
    });
    const taken = await invoke(printController.claim, { user: printerActor });
    assert(copy.statusCode === 200 && copy.body.message === 'Kopya kuyruğa alındı.', 'kopya kuyruğa alınmalı');
    assert(
        taken.body.jobs.length === 1 && taken.body.jobs[0].is_copy === true && taken.body.jobs[0].quantity === paidLine.quantity,
        'kopya güncel adetle yeni iş açmalı'
    );
    await invoke(printController.done, { user: printerActor, body: { ids: [taken.body.jobs[0].id] } });
    const printedCopy = await PrintJob.findByPk(taken.body.jobs[0].id);
    const afterDone = await invoke(printController.claim, { user: printerActor });
    assert(printedCopy.status === 'Basıldı' && afterDone.body.jobs.length === 0, 'basılan fiş yeniden alınmamalı');

    console.log('FAZ_PRINT_OK');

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
