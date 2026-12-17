const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    printReceipt: (orderData) => ipcRenderer.invoke('print-receipt', orderData),
    getPrinterConfig: () => ipcRenderer.invoke('get-printer-config'),
    savePrinterConfig: (config) => ipcRenderer.invoke('save-printer-config', config),
    testPrint: () => ipcRenderer.invoke('test-print'),
    quitApp: () => ipcRenderer.send('app-quit')
});