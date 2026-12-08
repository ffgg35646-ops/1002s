"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.findManager = findManager;
exports.logStaffAction = logStaffAction;
exports.decryptWithAny = decryptWithAny;
exports.validateBackup = validateBackup;
exports.prepareRestored = prepareRestored;
const better_sqlite3_1 = __importDefault(require("better-sqlite3"));
const node_crypto_1 = require("node:crypto");
const backup_crypto_js_1 = require("./backup-crypto.js");
/** Settings that describe THIS machine; a restored copy must not bring the old machine's values. */
const MACHINE_SETTINGS = ['backupFolder', 'backupIntervalHours', 'backupLastRun', 'backupLastError', 'backupMachineKey', 'lanEnabled', 'lanPort'];
/** The active manager with this name / code / phone and password, as saved in the users screen. */
function findManager(db, login, pin) {
    const wanted = login.trim().toLowerCase();
    if (!wanted || !pin)
        return null;
    const rows = db.prepare("SELECT id, data FROM app_records WHERE entity='Staff'").all();
    for (const row of rows) {
        const staff = JSON.parse(row.data);
        const permissions = (staff.permissions ?? {});
        if (staff.role !== 'manager' || staff.active === false || permissions.settings === false)
            continue;
        if (![staff.name, staff.code, staff.phone].some((v) => v && String(v).trim().toLowerCase() === wanted))
            continue;
        if (String(staff.pin ?? '') === pin)
            return { id: row.id, name: String(staff.name ?? ''), restaurantId: String(staff.restaurant_id ?? '') };
    }
    return null;
}
/** Adds a line to the operations log shown in the settings screen. */
function logStaffAction(db, staff, action, details) {
    const now = new Date().toISOString();
    db.prepare("INSERT INTO app_records(entity,id,data,created_date,updated_date) VALUES ('AuditLog',?,?,?,?)").run((0, node_crypto_1.randomBytes)(12).toString('hex'), JSON.stringify({ staff_id: staff.id, staff_name: staff.name, action, details, entity_type: 'Backup', entity_id: '', restaurant_id: staff.restaurantId }), now, now);
}
/** Opens a copy with the typed password, or with any of this machine's automatic-backup passwords. */
function decryptWithAny(file, typed, machinePasswords) {
    let failure = null;
    for (const password of typed ? [typed, ...machinePasswords] : machinePasswords) {
        try {
            return (0, backup_crypto_js_1.decryptBackup)(file, password);
        }
        catch (error) {
            failure ??= error;
        }
    }
    if (!typed)
        throw new Error('هذه النسخة تحتاج كلمة المرور التي كُتبت وقت إنشائها');
    throw failure;
}
function validateBackup(path) {
    const candidate = new better_sqlite3_1.default(path, { readonly: true, fileMustExist: true });
    try {
        if (candidate.pragma('quick_check', { simple: true }) !== 'ok')
            throw new Error('قاعدة البيانات بها تلف ولا يمكن استعادتها');
        const available = new Set(candidate.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((row) => row.name));
        if (['users', 'settings', 'schema_migrations', 'app_records', 'app_users', 'app_files'].some((table) => !available.has(table)))
            throw new Error('الملف المحدد ليس نسخة احتياطية متوافقة مع النظام');
        if (!candidate.prepare("SELECT 1 FROM app_records WHERE entity='Staff' LIMIT 1").get())
            throw new Error('النسخة لا تحتوي على بيانات مطعم');
    }
    finally {
        candidate.close();
    }
}
/**
 * Adapts a decrypted copy to this machine before it replaces the live database. `dataEpoch` tells the
 * interface that the data was replaced, so it drops its own screen-side cache (see web/offline-shim.js).
 */
function prepareRestored(path, live) {
    const staged = new better_sqlite3_1.default(path, { fileMustExist: true });
    try {
        staged.pragma('journal_mode = DELETE'); // one self-contained file, no -wal next to it
        const now = new Date().toISOString();
        const put = staged.prepare('INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at');
        staged.transaction(() => {
            for (const key of MACHINE_SETTINGS) {
                const row = live.prepare('SELECT value FROM settings WHERE key=?').get(key);
                if (row)
                    put.run(key, row.value, now);
                else
                    staged.prepare('DELETE FROM settings WHERE key=?').run(key);
            }
            put.run('dataEpoch', (0, node_crypto_1.randomBytes)(8).toString('hex'), now);
        })();
    }
    finally {
        staged.close();
    }
}
