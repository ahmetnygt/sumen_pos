const { app, BrowserWindow, dialog, ipcMain } = require('electron'); // dialog eklendi
const { autoUpdater } = require('electron-updater'); // BÜYÜ BURADA: Güncelleyici eklendi
const path = require('path');
const fs = require('fs');
const escpos = require('escpos');
escpos.USB = require('escpos-usb');
escpos.Network = require('escpos-network');

function createWindow() {
    const win = new BrowserWindow({
        width: 1280,
        height: 800,
        fullscreen: true,
        frame: false,
        kiosk: true,
        title: "Sümen POS",
        backgroundColor: '#050505',
        icon: path.join(__dirname, 'build/icon.png'),
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true, // İŞTE BÖYLE OLACAK
            webSecurity: true,
            allowRunningInsecureContent: false,
            preload: path.join(__dirname, 'preload.js')
        }
    });

    // Electron'un uygulamanın paketlenip paketlenmediğini anlama yeteneği
    const isDev = !app.isPackaged;

    win.on('page-title-updated', (event) => {
        event.preventDefault();
    });

    if (isDev) {
        // GELİŞTİRME MODU: Vite'ın canlı sunucusuna bağlan
        win.loadURL('http://localhost:5573');

        // Benden sana kıyak: Geliştirici konsolunu da otomatik açsın
        // win.webContents.openDevTools();
    } else {
        // ÜRETİM MODU (Build): Müşterinin dükkanındaki .exe çalışırken burayı okur
        win.loadFile(path.join(__dirname, 'dist', 'index.html'));
    }
}

app.whenReady().then(() => {
    createWindow();

    // 1. Uygulama açıldığında GitHub'ı kontrol et
    autoUpdater.checkForUpdatesAndNotify();
});

// 2. Yeni Sürüm İndirildiğinde Kasiyere Sor
autoUpdater.on('update-downloaded', (info) => {
    dialog.showMessageBox({
        type: 'info',
        title: 'Güncelleme Hazır',
        message: 'Sümen POS için yeni bir sürüm indirildi. Şimdi yeniden başlatıp kurmak ister misiniz?',
        buttons: ['Evet, Yeniden Başlat', 'Daha Sonra']
    }).then((buttonIndex) => {
        if (buttonIndex.response === 0) { // Kasiyer "Evet" derse
            autoUpdater.quitAndInstall(); // Çık ve Yeni Sürümü Kur!
        }
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
    }
});

ipcMain.on('app-quit', () => {
    app.quit();
});

const DEFAULT_PRINTER = { type: 'usb', host: '', port: 9100, enabled: true };

function printerConfigPath() {
    return path.join(app.getPath('userData'), 'printer-config.json');
}

function parsePrinterConfig(raw) {
    const type = raw?.type === 'network' ? 'network' : 'usb';
    let port = 9100;
    if (raw?.port != null && raw.port !== '') {
        port = Number(raw.port);
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
            return { error: 'Port 1 ile 65535 arasında olmalıdır.' };
        }
    }
    const host = String(raw?.host || '').trim();
    if (type === 'network' && !host) return { error: 'Ağ yazıcısı için adres gerekli.' };
    return {
        config: {
            type,
            host,
            port,
            enabled: raw?.enabled !== false
        }
    };
}

function readPrinterConfig() {
    try {
        const parsed = parsePrinterConfig(JSON.parse(fs.readFileSync(printerConfigPath(), 'utf8')));
        return parsed.config || { ...DEFAULT_PRINTER };
    } catch (error) {
        return { ...DEFAULT_PRINTER };
    }
}

function trToEng(text) {
    if (!text) return '';
    return String(text).replace(/Ğ/g, 'G').replace(/ğ/g, 'g')
        .replace(/Ü/g, 'U').replace(/ü/g, 'u')
        .replace(/Ş/g, 'S').replace(/ş/g, 's')
        .replace(/İ/g, 'I').replace(/ı/g, 'i')
        .replace(/Ö/g, 'O').replace(/ö/g, 'o')
        .replace(/Ç/g, 'C').replace(/ç/g, 'c');
}

function openDevice(device, timeoutMs) {
    return new Promise((resolve) => {
        let settled = false;
        const timer = timeoutMs ? setTimeout(() => {
            if (settled) return;
            settled = true;
            try { device.close(); } catch (error) { /* zaman aşımında soketi bırak */ }
            resolve(new Error('Yazıcı zaman aşımı'));
        }, timeoutMs) : null;
        try {
            device.open((error) => {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                resolve(error || null);
            });
        } catch (error) {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            resolve(error);
        }
    });
}

