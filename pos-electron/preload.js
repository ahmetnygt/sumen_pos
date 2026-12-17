const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    printReceipt: (orderData, printer) => ipcRenderer.invoke('print-receipt', orderData, printer),
    printStationSlip: (job) => ipcRenderer.invoke('print-station-slip', job),
    getPrinterConfig: () => ipcRenderer.invoke('get-printer-config'),
    savePrinterConfig: (config) => ipcRenderer.invoke('save-printer-config', config),
    listUsbPrinters: () => ipcRenderer.invoke('list-usb-printers'),
    testPrint: (printer) => ipcRenderer.invoke('test-print', printer),
    quitApp: () => ipcRenderer.send('app-quit')
});