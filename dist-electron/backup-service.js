"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.defaultBackupFolder = void 0;
exports.createBackup = createBackup;
exports.restoreBackup = restoreBackup;
exports.restartBackupSchedule = restartBackupSchedule;
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const electron_1 = require("electron");
const database_js_1 = require("./database.js");
const backup_crypto_js_1 = require("./backup-crypto.js");
const backup_restore_js_1 = require("./backup-restore.js");
const backup_retention_js_1 = require("./backup-retention.js");
const defaultBackupFolder = () => (0, node_path_1.join)(electron_1.app.getPath('userData'), 'backups');
exports.defaultBackupFolder = defaultBackupFolder;
const timestamp = () => new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
async function writeEncryptedSnapshot(target, password) {
    const rawPath = `${(0, database_js_1.getDatabaseFilePath)()}.${process.pid}.${Date.now()}.snapshot`; // unencrypted: never on the USB / target folder
    const encryptedPath = `${target}.${process.pid}.part`;
    try {
        await (0, database_js_1.getSqlite)().backup(rawPath);
        (0, node_fs_1.writeFileSync)(encryptedPath, (0, backup_crypto_js_1.encryptBackup)((0, node_fs_1.readFileSync)(rawPath), password), { flag: 'wx' });
        (0, node_fs_1.renameSync)(encryptedPath, target);
    }
    finally {
        (0, node_fs_1.rmSync)(rawPath, { force: true });
        (0, node_fs_1.rmSync)(encryptedPath, { force: true });
    }
}
async function createBackup(folder = (0, exports.defaultBackupFolder)(), automatic = false, password, file) {
    if (!password)
        throw new Error('كلمة مرور التشفير مطلوبة لإنشاء النسخة');
    if (!file)
        (0, node_fs_1.mkdirSync)(folder, { recursive: true });
    const createdAt = new Date().toISOString();
    const target = file ?? (0, node_path_1.join)(folder, `restaurant-pos-${automatic ? 'auto-' : ''}${timestamp()}.posbak`);
    await writeEncryptedSnapshot(target, password);
    if (automatic) {
        const backupFiles = (0, node_fs_1.readdirSync)(folder).map((name) => ({ name, time: (0, node_fs_1.statSync)((0, node_path_1.join)(folder, name)).mtimeMs }));
        for (const stale of (0, backup_retention_js_1.automaticBackupsToPrune)(backupFiles))
            (0, node_fs_1.rmSync)((0, node_path_1.join)(folder, stale), { force: true });
    }
    if (automatic)
        (0, database_js_1.getSqlite)().prepare('INSERT INTO settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').run('backupLastRun', createdAt, createdAt);
    if (automatic)
        (0, database_js_1.getSqlite)().prepare("UPDATE settings SET value='' WHERE key='backupLastError'").run();
    return { path: target, createdAt };
}
/**
 * Replaces the whole database with a backup, then restarts the app. A safety copy of the current data is
 * taken first; if the swap fails the current data is put back.
 */
async function restoreBackup(source, password, keys, onRestored) {
    if (!keys.length)
        throw new Error('التشفير المحمي من Windows غير متاح لإنشاء نسخة أمان قبل الاستعادة');
    const databasePath = (0, database_js_1.getDatabaseFilePath)();
    const staged = (0, node_path_1.join)((0, node_path_1.dirname)(databasePath), `restore-staged-${timestamp()}.sqlite`);
    const safetyCopy = (0, node_path_1.join)((0, exports.defaultBackupFolder)(), `before-restore-${timestamp()}.posbak`);
    (0, node_fs_1.mkdirSync)((0, node_path_1.dirname)(safetyCopy), { recursive: true });
    try {
        (0, node_fs_1.writeFileSync)(staged, (0, backup_restore_js_1.decryptWithAny)((0, node_fs_1.readFileSync)(source), password, keys), { flag: 'wx' });
        (0, backup_restore_js_1.validateBackup)(staged);
        await writeEncryptedSnapshot(safetyCopy, keys[0]);
        (0, backup_restore_js_1.prepareRestored)(staged, (0, database_js_1.getSqlite)());
    }
    catch (error) {
        for (const suffix of ['', '-wal', '-shm', '-journal'])
            (0, node_fs_1.rmSync)(staged + suffix, { force: true });
        throw error;
    }
    // From here on everything is synchronous (no request can touch the closed database) and always ends in a restart.
    restartBackupSchedule(0, '', '');
    const displaced = `${databasePath}.pre-restore`;
    let moved = false;
    try {
        (0, database_js_1.closeDatabase)();
        (0, node_fs_1.rmSync)(displaced, { force: true });
        (0, node_fs_1.renameSync)(databasePath, displaced);
        moved = true;
        for (const suffix of ['-wal', '-shm'])
            (0, node_fs_1.rmSync)(databasePath + suffix, { force: true });
        (0, node_fs_1.renameSync)(staged, databasePath);
        (0, database_js_1.initializeDatabase)();
        onRestored((0, database_js_1.getSqlite)());
        (0, database_js_1.closeDatabase)();
    }
    catch (error) {
        (0, database_js_1.closeDatabase)();
        if (moved) {
            for (const suffix of ['', '-wal', '-shm'])
                (0, node_fs_1.rmSync)(databasePath + suffix, { force: true });
            (0, node_fs_1.renameSync)(displaced, databasePath);
        }
        (0, node_fs_1.rmSync)(staged, { force: true });
        electron_1.dialog.showErrorBox('تعذرت الاستعادة', `بياناتك الحالية كما هي. ${error instanceof Error ? error.message : String(error)}`);
    }
    electron_1.app.relaunch();
    electron_1.app.quit(); // not app.exit(): it leaves the old process hanging on Windows, so the new one never starts
    return { safetyCopy };
}
let schedule;
function restartBackupSchedule(intervalHours, folder, automaticPassword) {
    if (schedule)
        clearInterval(schedule);
    if (!Number.isFinite(intervalHours) || intervalHours < 1 || !folder.trim())
        return;
    schedule = setInterval(() => { void createBackup(folder, true, automaticPassword).catch((error) => { const now = new Date().toISOString(); (0, database_js_1.getSqlite)().prepare('INSERT INTO settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').run('backupLastError', error instanceof Error ? error.message : 'تعذر إنشاء النسخة الاحتياطية', now); }); }, intervalHours * 60 * 60 * 1000);
    schedule.unref();
}
