"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createReceiptHtml = void 0;
exports.printReceipt = printReceipt;
const electron_1 = require("electron");
var receipt_template_js_1 = require("./receipt-template.js");
Object.defineProperty(exports, "createReceiptHtml", { enumerable: true, get: function () { return receipt_template_js_1.createReceiptHtml; } });
async function printReceipt(html, deviceName, width) {
    const window = new electron_1.BrowserWindow({ show: false, width: width * 4, height: 1000, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    try {
        await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
        await new Promise((resolve, reject) => {
            window.webContents.print({ silent: Boolean(deviceName), printBackground: true, ...(deviceName ? { deviceName } : {}), margins: { marginType: 'none' } }, (success, reason) => {
                if (success)
                    resolve();
                else
                    reject(new Error(reason || 'تعذرت الطباعة. تحقق من اتصال الطابعة وتعريفها في Windows.'));
            });
        });
    }
    finally {
        if (!window.isDestroyed())
            window.close();
    }
}
