import api from '../services/api';

function readUser() {
    try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch (error) { return null; }
}

export async function loadReceiptHeader() {
    const user = readUser() || {};
    const fallback = {
        companyName: user.company_name || '',
        branchName: user.branch_name || '',
        reviewQrUrl: user.review_qr_url || '',
        receiptFooter: user.receipt_footer || ''
    };
    try {
        const res = await api.get('/branches/receipt');
        const data = res.data || {};
        const header = {
            companyName: data.company_name || fallback.companyName,
            branchName: data.branch_name || fallback.branchName,
            reviewQrUrl: data.review_qr_url || '',
            receiptFooter: data.receipt_footer || ''
        };
        localStorage.setItem('user', JSON.stringify({
            ...user,
            company_name: header.companyName || user.company_name || null,
            branch_name: header.branchName || user.branch_name || null,
            review_qr_url: header.reviewQrUrl || null,
            receipt_footer: header.receiptFooter || null
        }));
        return header;
    } catch (error) {
        return fallback;
    }
}

export function buildReceiptPayload(header, ticket) {
    return {
        companyName: header.companyName || '',
        branchName: header.branchName || '',
        reviewQrUrl: header.reviewQrUrl || '',
        receiptFooter: header.receiptFooter || '',
        items: ticket.items || [],
        subTotal: ticket.subTotal,
        discount: ticket.discount,
        total: ticket.total,
        paymentMethod: ticket.paymentMethod || '',
        printedAt: new Date().toISOString()
    };
}

async function cashPrinter() {
    const res = await api.get('/printers');
    const printers = Array.isArray(res.data?.printers) ? res.data.printers : [];
    return printers.find(printer => printer.is_cash === true || printer.is_cash === 1) || null;
}

export async function sendReceipt(ticket) {
    if (!window.electronAPI?.printReceipt) {
        window.alert('Yazdırma işlemi sadece kasanın ana bilgisayarında çalışır!');
        return { success: false, message: 'Yazıcı yalnız kasada çalışır.' };
    }
    let printer = null;
    try {
        printer = await cashPrinter();
    } catch (error) {
        const message = error.response?.data?.message || 'Yazıcı listesi alınamadı.';
        window.alert('Yazıcı Hatası: ' + message);
        return { success: false, message };
    }
    if (!printer) {
        window.alert('Kasaya bağlı yazıcı yok.');
        return { success: false, message: 'Kasaya bağlı yazıcı yok.' };
    }
    const header = await loadReceiptHeader();
    const response = await window.electronAPI.printReceipt(buildReceiptPayload(header, ticket), printer);
    if (!response?.success) window.alert('Yazıcı Hatası: ' + (response?.message || 'Fiş basılamadı'));
    return response;
}