function finishJob(printer, resolve) {
    printer.text('');
    printer.text('');
    printer.cut();
    printer.beep(1, 2);
    printer.close();
    resolve({ success: true, message: 'Fiş yazdırıldı' });
}

function writeReceipt(printer, orderData, image, resolve) {
    const company = trToEng(orderData.companyName || '');
    const branch = trToEng(orderData.branchName || '');
    if (image) printer.align('ct').raster(image).text('');
    if (!image || company || branch) {
        printer.align('ct').style('b').size(1, 1);
        if (company) printer.text(company);
        if (branch && branch !== company) printer.text(branch);
        printer.style('normal');
    }

    printer.font('b').size(1, 1).style('normal').align('ct').text('--------------------------------').align('lt');

    (orderData.items || []).forEach(item => {
        printer.text(trToEng(`${item.quantity}x ${item.name}`));
        if (item.options) printer.text(trToEng(`    + ${item.options}`));
        const lineTotal = item.lineTotal != null ? item.lineTotal : item.price;
        printer.align('rt').text(`${lineTotal} TL`).align('lt');
    });

    printer.align('ct').text('--------------------------------').align('rt').text(trToEng(`ARA TOPLAM: ${orderData.subTotal} TL`));
    const indirim = parseFloat(orderData.discount);
    if (indirim > 0) printer.text(trToEng(`INDIRIM: - ${indirim.toFixed(2)} TL`));
    printer.text('').style('b').size(2, 2).text(trToEng(`TOPLAM: ${orderData.total} TL`)).text('').size(1, 1).style('normal').align('ct');
    if (orderData.paymentMethod) printer.text(trToEng(String(orderData.paymentMethod)));
    printer.text(trToEng('Bizi tercih ettiğiniz için')).text(trToEng('teşekkürler!'));

    const footer = trToEng(orderData.receiptFooter || '');
    if (footer) {
        printer.text('');
        footer.split('\n').forEach(line => printer.text(line));
    }

    const qr = String(orderData.reviewQrUrl || '').trim();
    if (!qr) {
        finishJob(printer, resolve);
        return;
    }
    printer.text('').text(trToEng('Bize puan verin:')).qrimage(qr, function () {
        finishJob(this, resolve);
    });
}

async function printEscpos(orderData) {
    const config = readPrinterConfig();
    if (!config.enabled) return { success: false, message: 'Yazıcı kapalı.' };
    if (config.type === 'network' && !config.host) return { success: false, message: 'Ağ yazıcısı adresi yok.' };

    let device;
    try {
        device = config.type === 'network'
            ? new escpos.Network(config.host, config.port || 9100)
            : new escpos.USB();
    } catch (error) {
        return { success: false, message: error.message };
    }

    const printer = new escpos.Printer(device, { encoding: 'windows-1254' });
    const openError = await openDevice(device, config.type === 'network' ? 8000 : 0);
    if (openError) {
        try { device.close(); } catch (error) { /* açık kalmış soketi bırak */ }
        return { success: false, message: openError.message || 'Yazıcıya bağlanılamadı' };
    }

    const logoPath = path.join(__dirname, 'logo.png');
    const image = await new Promise((resolve) => {
        if (!fs.existsSync(logoPath)) return resolve(null);
        escpos.Image.load(logoPath, (loaded) => resolve(loaded || null));
    });

    return new Promise((resolve) => {
        try {
            writeReceipt(printer, orderData || {}, image, resolve);
        } catch (error) {
            resolve({ success: false, message: error.message });
        }
    });
}

ipcMain.handle('get-printer-config', () => readPrinterConfig());

ipcMain.handle('save-printer-config', (event, raw) => {
    const parsed = parsePrinterConfig(raw || {});
    if (parsed.error) return { success: false, message: parsed.error };
    fs.mkdirSync(path.dirname(printerConfigPath()), { recursive: true });
    fs.writeFileSync(printerConfigPath(), JSON.stringify(parsed.config, null, 2));
    return { success: true, config: parsed.config };
});

ipcMain.handle('test-print', () => printEscpos({
    companyName: 'SUMEN POS',
    branchName: 'TEST FISI',
    items: [{ name: 'Test', quantity: 1, lineTotal: '1.00' }],
    subTotal: '1.00',
    discount: '0.00',
    total: '1.00',
    paymentMethod: 'Test',
    receiptFooter: 'Yazici baglantisi tamam'
}));

ipcMain.handle('print-receipt', (event, orderData) => printEscpos(orderData));