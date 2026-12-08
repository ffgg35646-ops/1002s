"use strict";
// Compatibility shims for the Node.js 16 runtime bundled with Electron 22 (Windows 7).
require("./win7-runtime.js");
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const zod_1 = require("zod");
const database_js_1 = require("./database.js");
const domain_js_1 = require("./domain.js");
const backup_service_js_1 = require("./backup-service.js");
const backup_keys_js_1 = require("./backup-keys.js");
const backup_restore_js_1 = require("./backup-restore.js");
const printing_service_js_1 = require("./printing-service.js");
const catalog_import_js_1 = require("./catalog-import.js");
const contact_import_js_1 = require("./contact-import.js");
const table_operations_js_1 = require("./table-operations.js");
const local_backend_js_1 = require("./local-backend.js");
const print_agent_js_1 = require("./print-agent.js");
const lan_server_js_1 = require("./lan-server.js");
const permissions_js_1 = require("./permissions.js");
const owner_control_js_1 = require("./owner-control.js");
const inventory_snapshots_js_1 = require("./inventory-snapshots.js");
const sessions = new Map();
const permissionList = ['dashboard', 'pos', 'kitchen', 'orders', 'tables', 'catalog', 'materials', 'purchases', 'delivery', 'reservations', 'wallets', 'shifts', 'reports', 'invoices', 'users', 'settings', 'customers', 'returns', 'expenses'];
const permissionSchema = zod_1.z.array(zod_1.z.enum(permissionList));
const userInput = zod_1.z.object({ id: zod_1.z.number().optional(), name: zod_1.z.string().trim().min(2), code: zod_1.z.string().trim().min(3).max(20), password: zod_1.z.string().min(4).optional(), role: zod_1.z.string().min(2), permissions: permissionSchema, active: zod_1.z.boolean() });
const settingsInput = zod_1.z.object({ businessName: zod_1.z.string().trim().min(1), phone: zod_1.z.string(), address: zod_1.z.string(), taxRate: zod_1.z.number().min(0).max(100), serviceRate: zod_1.z.number().min(0).max(100), currency: zod_1.z.string().min(1).max(10), masterPin: zod_1.z.string().max(32).refine((pin) => !pin || pin.length >= 4, 'الرقم السري يجب أن يكون 4 خانات على الأقل') });
const categoryInput = zod_1.z.object({ id: zod_1.z.number().optional(), name: zod_1.z.string().trim().min(2), color: zod_1.z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#5278e8') });
const itemInput = zod_1.z.object({ id: zod_1.z.number().optional(), code: zod_1.z.string().trim().max(40).nullable().optional(), name: zod_1.z.string().trim().min(1), categoryId: zod_1.z.number().nullable(), cost: zod_1.z.number().min(0), price: zod_1.z.number().min(0), inventoryType: zod_1.z.enum(['none', 'stock', 'recipe']), unit: zod_1.z.string().min(1).max(20), stockQuantity: zod_1.z.number().min(0), reorderLevel: zod_1.z.number().min(0), buttonColor: zod_1.z.string().regex(/^#[0-9a-fA-F]{6}$/) });
const itemAddonInput = zod_1.z.object({ id: zod_1.z.number().int().positive().optional(), itemId: zod_1.z.number().int().positive(), name: zod_1.z.string().trim().min(1).max(100), price: zod_1.z.number().finite().min(0).max(1_000_000) });
const itemImportInput = zod_1.z.array(zod_1.z.object({ code: zod_1.z.string().trim().min(1).max(40), name: zod_1.z.string().trim().min(1).max(120), categoryName: zod_1.z.string().trim().max(80).nullable(), cost: zod_1.z.number().finite().min(0).max(1_000_000), price: zod_1.z.number().finite().min(0).max(1_000_000), inventoryType: zod_1.z.enum(['none', 'stock', 'recipe']), unit: zod_1.z.string().trim().min(1).max(20), reorderLevel: zod_1.z.number().finite().min(0).max(1_000_000) })).min(1).max(5000);
const materialInput = zod_1.z.object({ id: zod_1.z.number().optional(), name: zod_1.z.string().trim().min(1), unit: zod_1.z.string().min(1).max(20), stockQuantity: zod_1.z.number().min(0), reorderLevel: zod_1.z.number().min(0), averageCost: zod_1.z.number().min(0) });
const supplierInput = zod_1.z.object({ id: zod_1.z.number().optional(), name: zod_1.z.string().trim().min(2), phone: zod_1.z.string().max(40).default(''), address: zod_1.z.string().max(300).default('') });
const contactImportInput = zod_1.z.array(zod_1.z.object({ name: zod_1.z.string().trim().min(2).max(120), phone: zod_1.z.string().trim().max(40), address: zod_1.z.string().trim().max(500) })).min(1).max(5000);
const purchaseInput = zod_1.z.object({ supplierId: zod_1.z.number().nullable(), newSupplier: supplierInput.optional(), purchasedAt: zod_1.z.string().min(10), notes: zod_1.z.string().max(2000).default(''), lines: zod_1.z.array(zod_1.z.object({ rawMaterialId: zod_1.z.number(), quantity: zod_1.z.number().positive(), unit: zod_1.z.string().min(1).max(20), unitCost: zod_1.z.number().min(0) })).min(1) });
const supplierPaymentInput = zod_1.z.object({ supplierId: zod_1.z.number().int().positive(), walletId: zod_1.z.number().int().positive(), amount: zod_1.z.number().positive(), notes: zod_1.z.string().max(300).default('') });
const recipeInput = zod_1.z.object({ itemId: zod_1.z.number(), lines: zod_1.z.array(zod_1.z.object({ rawMaterialId: zod_1.z.number(), quantity: zod_1.z.number().positive() })).min(1) });
const checkoutInput = zod_1.z.object({ type: zod_1.z.enum(['dine_in', 'takeaway', 'delivery']), tableId: zod_1.z.number().int().positive().nullable().optional(), tableLabel: zod_1.z.string().max(80).default(''), customerName: zod_1.z.string().max(120).default(''), notes: zod_1.z.string().max(1000).default(''), discount: zod_1.z.number().min(0).default(0), managerApprovalPin: zod_1.z.string().max(32).optional(), lines: zod_1.z.array(zod_1.z.object({ itemId: zod_1.z.number(), quantity: zod_1.z.number().positive(), note: zod_1.z.string().max(200).default(''), addonIds: zod_1.z.array(zod_1.z.number().int().positive()).max(50).default([]) })).min(1), payments: zod_1.z.array(zod_1.z.object({ walletId: zod_1.z.number(), amount: zod_1.z.number().positive(), payerName: zod_1.z.string().trim().max(80).default('') })).min(1).max(50) });
const shiftCloseInput = zod_1.z.object({ shiftId: zod_1.z.number(), countedCash: zod_1.z.number().min(0) });
const reservationInput = zod_1.z.object({ id: zod_1.z.number().optional(), customerName: zod_1.z.string().trim().min(2), phone: zod_1.z.string().max(40).default(''), guestCount: zod_1.z.number().int().min(1).max(200), reservedAt: zod_1.z.string().min(10), tableId: zod_1.z.number().nullable(), notes: zod_1.z.string().max(500).default(''), status: zod_1.z.enum(['confirmed', 'arrived', 'cancelled', 'completed']).default('confirmed') });
const customerInput = zod_1.z.object({ id: zod_1.z.number().optional(), name: zod_1.z.string().trim().min(2), phone: zod_1.z.string().trim().min(5).max(40), address: zod_1.z.string().max(500).default('') });
const courierInput = zod_1.z.object({ id: zod_1.z.number().optional(), name: zod_1.z.string().trim().min(2), phone: zod_1.z.string().max(40).default(''), vehicle: zod_1.z.string().max(60).default(''), status: zod_1.z.enum(['available', 'busy', 'inactive']).default('available') });
const deliveryAssignInput = zod_1.z.object({ orderId: zod_1.z.number(), courierId: zod_1.z.number(), address: zod_1.z.string().max(500).default(''), fee: zod_1.z.number().min(0).default(0) });
const walletInput = zod_1.z.object({ id: zod_1.z.number().optional(), name: zod_1.z.string().trim().min(2), type: zod_1.z.enum(['cash', 'bank', 'e_wallet']), accountNumber: zod_1.z.string().max(80).default(''), openingBalance: zod_1.z.number().min(0).default(0), active: zod_1.z.boolean().default(true) });
const walletMoveInput = zod_1.z.object({ walletId: zod_1.z.number(), type: zod_1.z.enum(['deposit', 'withdraw']), amount: zod_1.z.number().positive(), note: zod_1.z.string().max(300).default('') });
const expenseInput = zod_1.z.object({ category: zod_1.z.string().trim().min(2).max(80), description: zod_1.z.string().trim().min(2).max(300), amount: zod_1.z.number().positive(), walletId: zod_1.z.number() });
const returnInput = zod_1.z.object({ invoiceId: zod_1.z.number(), walletId: zod_1.z.number(), reason: zod_1.z.string().trim().min(3).max(300), lines: zod_1.z.array(zod_1.z.object({ orderLineId: zod_1.z.number(), quantity: zod_1.z.number().positive() })).min(1) });
const backupConfigInput = zod_1.z.object({ folder: zod_1.z.string().trim().min(1).max(500), intervalHours: zod_1.z.number().int().min(1).max(168) });
function settingValue(key) {
    return (0, database_js_1.getSqlite)().prepare('SELECT value FROM settings WHERE key=?').get(key)?.value ?? null;
}
function setSetting(key, value) {
    (0, database_js_1.getSqlite)().prepare('INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').run(key, value, new Date().toISOString());
}
const backupKeys = () => new backup_keys_js_1.BackupKeys((0, node_path_1.join)((0, node_path_1.dirname)((0, database_js_1.getDatabaseFilePath)()), 'backup-keys.json'), electron_1.safeStorage);
function automaticBackupPassword() {
    return backupKeys().current(settingValue('backupMachineKey'))?.password ?? null;
}
function configureBackups() {
    const folder = settingValue('backupFolder') ?? (0, backup_service_js_1.defaultBackupFolder)();
    const intervalHours = Number(settingValue('backupIntervalHours') ?? '24');
    const safeIntervalHours = Number.isInteger(intervalHours) && intervalHours > 0 ? Math.min(intervalHours, 168) : 24;
    setSetting('backupFolder', folder);
    setSetting('backupIntervalHours', String(safeIntervalHours));
    if (!settingValue('maxDiscountPercent'))
        setSetting('maxDiscountPercent', '100');
    if (!settingValue('receiptWidth'))
        setSetting('receiptWidth', '80');
    if (!settingValue('idleLockMinutes'))
        setSetting('idleLockMinutes', '10');
    const machinePassword = automaticBackupPassword();
    if (machinePassword)
        (0, backup_service_js_1.restartBackupSchedule)(safeIntervalHours, folder, machinePassword);
    else
        setSetting('backupLastError', 'التشفير المحمي من Windows غير متاح؛ النسخ المجدول متوقف');
    const last = settingValue('backupLastRun');
    if (machinePassword && (!last || Date.now() - Date.parse(last) >= safeIntervalHours * 3600000))
        void (0, backup_service_js_1.createBackup)(folder, true, machinePassword).catch((error) => setSetting('backupLastError', error instanceof Error ? error.message : 'تعذر إنشاء النسخة الاحتياطية'));
}
function userFor(event) {
    const id = sessions.get(event.sender.id);
    if (!id)
        throw new Error('يلزم تسجيل الدخول أولاً');
    const user = (0, database_js_1.getUser)(id);
    if (!user)
        throw new Error('جلسة المستخدم غير صالحة');
    if (!user.active) {
        sessions.delete(event.sender.id);
        throw new Error('تم إيقاف هذا المستخدم؛ سجل الدخول بحساب مفعّل');
    }
    if (user.mustChangePassword)
        throw new Error('يجب تغيير كلمة المرور المؤقتة قبل استخدام النظام');
    return user;
}
function requirePermission(event, permission) {
    const user = userFor(event);
    if (!user.permissions.includes(permission))
        throw new Error('ليس لديك صلاحية لتنفيذ هذا الإجراء');
    return user;
}
function handle(channel, handler) {
    electron_1.ipcMain.handle(channel, (event, ...args) => handler(event, ...args));
}
function registerSystemIpc() {
    // Windows on-screen keyboard remains available on the employee login screen.
    electron_1.ipcMain.handle('system:osk', () => {
        if (process.platform !== 'win32') return false;
        try {
            (0, node_child_process_1.spawn)('cmd.exe', ['/c', 'start', '', 'osk.exe'], { detached: true, windowsHide: true, stdio: 'ignore' }).unref();
            return true;
        } catch { return false; }
    });
}
/**
 * Backup screen of the POS interface (web/backup.html). Staff sign in inside the web app, so every action
 * here asks for a manager's name and password and checks them against the saved users.
 */
let failedManagerChecks = 0;
let managerLockedUntil = 0;
let restoring = false;
function requireManager(input) {
    if (Date.now() < managerLockedUntil)
        throw new Error('محاولات خاطئة كثيرة، انتظر دقيقة ثم حاول مرة أخرى');
    const { manager } = zod_1.z.object({ manager: zod_1.z.object({ login: zod_1.z.string().max(120), pin: zod_1.z.string().max(60) }) }).parse(input);
    const staff = (0, backup_restore_js_1.findManager)((0, database_js_1.getSqlite)(), manager.login, manager.pin);
    if (!staff) {
        if (++failedManagerChecks >= 5) {
            failedManagerChecks = 0;
            managerLockedUntil = Date.now() + 60_000;
        }
        throw new Error('اسم المدير أو كلمة السر غير صحيحة');
    }
    failedManagerChecks = 0;
    return staff;
}
const backupFolder = () => settingValue('backupFolder') ?? (0, backup_service_js_1.defaultBackupFolder)();
function listBackups() {
    return [...new Set([backupFolder(), (0, backup_service_js_1.defaultBackupFolder)()])].flatMap((folder) => {
        try {
            return (0, node_fs_1.readdirSync)(folder).filter((name) => name.endsWith('.posbak')).flatMap((name) => {
                try {
                    const info = (0, node_fs_1.statSync)((0, node_path_1.join)(folder, name));
                    return [{ path: (0, node_path_1.join)(folder, name), name, size: info.size, time: info.mtimeMs }];
                }
                catch {
                    return [];
                }
            });
        }
        catch {
            return [];
        }
    }).sort((a, b) => b.time - a.time);
}
function registerDataBackupIpc() {
    const owner = (event) => electron_1.BrowserWindow.fromWebContents(event.sender);
    const newPassword = zod_1.z.string().min(12, 'كلمة المرور يجب ألا تقل عن 12 حرفاً').max(128);
    // Returned as a value: errors thrown through IPC reach the page wrapped in English technical text.
    const safe = (channel, work) => handle(channel, async (event, input) => {
        try {
            return { ok: true, data: await work(event, input) };
        }
        catch (error) {
            return { ok: false, message: error instanceof zod_1.z.ZodError ? error.issues[0]?.message : error instanceof Error ? error.message : String(error) };
        }
    });
    safe('data-backup:status', () => {
        const key = backupKeys().current(settingValue('backupMachineKey'));
        return { folder: backupFolder(), intervalHours: Number(settingValue('backupIntervalHours') ?? 24), latest: settingValue('backupLastRun'), error: settingValue('backupLastError'), portable: Boolean(key?.custom), files: listBackups() };
    });
    safe('data-backup:choose-folder', async (event) => {
        const result = await electron_1.dialog.showOpenDialog(owner(event), { properties: ['openDirectory', 'createDirectory'] });
        return result.canceled ? null : result.filePaths[0] ?? null;
    });
    safe('data-backup:choose-file', async (event) => {
        const result = await electron_1.dialog.showOpenDialog(owner(event), { properties: ['openFile'], filters: [{ name: 'نسخة احتياطية', extensions: ['posbak'] }] });
        return result.canceled ? null : result.filePaths[0] ?? null;
    });
    safe('data-backup:save-settings', async (_event, input) => {
        const staff = requireManager(input);
        const value = backupConfigInput.extend({ autoPassword: zod_1.z.union([zod_1.z.literal(''), newPassword]) }).parse(input);
        (0, node_fs_1.mkdirSync)(value.folder, { recursive: true });
        if (value.autoPassword)
            backupKeys().setCustom(value.autoPassword);
        setSetting('backupFolder', value.folder);
        setSetting('backupIntervalHours', String(value.intervalHours));
        const password = automaticBackupPassword();
        if (!password)
            throw new Error('التشفير المحمي من Windows غير متاح؛ لم يتم تفعيل النسخ التلقائي');
        (0, backup_service_js_1.restartBackupSchedule)(value.intervalHours, value.folder, password);
        await (0, backup_service_js_1.createBackup)(value.folder, true, password); // proves the folder works, and starts with a fresh copy
        (0, backup_restore_js_1.logStaffAction)((0, database_js_1.getSqlite)(), staff, 'تعديل إعدادات النسخ الاحتياطي', `${value.folder} — كل ${value.intervalHours} ساعة`);
    });
    safe('data-backup:create', async (event, input) => {
        const staff = requireManager(input);
        const value = zod_1.z.object({ password: newPassword, elsewhere: zod_1.z.boolean() }).parse(input);
        let file;
        if (value.elsewhere) {
            const result = await electron_1.dialog.showSaveDialog(owner(event), { defaultPath: `restaurant-pos-${new Date().toISOString().slice(0, 10)}.posbak`, filters: [{ name: 'نسخة احتياطية', extensions: ['posbak'] }] });
            if (result.canceled || !result.filePath)
                return null;
            file = result.filePath;
        }
        const created = await (0, backup_service_js_1.createBackup)(backupFolder(), false, value.password, file);
        (0, backup_restore_js_1.logStaffAction)((0, database_js_1.getSqlite)(), staff, 'إنشاء نسخة احتياطية', created.path);
        return created;
    });
    safe('data-backup:restore', async (_event, input) => {
        const staff = requireManager(input);
        const value = zod_1.z.object({ path: zod_1.z.string().min(1).max(1000).endsWith('.posbak'), password: zod_1.z.string().max(128) }).parse(input);
        if (restoring)
            throw new Error('توجد استعادة جارية بالفعل');
        restoring = true;
        try {
            automaticBackupPassword();
            return await (0, backup_service_js_1.restoreBackup)(value.path, value.password, backupKeys().all().map((k) => k.password), (db) => (0, backup_restore_js_1.logStaffAction)(db, { ...staff, restaurantId: restaurantOf(db) || staff.restaurantId }, 'استعادة نسخة احتياطية', value.path));
        }
        finally {
            restoring = false;
        }
    });
}
/** The log line must belong to the restored restaurant, whose id may differ from the one on this machine. */
function restaurantOf(db) {
    return db.prepare("SELECT json_extract(data,'$.restaurant_id') AS id FROM app_records WHERE entity='Staff' LIMIT 1").get()?.id ?? '';
}
function registerIpc() {
    registerDataBackupIpc();
    registerLanIpc();
    handle('auth:login', async (event, input) => {
        const parsed = zod_1.z.object({ code: zod_1.z.string().trim().min(1), password: zod_1.z.string().min(1) }).parse(input);
        const record = (0, database_js_1.getSqlite)().prepare('SELECT id, password_hash, active FROM users WHERE code = ? AND deleted_at IS NULL').get(parsed.code);
        const storedPassword = String((record === null || record === void 0 ? void 0 : record.password_hash) || '');
        const isBcryptHash = /^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(storedPassword);
        const passwordMatches = isBcryptHash
            ? await bcryptjs_1.default.compare(parsed.password, storedPassword)
            : parsed.password === storedPassword;
        if (!record || !record.active || !passwordMatches)
            return null;
        sessions.set(event.sender.id, record.id);
        (0, database_js_1.audit)(record.id, 'تسجيل الدخول', 'users', String(record.id));
        return (0, database_js_1.getUser)(record.id);
    });
    handle('auth:change-password', async (event, input) => {
        const actorId = sessions.get(event.sender.id);
        if (!actorId)
            throw new Error('يلزم تسجيل الدخول أولاً');
        const actor = (0, database_js_1.getUser)(actorId);
        if (!actor || !actor.active)
            throw new Error('جلسة المستخدم غير صالحة');
        const value = zod_1.z.object({ currentPassword: zod_1.z.string().min(1), newPassword: zod_1.z.string().min(8).max(128) }).parse(input);
        const row = (0, database_js_1.getSqlite)().prepare('SELECT password_hash AS hash FROM users WHERE id=?').get(actor.id);
        if (!row || !(await bcryptjs_1.default.compare(value.currentPassword, row.hash)))
            throw new Error('كلمة المرور الحالية غير صحيحة');
        if (await bcryptjs_1.default.compare(value.newPassword, row.hash))
            throw new Error('اختر كلمة مرور مختلفة عن الحالية');
        const sqlite = (0, database_js_1.getSqlite)();
        sqlite.transaction(() => {
            sqlite.prepare('UPDATE users SET password_hash=?,must_change_password=0,updated_at=? WHERE id=?').run(bcryptjs_1.default.hashSync(value.newPassword, 10), new Date().toISOString(), actor.id);
            (0, database_js_1.audit)(actor.id, 'تغيير كلمة المرور', 'users', String(actor.id));
        })();
        return (0, database_js_1.getUser)(actor.id);
    });
    handle('users:list', (event) => {
        requirePermission(event, 'users');
        const rows = (0, database_js_1.getSqlite)().prepare('SELECT id, name, code, role, active FROM users WHERE deleted_at IS NULL ORDER BY id').all();
        return rows.map((row) => ({ ...(0, database_js_1.getUser)(row.id), code: row.code, active: Boolean(row.active) }));
    });
    handle('users:save', async (event, input) => {
        const actor = requirePermission(event, 'users');
        const value = userInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const run = sqlite.transaction(() => {
            const now = new Date().toISOString();
            let userId = value.id;
            if (userId) {
                const existing = sqlite.prepare('SELECT id FROM users WHERE id = ? AND deleted_at IS NULL').get(userId);
                if (!existing)
                    throw new Error('المستخدم غير موجود');
                const passwordHash = value.password ? bcryptjs_1.default.hashSync(value.password, 10) : null;
                sqlite.prepare(`UPDATE users SET name = ?, code = ?, role = ?, active = ?, password_hash = COALESCE(?, password_hash), must_change_password = CASE WHEN ? IS NULL THEN must_change_password ELSE 1 END, updated_at = ? WHERE id = ?`)
                    .run(value.name, value.code, value.role, value.active ? 1 : 0, passwordHash, passwordHash, now, userId);
                sqlite.prepare('DELETE FROM roles_permissions WHERE user_id = ?').run(userId);
            }
            else {
                if (!value.password)
                    throw new Error('كلمة المرور مطلوبة للمستخدم الجديد');
                const result = sqlite.prepare('INSERT INTO users (name, code, password_hash, role, active, must_change_password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)')
                    .run(value.name, value.code, bcryptjs_1.default.hashSync(value.password, 10), value.role, value.active ? 1 : 0, now, now);
                userId = Number(result.lastInsertRowid);
            }
            const add = sqlite.prepare('INSERT INTO roles_permissions (user_id, permission, allowed) VALUES (?, ?, 1)');
            for (const permission of value.permissions)
                add.run(userId, permission);
            (0, database_js_1.audit)(actor.id, value.id ? 'تعديل مستخدم' : 'إضافة مستخدم', 'users', String(userId), { name: value.name, role: value.role });
            return (0, database_js_1.getUser)(userId);
        });
        return run();
    });
    handle('settings:get', (event) => {
        requirePermission(event, 'settings');
        const rows = (0, database_js_1.getSqlite)().prepare('SELECT key, value FROM settings').all();
        const data = Object.fromEntries(rows.map(({ key, value }) => [key, value]));
        return { businessName: data.businessName ?? 'مطعم الأصالة', phone: data.phone ?? '', address: data.address ?? '', taxRate: Number(data.taxRate ?? 0), serviceRate: Number(data.serviceRate ?? 0), currency: data.currency ?? 'ج.م', masterPin: '' };
    });
    handle('settings:save', (event, input) => {
        const actor = requirePermission(event, 'settings');
        const value = settingsInput.parse(input);
        const upsert = (0, database_js_1.getSqlite)().prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at');
        const run = (0, database_js_1.getSqlite)().transaction(() => {
            const now = new Date().toISOString();
            const { masterPin, ...ordinarySettings } = value;
            for (const [key, item] of Object.entries(ordinarySettings))
                upsert.run(key, String(item), now);
            if (masterPin)
                upsert.run('masterPin', bcryptjs_1.default.hashSync(masterPin, 10), now);
            (0, database_js_1.audit)(actor.id, 'حفظ الإعدادات', 'settings', null);
        });
        run();
    });
    handle('settings:operational:get', (event) => {
        userFor(event);
        return { receiptWidth: Number(settingValue('receiptWidth') ?? 80), idleLockMinutes: Number(settingValue('idleLockMinutes') ?? 10), maxDiscountPercent: Number(settingValue('maxDiscountPercent') ?? 100) };
    });
    handle('settings:operational:save', (event, input) => {
        const actor = requirePermission(event, 'settings');
        const value = zod_1.z.object({ receiptWidth: zod_1.z.union([zod_1.z.literal(58), zod_1.z.literal(80)]), idleLockMinutes: zod_1.z.union([zod_1.z.literal(0), zod_1.z.literal(5), zod_1.z.literal(10), zod_1.z.literal(15), zod_1.z.literal(30)]), maxDiscountPercent: zod_1.z.number().min(0).max(100) }).parse(input);
        for (const [key, item] of Object.entries(value))
            setSetting(key, String(item));
        (0, database_js_1.audit)(actor.id, 'تعديل إعدادات التشغيل', 'settings', null, value);
    });
    handle('auth:logout', (event) => {
        const id = sessions.get(event.sender.id);
        if (id)
            (0, database_js_1.audit)(id, 'تسجيل الخروج أو قفل الخمول', 'users', String(id));
        sessions.delete(event.sender.id);
    });
    handle('audit:list', (event) => {
        requirePermission(event, 'settings');
        return (0, database_js_1.getSqlite)().prepare('SELECT a.id,a.action,a.entity,a.entity_id AS entityId,a.reason,a.details,a.created_at AS createdAt,u.name AS userName FROM audit_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 500').all();
    });
    handle('system:health', () => ({ online: false, database: (0, database_js_1.getSqlite)().open }));
    handle('backup:get-settings', (event) => {
        requirePermission(event, 'settings');
        return { folder: settingValue('backupFolder') ?? (0, backup_service_js_1.defaultBackupFolder)(), intervalHours: Number(settingValue('backupIntervalHours') ?? 24), latest: settingValue('backupLastRun'), error: settingValue('backupLastError') };
    });
    handle('backup:choose-folder', async (event) => {
        requirePermission(event, 'settings');
        const options = { properties: ['openDirectory', 'createDirectory'] };
        const result = electron_1.BrowserWindow.getAllWindows()[0] ? await electron_1.dialog.showOpenDialog(electron_1.BrowserWindow.getAllWindows()[0], options) : await electron_1.dialog.showOpenDialog(options);
        return result.canceled ? null : result.filePaths[0] ?? null;
    });
    handle('backup:save-settings', (event, input) => {
        const actor = requirePermission(event, 'settings');
        const value = backupConfigInput.parse(input);
        setSetting('backupFolder', value.folder);
        setSetting('backupIntervalHours', String(value.intervalHours));
        setSetting('backupLastError', '');
        const machinePassword = automaticBackupPassword();
        if (machinePassword)
            (0, backup_service_js_1.restartBackupSchedule)(value.intervalHours, value.folder, machinePassword);
        else
            throw new Error('التشفير المحمي من Windows غير متاح؛ لم يتم تفعيل النسخ المجدول');
        (0, database_js_1.audit)(actor.id, 'تعديل إعدادات النسخ الاحتياطي', 'settings', null, value);
    });
    handle('backup:create', async (event, input) => {
        const actor = requirePermission(event, 'settings');
        const value = zod_1.z.object({ password: zod_1.z.string().min(12).max(128) }).parse(input);
        const result = await (0, backup_service_js_1.createBackup)(settingValue('backupFolder') ?? (0, backup_service_js_1.defaultBackupFolder)(), false, value.password);
        setSetting('backupLastError', '');
        (0, database_js_1.audit)(actor.id, 'إنشاء نسخة احتياطية يدوية', 'database', null, result);
        return result;
    });
    handle('backup:restore', async (event, input) => {
        const actor = requirePermission(event, 'settings');
        const value = zod_1.z.object({ password: zod_1.z.string().max(128).default('') }).parse(input);
        const options = { properties: ['openFile'], filters: [{ name: 'نسخة مشفرة للنظام', extensions: ['posbak'] }] };
        const result = electron_1.BrowserWindow.getAllWindows()[0] ? await electron_1.dialog.showOpenDialog(electron_1.BrowserWindow.getAllWindows()[0], options) : await electron_1.dialog.showOpenDialog(options);
        if (result.canceled || !result.filePaths[0])
            return null;
        automaticBackupPassword();
        const source = result.filePaths[0];
        return (0, backup_service_js_1.restoreBackup)(source, value.password, backupKeys().all().map((k) => k.password), (db) => {
            const surviving = db.prepare('SELECT id FROM users WHERE id=?').get(actor.id);
            (0, database_js_1.audit)(surviving?.id ?? null, 'استعادة نسخة احتياطية', 'database', null, { source });
        });
    });
    handle('printers:list', async (event) => {
        requirePermission(event, 'settings');
        const owner = electron_1.BrowserWindow.getAllWindows()[0];
        if (!owner)
            return [];
        const printers = await owner.webContents.getPrintersAsync();
        return printers.map((printer) => ({ name: printer.name, displayName: printer.displayName }));
    });
    handle('printers:get-settings', (event) => {
        requirePermission(event, 'settings');
        return { receiptPrinter: settingValue('receiptPrinter') ?? '', kitchenPrinter: settingValue('kitchenPrinter') ?? '' };
    });
    handle('printers:save-settings', (event, input) => {
        const actor = requirePermission(event, 'settings');
        const value = zod_1.z.object({ receiptPrinter: zod_1.z.string().max(200), kitchenPrinter: zod_1.z.string().max(200) }).parse(input);
        for (const [key, name] of [['receiptPrinter', value.receiptPrinter], ['kitchenPrinter', value.kitchenPrinter]])
            setSetting(key, name);
        (0, database_js_1.audit)(actor.id, 'تعديل إعدادات الطابعات', 'settings', null, value);
    });
    handle('print:invoice', async (event, input) => {
        const value = zod_1.z.object({ invoiceId: zod_1.z.number().int().positive(), kind: zod_1.z.enum(['receipt', 'kitchen']) }).parse(input);
        const actor = userFor(event);
        const permission = value.kind === 'kitchen' ? 'kitchen' : 'pos';
        if (!actor.permissions.includes(permission) && !(value.kind === 'receipt' && actor.permissions.includes('invoices')))
            throw new Error('ليس لديك صلاحية الطباعة');
        const sqlite = (0, database_js_1.getSqlite)();
        const invoice = sqlite.prepare(`SELECT i.invoice_no AS invoiceNo,o.order_no AS orderNo,o.type,o.table_label AS tableLabel,o.customer_name AS customerName,o.notes,o.subtotal_minor AS subtotal,o.discount_minor AS discount,o.service_minor AS service,o.tax_minor AS tax,o.total_minor AS total,i.created_at AS createdAt,u.name AS cashier FROM invoices i JOIN orders o ON o.id=i.order_id JOIN users u ON u.id=o.user_id WHERE i.id=?`).get(value.invoiceId);
        if (!invoice)
            throw new Error('الفاتورة غير موجودة');
        const rows = sqlite.prepare(`SELECT l.item_name AS name,l.quantity,l.unit_price_minor/100.0 AS unitPrice,l.line_total_minor/100.0 AS total,CASE WHEN EXISTS(SELECT 1 FROM order_line_addons a WHERE a.order_line_id=l.id) THEN 'إضافات: '||(SELECT GROUP_CONCAT(addon_name||' (+'||printf('%.2f',price_minor/100.0)||')','، ') FROM order_line_addons a WHERE a.order_line_id=l.id)||CASE WHEN l.note<>'' THEN ' · '||l.note ELSE '' END ELSE l.note END AS note FROM order_lines l WHERE l.order_id=(SELECT order_id FROM invoices WHERE id=?) ORDER BY l.id`).all(value.invoiceId);
        const paymentRows = sqlite.prepare("SELECT CASE WHEN p.payer_name='' THEN w.name ELSE p.payer_name||' · '||w.name END AS name,p.amount_minor/100.0 AS amount FROM payments p JOIN wallets w ON w.id=p.wallet_id WHERE p.invoice_id=? ORDER BY p.id").all(value.invoiceId);
        const printerKey = value.kind === 'kitchen' ? 'kitchenPrinter' : 'receiptPrinter';
        const deviceName = settingValue(printerKey) ?? '';
        if (deviceName) {
            const owner = electron_1.BrowserWindow.getAllWindows()[0];
            const available = owner ? await owner.webContents.getPrintersAsync() : [];
            if (!available.some((printer) => printer.name === deviceName))
                throw new Error(`الطابعة المحددة غير متاحة: ${deviceName}. راجع إعدادات الطباعة.`);
        }
        const settings = Object.fromEntries(sqlite.prepare('SELECT key,value FROM settings WHERE key IN (?,?,?)').all('businessName', 'phone', 'address').map((row) => [row.key, row.value]));
        const html = (0, printing_service_js_1.createReceiptHtml)({ kind: value.kind, width: Number(settingValue('receiptWidth') ?? 80) === 58 ? 58 : 80, businessName: settings.businessName ?? 'المطعم', phone: settings.phone ?? '', address: settings.address ?? '', invoiceNo: invoice.invoiceNo, orderNo: invoice.orderNo, orderType: invoice.type, tableLabel: invoice.tableLabel, customerName: invoice.customerName, cashier: invoice.cashier, createdAt: new Date(invoice.createdAt).toLocaleString('ar-EG'), notes: invoice.notes, subtotal: invoice.subtotal / 100, discount: invoice.discount / 100, service: invoice.service / 100, tax: invoice.tax / 100, total: invoice.total / 100, currency: settingValue('currency') ?? 'ج.م', payments: paymentRows, lines: rows });
        await (0, printing_service_js_1.printReceipt)(html, deviceName, Number(settingValue('receiptWidth') ?? 80) === 58 ? 58 : 80);
        (0, database_js_1.audit)(actor.id, value.kind === 'kitchen' ? 'طباعة تذكرة مطبخ' : 'طباعة إيصال', 'invoices', String(value.invoiceId));
        return true;
    });
    handle('catalog:list', (event) => {
        requirePermission(event, 'catalog');
        const sqlite = (0, database_js_1.getSqlite)();
        return {
            categories: sqlite.prepare('SELECT id, name, color FROM categories WHERE active = 1 AND deleted_at IS NULL ORDER BY sort_order, name').all(),
            items: sqlite.prepare(`SELECT i.id, i.code, i.name, i.category_id AS categoryId, c.name AS categoryName, i.cost_minor / 100.0 AS cost, i.price_minor / 100.0 AS price, i.inventory_type AS inventoryType, i.unit, i.stock_quantity AS stockQuantity, i.reorder_level AS reorderLevel, i.button_color AS buttonColor FROM items i LEFT JOIN categories c ON c.id = i.category_id WHERE i.deleted_at IS NULL ORDER BY i.id DESC`).all(),
        };
    });
    handle('pos:catalog', (event) => {
        requirePermission(event, 'pos');
        const sqlite = (0, database_js_1.getSqlite)();
        const items = sqlite.prepare(`SELECT i.id,i.code,i.name,i.category_id AS categoryId,c.name AS categoryName,0 AS cost,i.price_minor/100.0 AS price,i.inventory_type AS inventoryType,i.unit,i.stock_quantity AS stockQuantity,i.reorder_level AS reorderLevel,i.button_color AS buttonColor FROM items i LEFT JOIN categories c ON c.id=i.category_id WHERE i.active=1 AND i.deleted_at IS NULL ORDER BY i.name`).all();
        const addons = sqlite.prepare('SELECT id,item_id AS itemId,name,price_minor/100.0 AS price FROM item_addons WHERE active=1 ORDER BY id').all();
        return {
            categories: sqlite.prepare('SELECT id, name, color FROM categories WHERE active=1 AND deleted_at IS NULL ORDER BY sort_order,name').all(),
            items: items.map(item => ({ ...item, addons: addons.filter(addon => addon.itemId === item.id) })),
        };
    });
    handle('catalog:save-category', (event, input) => {
        const actor = requirePermission(event, 'catalog');
        const value = categoryInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const result = value.id
            ? (sqlite.prepare('UPDATE categories SET name = ?, color = ? WHERE id = ?').run(value.name, value.color, value.id), value.id)
            : Number(sqlite.prepare('INSERT INTO categories (name, color) VALUES (?, ?)').run(value.name, value.color).lastInsertRowid);
        (0, database_js_1.audit)(actor.id, value.id ? 'تعديل قسم' : 'إضافة قسم', 'categories', String(result));
        return { id: result, name: value.name, color: value.color };
    });
    handle('catalog:save-item', (event, input) => {
        const actor = requirePermission(event, 'catalog');
        const value = itemInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const code = value.code || null;
        const costMinor = Math.round(value.cost * 100);
        const priceMinor = Math.round(value.price * 100);
        const result = value.id
            ? (sqlite.prepare('UPDATE items SET code = ?, name = ?, category_id = ?, cost_minor = ?, price_minor = ?, inventory_type = ?, unit = ?, stock_quantity = ?, reorder_level = ?, button_color = ? WHERE id = ?').run(code, value.name, value.categoryId, costMinor, priceMinor, value.inventoryType, value.unit, value.stockQuantity, value.reorderLevel, value.buttonColor, value.id), value.id)
            : Number(sqlite.prepare('INSERT INTO items (code, name, category_id, cost_minor, price_minor, inventory_type, unit, stock_quantity, reorder_level, button_color) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(code, value.name, value.categoryId, costMinor, priceMinor, value.inventoryType, value.unit, value.stockQuantity, value.reorderLevel, value.buttonColor).lastInsertRowid);
        (0, database_js_1.audit)(actor.id, value.id ? 'تعديل صنف' : 'إضافة صنف', 'items', String(result));
        return { ...value, id: result };
    });
    handle('catalog:addons:list', (event, input) => {
        requirePermission(event, 'catalog');
        const { itemId } = zod_1.z.object({ itemId: zod_1.z.number().int().positive() }).parse(input);
        return (0, database_js_1.getSqlite)().prepare('SELECT id,item_id AS itemId,name,price_minor/100.0 AS price FROM item_addons WHERE item_id=? AND active=1 ORDER BY id').all(itemId);
    });
    handle('catalog:addons:save', (event, input) => {
        const actor = requirePermission(event, 'catalog');
        const value = itemAddonInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        if (!sqlite.prepare('SELECT id FROM items WHERE id=? AND deleted_at IS NULL').get(value.itemId))
            throw new Error('الصنف غير موجود');
        const id = value.id ? (sqlite.prepare('UPDATE item_addons SET name=?,price_minor=? WHERE id=? AND item_id=? AND active=1').run(value.name, Math.round(value.price * 100), value.id, value.itemId), value.id) : Number(sqlite.prepare('INSERT INTO item_addons(item_id,name,price_minor) VALUES(?,?,?)').run(value.itemId, value.name, Math.round(value.price * 100)).lastInsertRowid);
        (0, database_js_1.audit)(actor.id, 'تعديل إضافة صنف', 'item_addons', String(id), { itemId: value.itemId, name: value.name, price: value.price });
        return { id, itemId: value.itemId, name: value.name, price: value.price };
    });
    handle('catalog:addons:delete', (event, input) => {
        const actor = requirePermission(event, 'catalog');
        const { addonId } = zod_1.z.object({ addonId: zod_1.z.number().int().positive() }).parse(input);
        const result = (0, database_js_1.getSqlite)().prepare('UPDATE item_addons SET active=0 WHERE id=? AND active=1').run(addonId);
        if (!result.changes)
            throw new Error('الإضافة غير موجودة');
        (0, database_js_1.audit)(actor.id, 'إيقاف إضافة صنف', 'item_addons', String(addonId));
    });
    handle('catalog:import-items', (event, input) => {
        const actor = requirePermission(event, 'catalog');
        const rows = itemImportInput.parse(input);
        const codes = new Set();
        for (const row of rows) {
            const code = row.code.toLocaleLowerCase('en');
            if (codes.has(code))
                throw new Error(`الكود مكرر داخل ملف Excel: ${row.code}`);
            codes.add(code);
        }
        const sqlite = (0, database_js_1.getSqlite)();
        return (0, catalog_import_js_1.importCatalogItems)(sqlite, rows, actor.id, (userId, details) => (0, database_js_1.audit)(userId, 'استيراد أصناف من Excel', 'items', null, details));
    });
    handle('materials:list', (event) => {
        requirePermission(event, 'materials');
        return (0, database_js_1.getSqlite)().prepare('SELECT id, name, unit, stock_quantity AS stockQuantity, reorder_level AS reorderLevel, avg_cost_minor / 100.0 AS averageCost FROM raw_materials WHERE deleted_at IS NULL ORDER BY name').all();
    });
    handle('recipes:list', (event) => {
        requirePermission(event, 'catalog');
        return (0, database_js_1.getSqlite)().prepare('SELECT r.item_id AS itemId, i.name AS itemName, r.raw_material_id AS rawMaterialId, m.name AS materialName, r.quantity, m.unit FROM recipes r JOIN items i ON i.id = r.item_id JOIN raw_materials m ON m.id = r.raw_material_id ORDER BY i.name, m.name').all();
    });
    handle('recipes:save', (event, input) => {
        const actor = requirePermission(event, 'catalog');
        const value = recipeInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const action = sqlite.transaction(() => {
            const item = sqlite.prepare('SELECT id FROM items WHERE id = ? AND deleted_at IS NULL').get(value.itemId);
            if (!item)
                throw new Error('الصنف المحدد غير موجود');
            for (const line of value.lines)
                if (!sqlite.prepare('SELECT id FROM raw_materials WHERE id = ? AND deleted_at IS NULL').get(line.rawMaterialId))
                    throw new Error('إحدى المواد الخام المحددة غير موجودة');
            sqlite.prepare('DELETE FROM recipes WHERE item_id = ?').run(value.itemId);
            const insert = sqlite.prepare('INSERT INTO recipes (item_id, raw_material_id, quantity) VALUES (?, ?, ?)');
            for (const line of value.lines)
                insert.run(value.itemId, line.rawMaterialId, line.quantity);
            sqlite.prepare("UPDATE items SET inventory_type = 'recipe' WHERE id = ?").run(value.itemId);
            (0, database_js_1.audit)(actor.id, 'حفظ وصفة صنف', 'recipes', String(value.itemId));
        });
        action();
    });
    handle('materials:save', (event, input) => {
        const actor = requirePermission(event, 'materials');
        const value = materialInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const action = sqlite.transaction(() => {
            const row = value.id ? sqlite.prepare('SELECT stock_quantity FROM raw_materials WHERE id = ? AND deleted_at IS NULL').get(value.id) : undefined;
            let id = value.id;
            if (id && !row)
                throw new Error('المادة الخام غير موجودة');
            if (id)
                sqlite.prepare('UPDATE raw_materials SET name = ?, unit = ?, stock_quantity = ?, reorder_level = ?, avg_cost_minor = ? WHERE id = ?').run(value.name, value.unit, value.stockQuantity, value.reorderLevel, Math.round(value.averageCost * 100), id);
            else
                id = Number(sqlite.prepare('INSERT INTO raw_materials (name, unit, stock_quantity, reorder_level, avg_cost_minor) VALUES (?, ?, ?, ?, ?)').run(value.name, value.unit, value.stockQuantity, value.reorderLevel, Math.round(value.averageCost * 100)).lastInsertRowid);
            if (!row || row.stock_quantity !== value.stockQuantity)
                sqlite.prepare('INSERT INTO stock_movements (raw_material_id, movement_type, quantity, unit_cost_minor, reference, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, row ? 'تسوية' : 'رصيد افتتاحي', row ? value.stockQuantity - row.stock_quantity : value.stockQuantity, Math.round(value.averageCost * 100), 'تعديل مادة خام', actor.id, new Date().toISOString());
            (0, database_js_1.audit)(actor.id, value.id ? 'تعديل مادة خام' : 'إضافة مادة خام', 'raw_materials', String(id));
            return { ...value, id };
        });
        return action();
    });
    handle('suppliers:list', (event) => {
        requirePermission(event, 'purchases');
        return (0, database_js_1.getSqlite)().prepare('SELECT id, name, phone, address, balance_minor / 100.0 AS balance FROM suppliers WHERE deleted_at IS NULL ORDER BY name').all();
    });
    handle('suppliers:import', (event, input) => {
        const actor = requirePermission(event, 'purchases');
        const rows = contactImportInput.parse(input);
        const seen = new Set();
        for (const row of rows) {
            const key = `${row.name.toLocaleLowerCase('ar')}\u0000${row.phone}`;
            if (seen.has(key))
                throw new Error(`المورد مكرر داخل الملف: ${row.name}`);
            seen.add(key);
        }
        return (0, contact_import_js_1.importSuppliers)((0, database_js_1.getSqlite)(), rows, actor.id, (userId, details) => (0, database_js_1.audit)(userId, 'استيراد موردين من Excel', 'suppliers', null, details));
    });
    handle('suppliers:payment-options', (event) => {
        requirePermission(event, 'purchases');
        const sqlite = (0, database_js_1.getSqlite)();
        return { suppliers: sqlite.prepare('SELECT id,name,balance_minor/100.0 AS balance FROM suppliers WHERE active=1 AND deleted_at IS NULL AND balance_minor>0 ORDER BY name').all(), wallets: sqlite.prepare('SELECT id,name,type,balance_minor/100.0 AS balance FROM wallets WHERE active=1 AND deleted_at IS NULL ORDER BY name').all() };
    });
    handle('suppliers:pay', (event, input) => {
        const actor = requirePermission(event, 'purchases');
        const value = supplierPaymentInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const action = sqlite.transaction(() => {
            const amount = Math.round(value.amount * 100);
            const supplier = sqlite.prepare('SELECT name,balance_minor AS balance FROM suppliers WHERE id=? AND active=1 AND deleted_at IS NULL').get(value.supplierId);
            if (!supplier)
                throw new Error('المورد غير موجود أو غير نشط');
            if (supplier.balance < amount)
                throw new Error('المبلغ أكبر من المديونية المستحقة للمورد');
            const wallet = sqlite.prepare('SELECT name,balance_minor AS balance FROM wallets WHERE id=? AND active=1 AND deleted_at IS NULL').get(value.walletId);
            if (!wallet)
                throw new Error('محفظة السداد غير متاحة');
            if (wallet.balance < amount)
                throw new Error(`رصيد ${wallet.name} لا يكفي للسداد`);
            const now = new Date().toISOString();
            const result = sqlite.prepare('INSERT INTO supplier_payments(supplier_id,wallet_id,amount_minor,notes,user_id,created_at) VALUES(?,?,?,?,?,?)').run(value.supplierId, value.walletId, amount, value.notes, actor.id, now);
            sqlite.prepare('UPDATE suppliers SET balance_minor=balance_minor-? WHERE id=?').run(amount, value.supplierId);
            sqlite.prepare('UPDATE wallets SET balance_minor=balance_minor-? WHERE id=?').run(amount, value.walletId);
            const shiftId = sqlite.prepare("SELECT id FROM shifts WHERE user_id=? AND status='open' ORDER BY id DESC LIMIT 1").get(actor.id)?.id ?? null;
            sqlite.prepare('INSERT INTO wallet_transactions(wallet_id,transaction_type,amount_minor,reference,user_id,created_at,shift_id) VALUES(?,?,?,?,?,?,?)').run(value.walletId, 'سداد مورد', -amount, `مورد ${supplier.name} · ${value.notes}`, actor.id, now, shiftId);
            (0, database_js_1.audit)(actor.id, 'سداد مديونية مورد', 'suppliers', String(value.supplierId), { paymentId: Number(result.lastInsertRowid), amount, walletId: value.walletId, notes: value.notes });
            return { id: Number(result.lastInsertRowid), supplierName: supplier.name, amount: amount / 100 };
        });
        return action();
    });
    handle('suppliers:payments:list', (event) => {
        requirePermission(event, 'purchases');
        return (0, database_js_1.getSqlite)().prepare('SELECT sp.id,s.name AS supplierName,w.name AS walletName,sp.amount_minor/100.0 AS amount,sp.notes,sp.created_at AS createdAt,u.name AS userName FROM supplier_payments sp JOIN suppliers s ON s.id=sp.supplier_id JOIN wallets w ON w.id=sp.wallet_id JOIN users u ON u.id=sp.user_id ORDER BY sp.id DESC LIMIT 500').all();
    });
    handle('purchases:list', (event) => {
        requirePermission(event, 'purchases');
        return (0, database_js_1.getSqlite)().prepare(`SELECT p.id, p.invoice_no AS invoiceNo, p.purchased_at AS purchasedAt, p.total_minor / 100.0 AS total, p.notes, s.name AS supplierName, COUNT(l.id) AS lineCount FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN purchase_lines l ON l.purchase_id = p.id GROUP BY p.id ORDER BY p.id DESC`).all();
    });
    handle('purchases:save', (event, input) => {
        const actor = requirePermission(event, 'purchases');
        const value = purchaseInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const action = sqlite.transaction(() => {
            let supplierId = value.supplierId;
            if (value.newSupplier && !supplierId)
                supplierId = Number(sqlite.prepare('INSERT INTO suppliers (name, phone, address) VALUES (?, ?, ?)').run(value.newSupplier.name, value.newSupplier.phone, value.newSupplier.address).lastInsertRowid);
            const totalMinor = value.lines.reduce((total, line) => total + Math.round(line.quantity * line.unitCost * 100), 0);
            const row = sqlite.prepare('INSERT INTO purchases (invoice_no, supplier_id, purchased_at, total_minor, notes, user_id, created_at) VALUES (?,?,?,?,?,?,?)').run('PENDING', supplierId, value.purchasedAt, totalMinor, value.notes, actor.id, new Date().toISOString());
            const purchaseId = Number(row.lastInsertRowid);
            const invoiceNo = `PUR-${String(purchaseId).padStart(5, '0')}`;
            sqlite.prepare('UPDATE purchases SET invoice_no = ? WHERE id = ?').run(invoiceNo, purchaseId);
            const insertLine = sqlite.prepare('INSERT INTO purchase_lines (purchase_id, raw_material_id, quantity, unit, unit_cost_minor, line_total_minor) VALUES (?,?,?,?,?,?)');
            const updateRaw = sqlite.prepare('UPDATE raw_materials SET avg_cost_minor = ?, stock_quantity = stock_quantity + ? WHERE id = ? AND deleted_at IS NULL');
            const movement = sqlite.prepare('INSERT INTO stock_movements (raw_material_id, movement_type, quantity, unit_cost_minor, reference, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
            for (const line of value.lines) {
                const raw = sqlite.prepare('SELECT stock_quantity AS stock, avg_cost_minor AS avgCost FROM raw_materials WHERE id = ? AND deleted_at IS NULL').get(line.rawMaterialId);
                if (!raw)
                    throw new Error('إحدى المواد الخام المحددة غير موجودة');
                const costMinor = Math.round(line.unitCost * 100);
                const nextAverage = (0, domain_js_1.weightedAverageCost)(raw.stock, raw.avgCost, line.quantity, costMinor);
                updateRaw.run(nextAverage, line.quantity, line.rawMaterialId);
                insertLine.run(purchaseId, line.rawMaterialId, line.quantity, line.unit, costMinor, Math.round(line.quantity * costMinor));
                movement.run(line.rawMaterialId, 'شراء', line.quantity, costMinor, invoiceNo, actor.id, new Date().toISOString());
            }
            if (supplierId)
                sqlite.prepare('UPDATE suppliers SET balance_minor = balance_minor + ? WHERE id = ?').run(totalMinor, supplierId);
            (0, database_js_1.audit)(actor.id, 'حفظ مشتريات وتحديث المخزون', 'purchases', String(purchaseId), { invoiceNo, totalMinor });
            return { id: purchaseId, invoiceNo, total: totalMinor / 100 };
        });
        return action();
    });
    handle('pos:wallets', (event) => {
        requirePermission(event, 'pos');
        return (0, database_js_1.getSqlite)().prepare('SELECT id, name, type FROM wallets WHERE active = 1 AND deleted_at IS NULL ORDER BY id').all();
    });
    handle('pos:pricing', (event) => {
        requirePermission(event, 'pos');
        const rows = (0, database_js_1.getSqlite)().prepare('SELECT key, value FROM settings WHERE key IN (?, ?, ?, ?)').all('taxRate', 'serviceRate', 'currency', 'businessName');
        const values = Object.fromEntries(rows.map(({ key, value }) => [key, value]));
        return { taxRate: Number(values.taxRate ?? 0), serviceRate: Number(values.serviceRate ?? 0), currency: values.currency ?? 'ج.م', businessName: values.businessName ?? 'مطعم الأصالة' };
    });
    handle('pos:checkout', (event, input) => {
        const actor = requirePermission(event, 'pos');
        const value = checkoutInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const action = sqlite.transaction(() => {
            const cairoDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
            const shift = sqlite.prepare("SELECT id FROM shifts WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1").get(actor.id);
            if (!shift)
                throw new Error('افتح وردية قبل بدء البيع');
            const lines = value.lines.map((line) => {
                const item = sqlite.prepare('SELECT id, name, price_minor AS price, cost_minor AS cost, inventory_type AS inventoryType, stock_quantity AS stock FROM items WHERE id = ? AND active = 1 AND deleted_at IS NULL').get(line.itemId);
                if (!item)
                    throw new Error('أحد الأصناف لم يعد متاحاً');
                const addons = line.addonIds.map(id => sqlite.prepare('SELECT id,name,price_minor AS price FROM item_addons WHERE id=? AND item_id=? AND active=1').get(id, item.id));
                if (addons.some(addon => !addon) || addons.length !== line.addonIds.length)
                    throw new Error(`إحدى إضافات الصنف ${item.name} لم تعد متاحة`);
                const selectedAddons = addons;
                if (new Set(line.addonIds).size !== line.addonIds.length)
                    throw new Error(`الإضافة مكررة للصنف ${item.name}`);
                const recipe = item.inventoryType === 'recipe' ? sqlite.prepare('SELECT r.raw_material_id AS id,r.quantity,m.avg_cost_minor AS cost,m.name,m.unit FROM recipes r JOIN raw_materials m ON m.id=r.raw_material_id WHERE r.item_id=?').all(item.id) : [];
                if (item.inventoryType === 'recipe' && !recipe.length)
                    throw new Error(`لا توجد وصفة مسجلة للصنف: ${item.name}`);
                const unitCost = item.inventoryType === 'recipe' ? Math.round(recipe.reduce((sum, ingredient) => sum + ingredient.quantity * ingredient.cost, 0)) : item.cost;
                const unitPrice = item.price + selectedAddons.reduce((sum, addon) => sum + addon.price, 0);
                const lineTotal = Math.round(unitPrice * line.quantity);
                return { ...line, item, addons: selectedAddons, unitPrice, unitCost, recipe, lineTotal };
            });
            const subtotalMinor = lines.reduce((sum, line) => sum + line.lineTotal, 0);
            const maxDiscountPercent = Number(settingValue('maxDiscountPercent') ?? 100);
            const discountOverLimit = value.discount > subtotalMinor / 100 * maxDiscountPercent / 100 + 0.000001;
            if (discountOverLimit) {
                const masterPinHash = settingValue('masterPin');
                if (!(0, domain_js_1.isDiscountApprovalPinValid)(value.managerApprovalPin, masterPinHash, (pin, hash) => bcryptjs_1.default.compareSync(pin, hash)))
                    throw new Error(`يتجاوز الخصم الحد المسموح (${maxDiscountPercent}٪)؛ أدخل الرقم السري الرئيسي لاعتماد الخصم`);
            }
            else
                (0, domain_js_1.assertDiscountWithinLimit)(value.discount, subtotalMinor / 100, maxDiscountPercent);
            const discountMinor = Math.min(subtotalMinor, Math.round(value.discount * 100));
            const settings = Object.fromEntries(sqlite.prepare('SELECT key, value FROM settings WHERE key IN (?, ?)').all('taxRate', 'serviceRate').map((row) => [row.key, Number(row.value)]));
            const totals = (0, domain_js_1.calculateSaleTotals)(lines.map((line) => ({ unitPriceMinor: line.unitPrice, quantity: line.quantity })), discountMinor, Number(settings.serviceRate ?? 0), Number(settings.taxRate ?? 0));
            const { serviceMinor, taxMinor, totalMinor } = totals;
            const payments = value.payments.map((payment) => ({ walletId: payment.walletId, amountMinor: Math.round(payment.amount * 100), payerName: payment.payerName }));
            if (payments.some((payment) => payment.amountMinor <= 0) || payments.reduce((sum, payment) => sum + payment.amountMinor, 0) !== totalMinor)
                throw new Error('مجموع الدفعات يجب أن يساوي إجمالي الفاتورة تماماً');
            for (const payment of payments)
                if (!sqlite.prepare('SELECT id FROM wallets WHERE id = ? AND active = 1 AND deleted_at IS NULL').get(payment.walletId))
                    throw new Error('طريقة دفع غير متاحة');
            const orderNo = Number(sqlite.prepare('SELECT COALESCE(MAX(order_no), 0) AS last FROM orders WHERE order_date = ?').get(cairoDate).last) + 1;
            const createdAt = new Date().toISOString();
            let tableId = null;
            let tableLabel = value.type === 'dine_in' ? value.tableLabel : '';
            if (value.type === 'dine_in' && value.tableId) {
                const tableRecord = sqlite.prepare('SELECT id,name FROM tables WHERE id=? AND active=1').get(value.tableId);
                if (!tableRecord)
                    throw new Error('الطاولة المختارة غير موجودة أو غير مفعّلة');
                tableId = tableRecord.id;
                tableLabel = tableRecord.name;
            }
            else if (value.type === 'dine_in' && tableLabel) {
                const matches = sqlite.prepare('SELECT id,name FROM tables WHERE name=? AND active=1').all(tableLabel);
                if (matches.length > 1)
                    throw new Error('اسم الطاولة مكرر؛ اخترها من قائمة الطاولات');
                if (matches.length === 1)
                    tableId = matches[0].id;
            }
            if (value.type === 'dine_in' && !tableId)
                throw new Error('اختر طاولة مسجلة قبل إتمام طلب الصالة');
            const inserted = sqlite.prepare('INSERT INTO orders (order_date, order_no, type, table_id, table_label, customer_name, notes, subtotal_minor, discount_minor, service_minor, tax_minor, total_minor, status, user_id, shift_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
                .run(cairoDate, orderNo, value.type, tableId, tableLabel, value.customerName, value.notes, subtotalMinor, discountMinor, serviceMinor, taxMinor, totalMinor, 'pending', actor.id, shift.id, createdAt);
            const orderId = Number(inserted.lastInsertRowid);
            const invoiceId = Number(sqlite.prepare('INSERT INTO invoices (invoice_no, order_id, paid_minor, created_at) VALUES (?, ?, ?, ?)').run('PENDING', orderId, totalMinor, createdAt).lastInsertRowid);
            const invoiceNo = `INV-${String(invoiceId).padStart(5, '0')}`;
            sqlite.prepare('UPDATE invoices SET invoice_no = ? WHERE id = ?').run(invoiceNo, invoiceId);
            if (discountOverLimit)
                (0, database_js_1.audit)(actor.id, 'اعتماد خصم يتجاوز الحد', 'invoices', String(invoiceId), { invoiceNo, discountMinor, maxDiscountPercent });
            const addLine = sqlite.prepare('INSERT INTO order_lines (order_id, item_id, item_name, quantity, unit_price_minor, unit_cost_minor, line_total_minor, note, inventory_type_snapshot) VALUES (?,?,?,?,?,?,?,?,?)');
            const addLineAddon = sqlite.prepare('INSERT INTO order_line_addons(order_line_id,addon_id,addon_name,price_minor) VALUES(?,?,?,?)');
            const stockUpdate = sqlite.prepare('UPDATE items SET stock_quantity = stock_quantity - ? WHERE id = ? AND stock_quantity >= ?');
            const rawUpdate = sqlite.prepare('UPDATE raw_materials SET stock_quantity = stock_quantity - ? WHERE id = ? AND stock_quantity >= ?');
            const rawMovement = sqlite.prepare('INSERT INTO stock_movements (raw_material_id, movement_type, quantity, unit_cost_minor, reference, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
            const itemMovement = sqlite.prepare('INSERT INTO stock_movements (item_id, movement_type, quantity, unit_cost_minor, reference, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
            for (const line of lines) {
                const orderLineId = Number(addLine.run(orderId, line.item.id, line.item.name, line.quantity, line.unitPrice, line.unitCost, line.lineTotal, line.note, line.item.inventoryType).lastInsertRowid);
                for (const addon of line.addons)
                    addLineAddon.run(orderLineId, addon.id, addon.name, addon.price);
                if (line.item.inventoryType === 'recipe')
                    (0, inventory_snapshots_js_1.saveRecipeSnapshot)(sqlite, orderLineId, line.recipe.map((ingredient) => ({ rawMaterialId: ingredient.id, materialName: ingredient.name, unit: ingredient.unit, quantityPerItem: ingredient.quantity, unitCostMinor: ingredient.cost })));
                if (line.item.inventoryType === 'stock') {
                    const update = stockUpdate.run(line.quantity, line.item.id, line.quantity);
                    if (update.changes === 0)
                        throw new Error(`الرصيد لا يكفي للصنف: ${line.item.name}`);
                    itemMovement.run(line.item.id, 'بيع', -line.quantity, line.item.cost, invoiceNo, actor.id, createdAt);
                }
                if (line.item.inventoryType === 'recipe') {
                    for (const ingredient of line.recipe) {
                        const amount = ingredient.quantity * line.quantity;
                        const update = rawUpdate.run(amount, ingredient.id, amount);
                        if (update.changes === 0)
                            throw new Error(`الرصيد لا يكفي من المادة الخام: ${ingredient.name}`);
                        rawMovement.run(ingredient.id, 'بيع بالوصفة', -amount, ingredient.cost, invoiceNo, actor.id, createdAt);
                    }
                }
            }
            const pay = sqlite.prepare('INSERT INTO payments (invoice_id, wallet_id, amount_minor, payer_name, created_at) VALUES (?,?,?,?,?)');
            const walletUpdate = sqlite.prepare('UPDATE wallets SET balance_minor = balance_minor + ? WHERE id = ?');
            const walletMovement = sqlite.prepare('INSERT INTO wallet_transactions (wallet_id, transaction_type, amount_minor, reference, user_id, created_at, shift_id) VALUES (?,?,?,?,?,?,?)');
            for (const payment of payments) {
                pay.run(invoiceId, payment.walletId, payment.amountMinor, payment.payerName, createdAt);
                walletUpdate.run(payment.amountMinor, payment.walletId);
                walletMovement.run(payment.walletId, 'تحصيل فاتورة', payment.amountMinor, invoiceNo, actor.id, createdAt, shift.id);
            }
            (0, database_js_1.audit)(actor.id, 'إتمام بيع', 'invoices', String(invoiceId), { invoiceNo, orderNo, totalMinor });
            return { orderId, invoiceId, invoiceNo, orderNo, total: totalMinor / 100, date: cairoDate };
        });
        return action();
    });
    handle('orders:list', (event) => {
        const actor = userFor(event);
        if (!actor.permissions.includes('orders') && !actor.permissions.includes('kitchen'))
            throw new Error('ليس لديك صلاحية لعرض الطلبات');
        const sqlite = (0, database_js_1.getSqlite)();
        const orders = sqlite.prepare(`SELECT o.id, o.order_no AS orderNo, o.order_date AS orderDate, o.type, o.table_label AS tableLabel, o.customer_name AS customerName, o.total_minor / 100.0 AS total, o.discount_minor / 100.0 AS discount, COALESCE((SELECT SUM(r.refund_minor) FROM returns r JOIN invoices ri ON ri.id=r.invoice_id WHERE ri.order_id=o.id),0) / 100.0 AS returned, o.status, o.created_at AS createdAt, u.name AS cashier, i.invoice_no AS invoiceNo FROM orders o JOIN users u ON u.id = o.user_id LEFT JOIN invoices i ON i.order_id = o.id ORDER BY o.id DESC LIMIT 500`).all();
        const getLines = sqlite.prepare(`SELECT l.item_name AS itemName,l.quantity,CASE WHEN EXISTS(SELECT 1 FROM order_line_addons a WHERE a.order_line_id=l.id) THEN 'إضافات: '||(SELECT GROUP_CONCAT(addon_name,'، ') FROM order_line_addons a WHERE a.order_line_id=l.id)||CASE WHEN l.note<>'' THEN ' · '||l.note ELSE '' END ELSE l.note END AS note FROM order_lines l WHERE l.order_id=? ORDER BY l.id`);
        return orders.map(order => ({ ...order, lines: getLines.all(order.id) }));
    });
    handle('orders:set-status', (event, input) => {
        const value = zod_1.z.object({ orderId: zod_1.z.number(), status: zod_1.z.enum(['preparing', 'ready', 'delivered']) }).parse(input);
        const actor = requirePermission(event, value.status === 'delivered' ? 'orders' : 'kitchen');
        const result = (0, database_js_1.getSqlite)().prepare('UPDATE orders SET status = ? WHERE id = ? AND status NOT IN (?, ?)').run(value.status, value.orderId, 'delivered', 'cancelled');
        if (!result.changes)
            throw new Error('الطلب غير موجود أو أُغلق بالفعل');
        (0, database_js_1.audit)(actor.id, `تحديث حالة الطلب إلى ${value.status}`, 'orders', String(value.orderId));
    });
    handle('shifts:current', (event) => {
        const actor = requirePermission(event, 'shifts');
        return (0, database_js_1.getSqlite)().prepare("SELECT id, opening_cash / 100.0 AS openingCash, opened_at AS openedAt FROM shifts WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1").get(actor.id) ?? null;
    });
    handle('shifts:list', (event) => {
        const actor = requirePermission(event, 'shifts');
        const allUsers = actor.permissions.includes('users') || actor.permissions.includes('settings');
        const sqlite = (0, database_js_1.getSqlite)();
        const shifts = sqlite.prepare('SELECT s.id,s.user_id AS userId,u.name AS userName,s.opening_cash AS openingCash,s.closing_cash AS closingCash,s.opened_at AS openedAt,s.closed_at AS closedAt,s.status FROM shifts s JOIN users u ON u.id=s.user_id WHERE (?=1 OR s.user_id=?) ORDER BY s.id DESC LIMIT 200').all(allUsers ? 1 : 0, actor.id);
        return shifts.map((shift) => {
            const cashSales = sqlite.prepare("SELECT COALESCE(SUM(p.amount_minor),0) AS total FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN orders o ON o.id=i.order_id JOIN wallets w ON w.id=p.wallet_id WHERE o.shift_id=? AND w.type='cash'").get(shift.id).total;
            const cashMovements = sqlite.prepare("SELECT COALESCE(SUM(wt.amount_minor),0) AS total FROM wallet_transactions wt JOIN wallets w ON w.id=wt.wallet_id WHERE wt.shift_id=? AND w.type='cash' AND wt.transaction_type<>'تحصيل فاتورة'").get(shift.id).total;
            const expectedCash = shift.openingCash + cashSales + cashMovements;
            return { id: shift.id, userName: shift.userName, openingCash: shift.openingCash / 100, expectedCash: expectedCash / 100, countedCash: shift.closingCash === null ? null : shift.closingCash / 100, difference: shift.closingCash === null ? null : (shift.closingCash - expectedCash) / 100, openedAt: shift.openedAt, closedAt: shift.closedAt, status: shift.status };
        });
    });
    handle('shifts:open', (event, input) => {
        const actor = requirePermission(event, 'shifts');
        const value = zod_1.z.object({ openingCash: zod_1.z.number().min(0) }).parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const action = sqlite.transaction(() => {
            if (sqlite.prepare("SELECT id FROM shifts WHERE user_id = ? AND status = 'open'").get(actor.id))
                throw new Error('لديك وردية مفتوحة بالفعل');
            const now = new Date().toISOString();
            const result = sqlite.prepare('INSERT INTO shifts (user_id, opening_cash, opened_at, status) VALUES (?,?,?,?)').run(actor.id, Math.round(value.openingCash * 100), now, 'open');
            (0, database_js_1.audit)(actor.id, 'فتح وردية', 'shifts', String(result.lastInsertRowid));
            return { id: Number(result.lastInsertRowid), openingCash: value.openingCash, openedAt: now };
        });
        return action();
    });
    handle('shifts:close', (event, input) => {
        const actor = requirePermission(event, 'shifts');
        const value = shiftCloseInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const action = sqlite.transaction(() => {
            const pending = sqlite.prepare("SELECT COUNT(*) AS count FROM orders WHERE shift_id = ? AND status IN ('pending','preparing','ready')").get(value.shiftId).count;
            if (pending > 0)
                throw new Error(`لا يمكن إغلاق الوردية: يوجد ${pending} طلب لم يتم تسليمه`);
            const shift = sqlite.prepare("SELECT opening_cash AS openingCash FROM shifts WHERE id = ? AND user_id = ? AND status = 'open'").get(value.shiftId, actor.id);
            if (!shift)
                throw new Error('الوردية غير مفتوحة');
            const cashSales = sqlite.prepare("SELECT COALESCE(SUM(p.amount_minor),0) AS total FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN orders o ON o.id=i.order_id JOIN wallets w ON w.id=p.wallet_id WHERE o.shift_id=? AND w.type='cash'").get(value.shiftId).total;
            const cashMovements = sqlite.prepare("SELECT COALESCE(SUM(wt.amount_minor),0) AS total FROM wallet_transactions wt JOIN wallets w ON w.id=wt.wallet_id WHERE wt.shift_id=? AND w.type='cash' AND wt.transaction_type<>'تحصيل فاتورة'").get(value.shiftId).total;
            const expectedCash = shift.openingCash + cashSales + cashMovements;
            const counted = Math.round(value.countedCash * 100);
            sqlite.prepare("UPDATE shifts SET closing_cash = ?, closed_at = ?, status = 'closed' WHERE id = ?").run(counted, new Date().toISOString(), value.shiftId);
            (0, database_js_1.audit)(actor.id, 'إغلاق وردية', 'shifts', String(value.shiftId), { expectedCash, counted, difference: counted - expectedCash });
            return { expectedCash: expectedCash / 100, countedCash: counted / 100, difference: (counted - expectedCash) / 100 };
        });
        return action();
    });
    handle('floor:list', (event) => {
        const actor = userFor(event);
        if (!actor.permissions.includes('tables') && !actor.permissions.includes('pos'))
            throw new Error('ليس لديك صلاحية لعرض الطاولات');
        return (0, database_js_1.getSqlite)().prepare(`SELECT h.id AS hallId, h.name AS hallName, t.id AS tableId, t.name AS tableName, t.seats, t.position_x AS x, t.position_y AS y,
      CASE WHEN EXISTS (SELECT 1 FROM orders o WHERE (o.table_id=t.id OR (o.table_id IS NULL AND o.table_label=t.name AND (SELECT COUNT(*) FROM tables same_name WHERE same_name.name=t.name)=1)) AND o.status IN ('pending','preparing','ready')) THEN 'occupied'
           WHEN EXISTS (SELECT 1 FROM reservations r WHERE r.table_id = t.id AND r.status = 'confirmed' AND date(r.reserved_at) = date('now','localtime')) THEN 'reserved'
           ELSE 'free' END AS status
      FROM halls h JOIN tables t ON t.hall_id = h.id WHERE h.active = 1 AND t.active = 1 ORDER BY h.sort_order, t.id`).all();
    });
    handle('tables:save', (event, input) => {
        const actor = requirePermission(event, 'tables');
        const value = zod_1.z.object({ id: zod_1.z.number().optional(), hallId: zod_1.z.number(), name: zod_1.z.string().trim().min(1).max(60), seats: zod_1.z.number().int().min(1).max(100), x: zod_1.z.number().min(0).max(1000), y: zod_1.z.number().min(0).max(1000) }).parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const tableId = sqlite.transaction(() => {
            const duplicate = sqlite.prepare('SELECT id FROM tables WHERE name=? AND active=1 AND (? IS NULL OR id<>?)').get(value.name, value.id ?? null, value.id ?? null);
            if (duplicate)
                throw new Error('اسم الطاولة مستخدم بالفعل؛ اجعل أسماء الطاولات فريدة بين الصالات');
            let id;
            if (value.id) {
                const previous = sqlite.prepare('SELECT id,name FROM tables WHERE id=? AND active=1').get(value.id);
                if (!previous)
                    throw new Error('الطاولة غير موجودة أو غير مفعّلة');
                sqlite.prepare('UPDATE tables SET hall_id=?,name=?,seats=?,position_x=?,position_y=? WHERE id=?').run(value.hallId, value.name, value.seats, value.x, value.y, value.id);
                if (previous.name !== value.name)
                    sqlite.prepare(`UPDATE orders SET table_label=? WHERE type='dine_in' AND status IN ('pending','preparing','ready') AND (table_id=? OR (table_id IS NULL AND table_label=?))`).run(value.name, value.id, previous.name);
                id = value.id;
            }
            else
                id = Number(sqlite.prepare('INSERT INTO tables (hall_id,name,seats,position_x,position_y) VALUES (?,?,?,?,?)').run(value.hallId, value.name, value.seats, value.x, value.y).lastInsertRowid);
            (0, database_js_1.audit)(actor.id, value.id ? 'تعديل طاولة' : 'إضافة طاولة', 'tables', String(id));
            return id;
        })();
        return { ...value, id: tableId };
    });
    handle('tables:move', (event, input) => {
        const actor = requirePermission(event, 'tables');
        const value = zod_1.z.object({ id: zod_1.z.number(), x: zod_1.z.number().min(0).max(1000), y: zod_1.z.number().min(0).max(1000) }).parse(input);
        (0, database_js_1.getSqlite)().prepare('UPDATE tables SET position_x = ?, position_y = ? WHERE id = ?').run(value.x, value.y, value.id);
        (0, database_js_1.audit)(actor.id, 'نقل طاولة على المخطط', 'tables', String(value.id));
    });
    handle('tables:transfer-orders', (event, input) => {
        const actor = requirePermission(event, 'tables');
        const value = zod_1.z.object({ fromTableId: zod_1.z.number().int().positive(), toTableId: zod_1.z.number().int().positive() }).parse(input);
        return (0, table_operations_js_1.transferActiveTableOrders)((0, database_js_1.getSqlite)(), value.fromTableId, value.toTableId, actor.id, (userId, action, entity, entityId, details) => (0, database_js_1.audit)(userId, action, entity, entityId, details));
    });
    handle('reservations:list', (event) => {
        requirePermission(event, 'reservations');
        return (0, database_js_1.getSqlite)().prepare(`SELECT r.id, r.customer_name AS customerName, r.phone, r.guest_count AS guestCount, r.reserved_at AS reservedAt, r.status, r.notes, r.table_id AS tableId, t.name AS tableName FROM reservations r LEFT JOIN tables t ON t.id = r.table_id ORDER BY r.reserved_at DESC LIMIT 300`).all();
    });
    handle('reservations:save', (event, input) => {
        const actor = requirePermission(event, 'reservations');
        const value = reservationInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const id = value.id ? (sqlite.prepare('UPDATE reservations SET customer_name=?, phone=?, guest_count=?, reserved_at=?, table_id=?, notes=?, status=? WHERE id=?').run(value.customerName, value.phone, value.guestCount, value.reservedAt, value.tableId, value.notes, value.status, value.id), value.id) : Number(sqlite.prepare('INSERT INTO reservations (customer_name, phone, guest_count, reserved_at, table_id, notes, status, created_at) VALUES (?,?,?,?,?,?,?,?)').run(value.customerName, value.phone, value.guestCount, value.reservedAt, value.tableId, value.notes, value.status, new Date().toISOString()).lastInsertRowid);
        (0, database_js_1.audit)(actor.id, value.id ? 'تعديل حجز' : 'إضافة حجز', 'reservations', String(id));
        return { ...value, id };
    });
    handle('customers:list', (event) => {
        requirePermission(event, 'customers');
        return (0, database_js_1.getSqlite)().prepare(`SELECT id, name, phone, address, loyalty_points AS loyaltyPoints, balance_minor / 100.0 AS balance FROM customers WHERE deleted_at IS NULL ORDER BY name LIMIT 1000`).all();
    });
    handle('customers:import', (event, input) => {
        const actor = requirePermission(event, 'customers');
        const rows = contactImportInput.parse(input);
        const seen = new Set();
        for (const row of rows) {
            if (row.phone.length < 5)
                throw new Error(`رقم هاتف غير صالح للعميل: ${row.name}`);
            const key = row.phone.toLocaleLowerCase('en');
            if (seen.has(key))
                throw new Error(`رقم الهاتف مكرر داخل الملف: ${row.phone}`);
            seen.add(key);
        }
        return (0, contact_import_js_1.importCustomers)((0, database_js_1.getSqlite)(), rows, actor.id, (userId, details) => (0, database_js_1.audit)(userId, 'استيراد عملاء من Excel', 'customers', null, details));
    });
    handle('customers:save', (event, input) => {
        const actor = requirePermission(event, 'customers');
        const value = customerInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const id = value.id ? (sqlite.prepare('UPDATE customers SET name=?, phone=?, address=? WHERE id=? AND deleted_at IS NULL').run(value.name, value.phone, value.address, value.id), value.id) : Number(sqlite.prepare('INSERT INTO customers (name, phone, address) VALUES (?,?,?)').run(value.name, value.phone, value.address).lastInsertRowid);
        (0, database_js_1.audit)(actor.id, value.id ? 'تعديل عميل' : 'إضافة عميل', 'customers', String(id));
        return { ...value, id };
    });
    handle('couriers:list', (event) => {
        requirePermission(event, 'delivery');
        return (0, database_js_1.getSqlite)().prepare(`SELECT id, name, phone, vehicle, status, cash_due_minor / 100.0 AS cashDue FROM couriers WHERE active = 1 ORDER BY name`).all();
    });
    handle('couriers:save', (event, input) => {
        const actor = requirePermission(event, 'delivery');
        const value = courierInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const id = value.id ? (sqlite.prepare('UPDATE couriers SET name=?, phone=?, vehicle=?, status=? WHERE id=?').run(value.name, value.phone, value.vehicle, value.status, value.id), value.id) : Number(sqlite.prepare('INSERT INTO couriers (name, phone, vehicle, status) VALUES (?,?,?,?)').run(value.name, value.phone, value.vehicle, value.status).lastInsertRowid);
        (0, database_js_1.audit)(actor.id, value.id ? 'تعديل طيار' : 'إضافة طيار', 'couriers', String(id));
        return { ...value, id };
    });
    handle('delivery:list', (event) => {
        requirePermission(event, 'delivery');
        return (0, database_js_1.getSqlite)().prepare(`SELECT d.id, o.id AS orderId, COALESCE(d.address,'') AS address, COALESCE(d.delivery_fee_minor,0) / 100.0 AS fee, COALESCE(d.status,'waiting') AS status, d.assigned_at AS assignedAt, o.order_no AS orderNo, o.customer_name AS customerName, o.total_minor / 100.0 AS total, i.invoice_no AS invoiceNo, c.id AS courierId, c.name AS courierName, c.phone AS courierPhone FROM orders o LEFT JOIN deliveries d ON d.order_id = o.id LEFT JOIN invoices i ON i.order_id = o.id LEFT JOIN couriers c ON c.id = d.courier_id WHERE o.type = 'delivery' AND o.status NOT IN ('delivered','cancelled') ORDER BY o.id DESC LIMIT 300`).all();
    });
    handle('delivery:assign', (event, input) => {
        const actor = requirePermission(event, 'delivery');
        const value = deliveryAssignInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const action = sqlite.transaction(() => {
            if (!sqlite.prepare("SELECT id FROM orders WHERE id = ? AND type = 'delivery' AND status NOT IN ('delivered','cancelled')").get(value.orderId))
                throw new Error('الطلب ليس طلب دليفري مفتوحاً');
            if (!sqlite.prepare("SELECT id FROM couriers WHERE id = ? AND active = 1 AND status != 'inactive'").get(value.courierId))
                throw new Error('الطيار غير متاح');
            const prior = sqlite.prepare('SELECT courier_id AS courierId FROM deliveries WHERE order_id = ?').get(value.orderId);
            const result = sqlite.prepare(`INSERT INTO deliveries (order_id,courier_id,address,delivery_fee_minor,status,assigned_at) VALUES (?,?,?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET courier_id=excluded.courier_id,address=excluded.address,delivery_fee_minor=excluded.delivery_fee_minor,status='assigned',assigned_at=excluded.assigned_at`).run(value.orderId, value.courierId, value.address, Math.round(value.fee * 100), 'assigned', new Date().toISOString());
            if (prior?.courierId && prior.courierId !== value.courierId)
                sqlite.prepare("UPDATE couriers SET status = 'available' WHERE id = ? AND status = 'busy'").run(prior.courierId);
            sqlite.prepare("UPDATE couriers SET status = 'busy' WHERE id = ?").run(value.courierId);
            (0, database_js_1.audit)(actor.id, 'إسناد طلب دليفري', 'deliveries', String(result.lastInsertRowid || value.orderId));
        });
        action();
    });
    handle('delivery:set-status', (event, input) => {
        const actor = requirePermission(event, 'delivery');
        const value = zod_1.z.object({ deliveryId: zod_1.z.number(), status: zod_1.z.enum(['on_way', 'delivered']) }).parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const action = sqlite.transaction(() => {
            const delivery = sqlite.prepare('SELECT courier_id AS courierId, order_id AS orderId FROM deliveries WHERE id = ?').get(value.deliveryId);
            if (!delivery)
                throw new Error('سجل التوصيل غير موجود');
            if (value.status === 'delivered') {
                sqlite.prepare('UPDATE deliveries SET status = ?, delivered_at = ? WHERE id = ?').run(value.status, new Date().toISOString(), value.deliveryId);
                sqlite.prepare("UPDATE couriers SET status = 'available' WHERE id = ?").run(delivery.courierId);
                sqlite.prepare("UPDATE orders SET status = 'delivered' WHERE id = ?").run(delivery.orderId);
            }
            else
                sqlite.prepare('UPDATE deliveries SET status = ? WHERE id = ?').run(value.status, value.deliveryId);
            (0, database_js_1.audit)(actor.id, `تحديث حالة التوصيل إلى ${value.status}`, 'deliveries', String(value.deliveryId));
        });
        action();
    });
    handle('wallets:list', (event) => {
        requirePermission(event, 'wallets');
        return (0, database_js_1.getSqlite)().prepare('SELECT id, name, type, account_number AS accountNumber, balance_minor / 100.0 AS balance, active FROM wallets WHERE deleted_at IS NULL ORDER BY id').all();
    });
    handle('wallets:save', (event, input) => {
        const actor = requirePermission(event, 'wallets');
        const value = walletInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const action = sqlite.transaction(() => {
            const id = value.id ? (sqlite.prepare('UPDATE wallets SET name=?, type=?, account_number=?, active=? WHERE id=?').run(value.name, value.type, value.accountNumber, value.active ? 1 : 0, value.id), value.id) : Number(sqlite.prepare('INSERT INTO wallets (name, type, account_number, balance_minor, active) VALUES (?,?,?,?,?)').run(value.name, value.type, value.accountNumber, Math.round(value.openingBalance * 100), value.active ? 1 : 0).lastInsertRowid);
            if (!value.id && value.openingBalance > 0)
                sqlite.prepare('INSERT INTO wallet_transactions (wallet_id, transaction_type, amount_minor, reference, user_id, created_at) VALUES (?,?,?,?,?,?)').run(id, 'رصيد افتتاحي', Math.round(value.openingBalance * 100), 'إضافة محفظة', actor.id, new Date().toISOString());
            (0, database_js_1.audit)(actor.id, value.id ? 'تعديل محفظة' : 'إضافة محفظة', 'wallets', String(id));
            return id;
        });
        return action();
    });
    handle('wallets:move', (event, input) => {
        const actor = requirePermission(event, 'wallets');
        const value = walletMoveInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const action = sqlite.transaction(() => {
            const amount = Math.round(value.amount * 100);
            const wallet = sqlite.prepare('SELECT balance_minor AS balance FROM wallets WHERE id = ? AND active = 1').get(value.walletId);
            if (!wallet)
                throw new Error('المحفظة غير موجودة أو غير مفعلة');
            if (value.type === 'withdraw' && wallet.balance < amount)
                throw new Error('رصيد المحفظة لا يكفي للسحب');
            const signed = value.type === 'deposit' ? amount : -amount;
            sqlite.prepare('UPDATE wallets SET balance_minor = balance_minor + ? WHERE id = ?').run(signed, value.walletId);
            const shiftId = sqlite.prepare("SELECT id FROM shifts WHERE user_id=? AND status='open' ORDER BY id DESC LIMIT 1").get(actor.id)?.id ?? null;
            sqlite.prepare('INSERT INTO wallet_transactions (wallet_id, transaction_type, amount_minor, reference, user_id, created_at, shift_id) VALUES (?,?,?,?,?,?,?)').run(value.walletId, value.type === 'deposit' ? 'إيداع' : 'سحب', signed, value.note, actor.id, new Date().toISOString(), shiftId);
            (0, database_js_1.audit)(actor.id, value.type === 'deposit' ? 'إيداع في محفظة' : 'سحب من محفظة', 'wallets', String(value.walletId), { amount, note: value.note });
        });
        action();
    });
    handle('expenses:list', (event) => {
        requirePermission(event, 'expenses');
        return (0, database_js_1.getSqlite)().prepare('SELECT e.id, e.category, e.description, e.amount_minor / 100.0 AS amount, e.created_at AS createdAt, w.name AS walletName, u.name AS userName FROM expenses e JOIN wallets w ON w.id = e.wallet_id JOIN users u ON u.id = e.user_id ORDER BY e.id DESC LIMIT 500').all();
    });
    handle('expenses:save', (event, input) => {
        const actor = requirePermission(event, 'expenses');
        const value = expenseInput.parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const action = sqlite.transaction(() => {
            const amount = Math.round(value.amount * 100);
            const wallet = sqlite.prepare('SELECT balance_minor FROM wallets WHERE id = ? AND active = 1').get(value.walletId);
            if (!wallet)
                throw new Error('محفظة الصرف غير متاحة');
            if (wallet.balance_minor < amount)
                throw new Error('رصيد المحفظة لا يكفي للصرف');
            const id = Number(sqlite.prepare('INSERT INTO expenses (category, description, amount_minor, wallet_id, user_id, created_at) VALUES (?,?,?,?,?,?)').run(value.category, value.description, amount, value.walletId, actor.id, new Date().toISOString()).lastInsertRowid);
            sqlite.prepare('UPDATE wallets SET balance_minor = balance_minor - ? WHERE id = ?').run(amount, value.walletId);
            const shiftId = sqlite.prepare("SELECT id FROM shifts WHERE user_id=? AND status='open' ORDER BY id DESC LIMIT 1").get(actor.id)?.id ?? null;
            sqlite.prepare('INSERT INTO wallet_transactions (wallet_id, transaction_type, amount_minor, reference, user_id, created_at, shift_id) VALUES (?,?,?,?,?,?,?)').run(value.walletId, 'مصروف', -amount, value.description, actor.id, new Date().toISOString(), shiftId);
            (0, database_js_1.audit)(actor.id, 'إضافة مصروف', 'expenses', String(id), { amount, category: value.category });
            return id;
        });
        return action();
    });
    handle('invoices:list', (event) => {
        requirePermission(event, 'invoices');
        return (0, database_js_1.getSqlite)().prepare(`SELECT i.id, i.invoice_no AS invoiceNo, o.order_no AS orderNo, o.order_date AS orderDate, o.type, o.customer_name AS customerName, o.table_label AS tableLabel, i.paid_minor / 100.0 AS total, o.discount_minor / 100.0 AS discount, u.name AS cashier, i.created_at AS createdAt, (SELECT COALESCE(SUM(r.refund_minor),0) FROM returns r WHERE r.invoice_id=i.id) / 100.0 AS returned FROM invoices i JOIN orders o ON o.id=i.order_id JOIN users u ON u.id=o.user_id ORDER BY i.id DESC LIMIT 1000`).all();
    });
    handle('invoices:detail', (event, input) => {
        requirePermission(event, 'invoices');
        const { invoiceId } = zod_1.z.object({ invoiceId: zod_1.z.number() }).parse(input);
        const sqlite = (0, database_js_1.getSqlite)();
        const invoice = sqlite.prepare(`SELECT i.id, i.invoice_no AS invoiceNo, i.paid_minor / 100.0 AS total, o.order_no AS orderNo, o.type, o.customer_name AS customerName, o.table_label AS tableLabel, o.created_at AS createdAt, u.name AS cashier FROM invoices i JOIN orders o ON o.id=i.order_id JOIN users u ON u.id=o.user_id WHERE i.id=?`).get(invoiceId);
        if (!invoice)
            throw new Error('الفاتورة غير موجودة');
        const lines = sqlite.prepare(`SELECT l.id,l.item_name AS itemName,l.quantity,l.unit_price_minor/100.0 AS unitPrice,l.line_total_minor/100.0 AS lineTotal,CASE WHEN EXISTS(SELECT 1 FROM order_line_addons a WHERE a.order_line_id=l.id) THEN 'إضافات: '||(SELECT GROUP_CONCAT(addon_name||' (+'||printf('%.2f',price_minor/100.0)||')','، ') FROM order_line_addons a WHERE a.order_line_id=l.id)||CASE WHEN l.note<>'' THEN ' · '||l.note ELSE '' END ELSE l.note END AS note FROM order_lines l WHERE l.order_id=(SELECT order_id FROM invoices WHERE id=?)`).all(invoiceId);
        return { invoice, lines };
    });
    handle('returns:list', (event) => {
        requirePermission(event, 'returns');
        return (0, database_js_1.getSqlite)().prepare(`SELECT r.id, i.invoice_no AS invoiceNo, r.return_type AS returnType, r.refund_minor / 100.0 AS refund, r.reason, r.created_at AS createdAt, u.name AS userName, w.name AS walletName FROM returns r JOIN invoices i ON i.id=r.invoice_id JOIN users u ON u.id=r.user_id JOIN wallets w ON w.id=r.wallet_id ORDER BY r.id DESC LIMIT 500`).all();
    });
    handle('returns:save', (event, input) => {
        const actor = requirePermission(event, 'returns');
        const value = returnInput.parse(input);
        if (new Set(value.lines.map((line) => line.orderLineId)).size !== value.lines.length)
            throw new Error('لا تكرر بند الصنف نفسه في عملية المرتجع');
        const sqlite = (0, database_js_1.getSqlite)();
        const action = sqlite.transaction(() => {
            const invoice = sqlite.prepare('SELECT i.id, i.order_id AS orderId, i.paid_minor AS paid, o.subtotal_minor AS subtotal FROM invoices i JOIN orders o ON o.id=i.order_id WHERE i.id=?').get(value.invoiceId);
            if (!invoice)
                throw new Error('الفاتورة غير موجودة');
            const previousRefund = sqlite.prepare('SELECT COALESCE(SUM(refund_minor),0) AS amount FROM returns WHERE invoice_id=?').get(value.invoiceId).amount;
            const wallet = sqlite.prepare('SELECT balance_minor AS balance FROM wallets WHERE id=? AND active=1').get(value.walletId);
            if (!wallet)
                throw new Error('محفظة رد المبلغ غير متاحة');
            const details = [];
            let rawAmount = 0;
            for (const line of value.lines) {
                const sold = sqlite.prepare('SELECT id, item_id AS itemId, item_name AS itemName, quantity AS sold, unit_price_minor AS price, unit_cost_minor AS unitCost, COALESCE(ol.inventory_type_snapshot,i.inventory_type) AS inventoryType FROM order_lines ol JOIN items i ON i.id=ol.item_id WHERE ol.id=? AND ol.order_id=?').get(line.orderLineId, invoice.orderId);
                if (!sold)
                    throw new Error('أحد بنود الفاتورة غير موجود');
                const already = sqlite.prepare('SELECT COALESCE(SUM(rl.quantity),0) AS quantity FROM return_lines rl JOIN returns r ON r.id=rl.return_id WHERE rl.order_line_id=?').get(line.orderLineId).quantity;
                if (line.quantity > sold.sold - already + 0.000001)
                    throw new Error(`كمية المرتجع أكبر من المبيع للصنف ${sold.itemName}`);
                const amount = Math.round(line.quantity * sold.price);
                rawAmount += amount;
                details.push({ orderLineId: line.orderLineId, quantity: line.quantity, amount, itemId: sold.itemId, itemName: sold.itemName, inventoryType: sold.inventoryType, unitCost: sold.unitCost });
            }
            const requestedQty = new Map(value.lines.map((line) => [line.orderLineId, line.quantity]));
            const allLines = sqlite.prepare('SELECT id, quantity FROM order_lines WHERE order_id=?').all(invoice.orderId);
            const fullReturn = allLines.every((line) => {
                const already = sqlite.prepare('SELECT COALESCE(SUM(rl.quantity),0) AS quantity FROM return_lines rl JOIN returns r ON r.id=rl.return_id WHERE rl.order_line_id=?').get(line.id).quantity;
                return already + (requestedQty.get(line.id) ?? 0) >= line.quantity - 0.000001;
            });
            const cappedTotal = Math.max(0, invoice.paid - previousRefund);
            const refund = fullReturn ? cappedTotal : Math.min(cappedTotal, (0, domain_js_1.proratedRefundMinor)(rawAmount, 1, invoice.paid, invoice.subtotal));
            if (refund <= 0)
                throw new Error('لا يوجد مبلغ متاح للرد لهذه الفاتورة');
            if (wallet.balance < refund)
                throw new Error('رصيد المحفظة لا يكفي لرد هذا المبلغ');
            const returnId = Number(sqlite.prepare('INSERT INTO returns (invoice_id,wallet_id,return_type,refund_minor,reason,user_id,created_at) VALUES (?,?,?,?,?,?,?)').run(invoice.id, value.walletId, fullReturn ? 'full' : 'partial', refund, value.reason, actor.id, new Date().toISOString()).lastInsertRowid);
            const addLine = sqlite.prepare('INSERT INTO return_lines (return_id,order_line_id,quantity,amount_minor) VALUES (?,?,?,?)');
            const rawUpdate = sqlite.prepare('UPDATE raw_materials SET stock_quantity=stock_quantity+? WHERE id=?');
            const movement = sqlite.prepare('INSERT INTO stock_movements (raw_material_id,item_id,movement_type,quantity,unit_cost_minor,reference,user_id,created_at) VALUES (?,?,?,?,?,?,?,?)');
            for (const line of details) {
                addLine.run(returnId, line.orderLineId, line.quantity, line.amount);
                if (line.inventoryType === 'stock') {
                    sqlite.prepare('UPDATE items SET stock_quantity=stock_quantity+? WHERE id=?').run(line.quantity, line.itemId);
                    movement.run(null, line.itemId, 'مرتجع', line.quantity, line.unitCost, `RET-${returnId}`, actor.id, new Date().toISOString());
                }
                if (line.inventoryType === 'recipe') {
                    const snapshot = (0, inventory_snapshots_js_1.loadRecipeSnapshot)(sqlite, line.orderLineId);
                    // Existing invoices from before this migration have no sale-time snapshot; use their retained recipe as a compatibility fallback.
                    const components = snapshot.length ? snapshot : sqlite.prepare('SELECT r.raw_material_id AS rawMaterialId,m.name AS materialName,m.unit,r.quantity AS quantityPerItem,m.avg_cost_minor AS unitCostMinor FROM recipes r JOIN raw_materials m ON m.id=r.raw_material_id WHERE r.item_id=?').all(line.itemId);
                    for (const material of components) {
                        if (material.rawMaterialId === null)
                            continue;
                        const quantity = material.quantityPerItem * line.quantity;
                        rawUpdate.run(quantity, material.rawMaterialId);
                        movement.run(material.rawMaterialId, null, 'مرتجع وصفة', quantity, material.unitCostMinor, `RET-${returnId}`, actor.id, new Date().toISOString());
                    }
                }
            }
            sqlite.prepare('UPDATE wallets SET balance_minor=balance_minor-? WHERE id=?').run(refund, value.walletId);
            const shiftId = sqlite.prepare("SELECT id FROM shifts WHERE user_id=? AND status='open' ORDER BY id DESC LIMIT 1").get(actor.id)?.id ?? null;
            sqlite.prepare('INSERT INTO wallet_transactions (wallet_id,transaction_type,amount_minor,reference,user_id,created_at,shift_id) VALUES (?,?,?,?,?,?,?)').run(value.walletId, 'رد فاتورة', -refund, `RET-${returnId}`, actor.id, new Date().toISOString(), shiftId);
            (0, database_js_1.audit)(actor.id, 'تسجيل مرتجع', 'returns', String(returnId), { invoiceId: invoice.id, refund, reason: value.reason });
            return { id: returnId, refund: refund / 100, returnType: fullReturn ? 'full' : 'partial' };
        });
        return action();
    });
    handle('reports:summary', (event, input) => {
        requirePermission(event, 'reports');
        const value = zod_1.z.object({ from: zod_1.z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: zod_1.z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(input);
        if (value.from > value.to)
            throw new Error('تاريخ البداية يجب ألا يتجاوز تاريخ النهاية');
        const sqlite = (0, database_js_1.getSqlite)();
        const sales = sqlite.prepare("SELECT COALESCE(SUM(i.paid_minor),0) AS amount, COUNT(i.id) AS count, COALESCE(SUM(o.discount_minor),0) AS discount, COALESCE(SUM(o.tax_minor+o.service_minor),0) AS taxes, COALESCE(SUM(o.total_minor),0) AS total FROM invoices i JOIN orders o ON o.id=i.order_id WHERE o.order_date BETWEEN ? AND ? AND o.status<>'cancelled'").get(value.from, value.to);
        const refunds = sqlite.prepare('SELECT COALESCE(SUM(refund_minor),0) AS amount FROM returns WHERE date(created_at) BETWEEN ? AND ?').get(value.from, value.to).amount;
        const expensesTotal = sqlite.prepare('SELECT COALESCE(SUM(amount_minor),0) AS amount FROM expenses WHERE date(created_at) BETWEEN ? AND ?').get(value.from, value.to).amount;
        const cost = sqlite.prepare("SELECT CAST(ROUND(COALESCE(SUM(ol.unit_cost_minor*ol.quantity),0)) AS INTEGER) AS amount FROM order_lines ol JOIN orders o ON o.id=ol.order_id WHERE o.order_date BETWEEN ? AND ? AND o.status<>'cancelled'").get(value.from, value.to).amount;
        const returnedCost = sqlite.prepare("SELECT CAST(ROUND(COALESCE(SUM(ol.unit_cost_minor*rl.quantity),0)) AS INTEGER) AS amount FROM return_lines rl JOIN returns r ON r.id=rl.return_id JOIN order_lines ol ON ol.id=rl.order_line_id WHERE date(r.created_at) BETWEEN ? AND ?").get(value.from, value.to).amount;
        const byType = sqlite.prepare("SELECT type, COUNT(*) AS count, SUM(total_minor)/100.0 AS total FROM orders WHERE order_date BETWEEN ? AND ? AND status<>'cancelled' GROUP BY type ORDER BY total DESC").all(value.from, value.to);
        const byPayment = sqlite.prepare('SELECT w.name AS name, SUM(p.amount_minor)/100.0 AS total, COUNT(p.id) AS count FROM payments p JOIN wallets w ON w.id=p.wallet_id JOIN invoices i ON i.id=p.invoice_id JOIN orders o ON o.id=i.order_id WHERE o.order_date BETWEEN ? AND ? GROUP BY w.id ORDER BY total DESC').all(value.from, value.to);
        const topItems = sqlite.prepare("SELECT ol.item_name AS name, SUM(ol.quantity) AS quantity, SUM(ol.line_total_minor)/100.0 AS total FROM order_lines ol JOIN orders o ON o.id=ol.order_id WHERE o.order_date BETWEEN ? AND ? AND o.status<>'cancelled' GROUP BY ol.item_id ORDER BY total DESC LIMIT 10").all(value.from, value.to);
        const net = (0, domain_js_1.calculateNetProfitMinor)({ salesMinor: sales.amount, refundsMinor: refunds, taxAndServiceMinor: sales.taxes, costOfGoodsMinor: cost, returnedCostMinor: returnedCost, expensesMinor: expensesTotal });
        return { from: value.from, to: value.to, sales: sales.amount / 100, orders: sales.count, average: sales.count ? sales.amount / 100 / sales.count : 0, discounts: sales.discount / 100, returns: refunds / 100, expenses: expensesTotal / 100, netProfit: net / 100, byType, byPayment, topItems };
    });
}
const APP_URL = 'app://local/';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon' };
let backend = null;
let lan = null;
let ownerControl = null;
/**
 * The POS interface (web/) and its local API. The PC window reaches it under app://local/; phones and other
 * devices on the restaurant Wi-Fi reach the very same thing over http when "الدخول من الموبايل" is on
 * (remote = true: nothing but the login screen until a staff member signs in — see LocalBackend.remoteRefusal).
 */
async function serveApp(request, remote) {
    const webRoot = (0, node_path_1.join)(electron_1.app.getAppPath(), 'web');
    const url = new URL(request.url);
    if (url.host !== 'local')
        return new Response('Not found', { status: 404 });
    const pathname = decodeURIComponent(url.pathname);
    const json = (status, body, headers = {}) => new Response(JSON.stringify(body ?? null), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
    if (pathname.startsWith('/api/')) {
        try {
            const result = await backend.handle({ method: request.method, path: pathname.slice(4), query: url.searchParams, headers: request.headers, json: () => request.json(), formData: () => request.formData(), remote: !!remote, ip: remote?.ip });
            if (result.status >= 300 && result.status < 400 && result.headers?.Location) {
                return remote ? new Response(null, { status: result.status, headers: { Location: result.headers.Location } }) : Response.redirect(new URL(result.headers.Location, APP_URL).toString(), result.status);
            }
            return json(result.status, result.body, result.headers);
        }
        catch (error) {
            console.error('local api error', pathname, error);
            return json(500, { message: error instanceof Error ? error.message : 'خطأ داخلي' });
        }
    }
    if (pathname.startsWith('/files/')) {
        const file = backend.file(pathname.slice(7));
        return file ? new Response(new Uint8Array(file.data), { headers: { 'Content-Type': file.mime } }) : new Response('Not found', { status: 404 });
    }
    let target = (0, node_path_1.normalize)((0, node_path_1.join)(webRoot, pathname));
    if (!target.startsWith(webRoot + node_path_1.sep) && target !== webRoot)
        return new Response('Forbidden', { status: 403 });
    if (!(0, node_fs_1.existsSync)(target) || (0, node_fs_1.statSync)(target).isDirectory()) {
        if ((0, node_path_1.extname)(pathname))
            return new Response('Not found', { status: 404 });
        target = (0, node_path_1.join)(webRoot, 'index.html'); // client-side routes
    }
    return new Response(new Uint8Array((0, node_fs_1.readFileSync)(target)), { headers: { 'Content-Type': MIME[(0, node_path_1.extname)(target).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' } });
}
function registerAppProtocol() {
    // Every saved change is pushed to all open windows at once (and to signed-in phones), so screens update without reloading.
    backend = new local_backend_js_1.LocalBackend((0, database_js_1.getSqlite)(), (events) => {
        for (const win of electron_1.BrowserWindow.getAllWindows())
            if (!win.isDestroyed())
                win.webContents.send('local-change', events);
        lan?.broadcast(events);
    });
    electron_1.protocol.registerBufferProtocol('app', (protocolRequest, callback) => {
        try {
            const method = String(protocolRequest.method || 'GET').toUpperCase();
            const headers = new Headers(protocolRequest.headers || {});
            const chunks = [];
            for (const part of protocolRequest.uploadData || []) {
                if (part.bytes)
                    chunks.push(Buffer.from(part.bytes));
                else if (part.file)
                    chunks.push((0, node_fs_1.readFileSync)(part.file));
            }
            const body = method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks);
            const request = new Request(protocolRequest.url, { method, headers, ...(body ? { body } : {}) });
            void serveApp(request, null).then(async (response) => {
                const responseHeaders = {};
                response.headers.forEach((value, key) => { responseHeaders[key] = value; });
                const contentType = response.headers.get('content-type') || 'application/octet-stream';
                const typeParts = contentType.split(';');
                const mimeType = (typeParts.shift() || 'application/octet-stream').trim();
                const charsetPart = typeParts.find((part) => /^\s*charset=/i.test(part));
                const charset = charsetPart ? charsetPart.split('=')[1].trim().replace(/^['"]|['"]$/g, '') : undefined;
                const data = Buffer.from(await response.arrayBuffer());
                callback({ statusCode: response.status, headers: responseHeaders, mimeType, ...(charset ? { charset } : {}), data });
            }).catch((error) => {
                console.error('app protocol error', error);
                callback({ error: -2 });
            });
        }
        catch (error) {
            console.error('app protocol request error', error);
            callback({ error: -2 });
        }
    });
}
// ───────── الدخول من الموبايل (restaurant Wi-Fi) ─────────
const lanPort = () => { const n = Number(settingValue('lanPort')); return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : lan_server_js_1.DEFAULT_LAN_PORT; };
const lanEnabled = () => settingValue('lanEnabled') === '1';
function startLan() {
    lan = new lan_server_js_1.LanServer((request, remote) => serveApp(request, remote), {
        staff: (token) => backend.staffForToken(token),
        canRead: (token, entity) => backend.canRead(backend.staffForToken(token), entity),
    });
    if (lanEnabled())
        void lan.start(lanPort());
}
function registerLanIpc() {
    // Only someone signed in with the "settings" permission (a manager) may see or change it; checked here, not on the screen.
    const manager = (input) => {
        const token = zod_1.z.object({ token: zod_1.z.string().min(10).max(200) }).parse(input).token;
        const staff = backend.staffForToken(token);
        if (!staff || !(0, permissions_js_1.can)(staff, 'settings'))
            throw new Error('هذه الإعدادات للمدير فقط');
        return staff;
    };
    const safe = (channel, work) => handle(channel, async (_event, input) => {
        try {
            return { ok: true, data: await work(input) };
        }
        catch (error) {
            return { ok: false, message: error instanceof zod_1.z.ZodError ? error.issues[0]?.message : error instanceof Error ? error.message : String(error) };
        }
    });
    safe('lan:status', (input) => { manager(input); return lan.status(lanEnabled()); });
    safe('lan:save', async (input) => {
        const staff = manager(input);
        const value = zod_1.z.object({ enabled: zod_1.z.boolean(), port: zod_1.z.number().int().min(1024, 'رقم المنفذ من 1024 إلى 65535').max(65535, 'رقم المنفذ من 1024 إلى 65535') }).parse(input);
        setSetting('lanEnabled', value.enabled ? '1' : '0');
        setSetting('lanPort', String(value.port));
        if (value.enabled)
            await lan.start(value.port);
        else
            await lan.stop();
        (0, backup_restore_js_1.logStaffAction)((0, database_js_1.getSqlite)(), { id: String(staff.id), name: String(staff.name ?? ''), restaurantId: String(staff.restaurant_id ?? '') }, value.enabled ? 'تشغيل الدخول من الموبايل' : 'إيقاف الدخول من الموبايل', `المنفذ ${value.port}`);
        return lan.status(value.enabled);
    });
}
function createWindow() {
    const window = new electron_1.BrowserWindow({ width: 1440, height: 920, minWidth: 1024, minHeight: 680, backgroundColor: '#050610', title: 'POS', icon: (0, node_path_1.join)(electron_1.app.getAppPath(), 'web', 'icon.png'), show: false, autoHideMenuBar: true, webPreferences: { preload: (0, node_path_1.join)(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    window.webContents.on('destroyed', () => sessions.delete(window.webContents.id));
    // Only map links open externally.
    window.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https:\/\/(maps\.google\.com|www\.google\.com\/maps)\//.test(url))
            void electron_1.shell.openExternal(url);
        if (url.startsWith(APP_URL) || url === 'about:blank')
            return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true } } };
        return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
        const allowed = url.startsWith(APP_URL) || (electron_1.app.isPackaged ? url.startsWith('file://') : url.startsWith('http://127.0.0.1:5173'));
        if (!allowed)
            event.preventDefault();
    });
    if (electron_1.app.isPackaged)
        electron_1.Menu.setApplicationMenu(null);
    // The cashier PC runs the system alone on the whole screen: full screen covers the Windows taskbar, no frame or
    // title bar. F11 leaves / returns to full screen (for a technician); SUFRA_WINDOWED=1 starts it as a normal window.
    const fullScreen = process.env.SUFRA_WINDOWED !== '1';
    window.webContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.key === 'F11') {
            event.preventDefault();
            window.setFullScreen(!window.isFullScreen());
        }
    });
    window.once('ready-to-show', () => { window.maximize(); if (fullScreen)
        window.setFullScreen(true); window.show(); });
    void window.loadURL(APP_URL);
}
if (electron_1.app.isPackaged && process.env.PORTABLE_EXECUTABLE_DIR) {
    // electron-builder's portable target supplies this directory. Keep the local
    // database and backups beside the portable executable so the
    // application can be moved as one folder (the folder must be writable).
    const portableData = (0, node_path_1.join)(process.env.PORTABLE_EXECUTABLE_DIR, 'Sufra POS Data');
    (0, node_fs_1.mkdirSync)(portableData, { recursive: true });
    electron_1.app.setPath('userData', portableData);
    electron_1.app.setPath('sessionData', (0, node_path_1.join)(portableData, 'session'));
}
else if (!electron_1.app.isPackaged) {
    const developmentData = (0, node_path_1.join)(electron_1.app.getAppPath(), '.local-data');
    (0, node_fs_1.mkdirSync)(developmentData, { recursive: true });
    electron_1.app.setPath('userData', developmentData);
    electron_1.app.setPath('sessionData', (0, node_path_1.join)(developmentData, 'session'));
}
electron_1.protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
electron_1.app.whenReady().then(() => {
    (0, database_js_1.initializeDatabase)();
    registerAppProtocol();
    ownerControl = new owner_control_js_1.OwnerControlLink((0, database_js_1.getSqlite)(), electron_1.app.getPath("userData"), (managerId) => {
        for (const [windowId, userId] of sessions.entries()) {
            if (String(userId) === String(managerId))
                sessions.delete(windowId);
        }
    });
    ownerControl.start();
    startLan();
    (0, print_agent_js_1.startPrintAgent)(() => electron_1.BrowserWindow.getAllWindows()[0]?.webContents ?? null);
    configureBackups();
    registerSystemIpc();
    registerIpc();
    createWindow();
})
    .catch((error) => {
    console.error('تعذر تهيئة قاعدة البيانات المحلية:', error);
    electron_1.app.quit();
});
electron_1.app.on('before-quit', () => { ownerControl?.stop(); });
electron_1.app.on('window-all-closed', () => { if (process.platform !== 'darwin')
    electron_1.app.quit(); });
electron_1.app.on('activate', () => { if (electron_1.BrowserWindow.getAllWindows().length === 0)
    createWindow(); });
