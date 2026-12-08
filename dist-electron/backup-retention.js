"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.automaticBackupsToPrune = automaticBackupsToPrune;
function automaticBackupsToPrune(files, keep = 30) {
    if (!Number.isInteger(keep) || keep < 0)
        throw new Error('عدد النسخ المحتفظ بها غير صالح');
    return files
        .filter((file) => /^restaurant-pos-auto-\d{4}-\d{2}-\d{2}T.*\.posbak$/.test(file.name))
        .sort((a, b) => b.time - a.time)
        .slice(keep)
        .map((file) => file.name);
}
