"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.encryptBackup = encryptBackup;
exports.decryptBackup = decryptBackup;
const node_crypto_1 = require("node:crypto");
const magic = Buffer.from('RPOSBK1');
const saltBytes = 16;
const ivBytes = 12;
const tagBytes = 16;
const keyBytes = 32;
const iterations = 310_000;
function encryptBackup(plain, password) {
    if (password.length < 12 || password.length > 128)
        throw new Error('كلمة مرور النسخة يجب أن تكون من 12 إلى 128 حرفاً');
    const salt = (0, node_crypto_1.randomBytes)(saltBytes);
    const iv = (0, node_crypto_1.randomBytes)(ivBytes);
    const key = (0, node_crypto_1.pbkdf2Sync)(password, salt, iterations, keyBytes, 'sha256');
    const cipher = (0, node_crypto_1.createCipheriv)('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([magic, salt, iv, cipher.getAuthTag(), encrypted]);
}
function decryptBackup(file, password) {
    const headerBytes = magic.length + saltBytes + ivBytes + tagBytes;
    if (file.length <= headerBytes || !file.subarray(0, magic.length).equals(magic))
        throw new Error('صيغة النسخة غير معروفة أو الملف تالف');
    if (password.length < 12 || password.length > 128)
        throw new Error('كلمة مرور النسخة يجب أن تكون من 12 إلى 128 حرفاً');
    const saltStart = magic.length;
    const ivStart = saltStart + saltBytes;
    const tagStart = ivStart + ivBytes;
    const key = (0, node_crypto_1.pbkdf2Sync)(password, file.subarray(saltStart, ivStart), iterations, keyBytes, 'sha256');
    try {
        const decipher = (0, node_crypto_1.createDecipheriv)('aes-256-gcm', key, file.subarray(ivStart, tagStart));
        decipher.setAuthTag(file.subarray(tagStart, headerBytes));
        return Buffer.concat([decipher.update(file.subarray(headerBytes)), decipher.final()]);
    }
    catch {
        throw new Error('كلمة مرور النسخة غير صحيحة أو الملف تم تعديله');
    }
}
