"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initializeDatabase = initializeDatabase;
exports.getDatabase = getDatabase;
exports.getSqlite = getSqlite;
exports.getDatabaseFilePath = getDatabaseFilePath;
exports.closeDatabase = closeDatabase;
exports.audit = audit;
exports.getUser = getUser;
const electron_1 = require("electron");
const better_sqlite3_1 = __importDefault(require("better-sqlite3"));
const better_sqlite3_2 = require("drizzle-orm/better-sqlite3");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const schema = __importStar(require("./schema.js"));
const domain_js_1 = require("./domain.js");
const permissions = ['dashboard', 'pos', 'kitchen', 'orders', 'tables', 'catalog', 'materials', 'purchases', 'delivery', 'reservations', 'wallets', 'shifts', 'reports', 'invoices', 'users', 'settings', 'customers', 'returns', 'expenses'];
let sqlite;
let db;
let databaseFilePath = '';
function initializeDatabase() {
    const dataDirectory = electron_1.app.isPackaged ? electron_1.app.getPath('userData') : (0, node_path_1.join)(electron_1.app.getAppPath(), '.local-data');
    databaseFilePath = (0, node_path_1.join)(dataDirectory, 'restaurant-pos.sqlite');
    (0, node_fs_1.mkdirSync)((0, node_path_1.dirname)(databaseFilePath), { recursive: true });
    sqlite = new better_sqlite3_1.default(databaseFilePath);
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('foreign_keys = ON');
    const migrationsDirectory = (0, node_path_1.join)(electron_1.app.getAppPath(), 'electron', 'migrations');
    sqlite.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
    const applied = sqlite.prepare('SELECT version FROM schema_migrations').all();
    const appliedVersions = new Set(applied.map((row) => row.version));
    const migrations = (0, node_fs_1.readdirSync)(migrationsDirectory).filter((name) => /^\d{4}_[a-z0-9_-]+\.sql$/i.test(name)).sort();
    for (const filename of migrations) {
        const version = Number(filename.slice(0, 4));
        if (appliedVersions.has(version))
            continue;
        const migration = (0, node_fs_1.readFileSync)((0, node_path_1.join)(migrationsDirectory, filename), 'utf8');
        sqlite.transaction(() => {
            sqlite.exec(migration);
            sqlite.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run(version, new Date().toISOString());
        })();
    }
    // Remove obsolete data left by the optional messaging feature in older databases.
    sqlite.prepare("DELETE FROM roles_permissions WHERE permission = 'whatsapp'").run();
    sqlite.exec('DROP TABLE IF EXISTS whatsapp_log');
    db = (0, better_sqlite3_2.drizzle)(sqlite, { schema });
    const admin = sqlite.prepare('SELECT id FROM users WHERE code = ?').get('1001');
    if (!admin) {
        const now = new Date().toISOString();
        const result = sqlite.prepare('INSERT INTO users (name, code, password_hash, role, active, must_change_password, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1, ?, ?)').run('مدير المطعم', '1001', bcryptjs_1.default.hashSync('12345', 10), 'مدير', now, now);
        const insertPermission = sqlite.prepare('INSERT INTO roles_permissions (user_id, permission, allowed) VALUES (?, ?, 1)');
        for (const permission of permissions)
            insertPermission.run(result.lastInsertRowid, permission);
        sqlite.prepare('INSERT INTO shifts (user_id, opening_cash, opened_at, status) VALUES (?, 0, ?, ?)').run(result.lastInsertRowid, now, 'open');
        audit(Number(result.lastInsertRowid), 'إنشاء المستخدم الأول', 'users', String(result.lastInsertRowid));
    }
    const administrator = sqlite.prepare("SELECT id FROM users WHERE code = '1001' AND role = 'مدير'").get();
    if (administrator) {
        const adminPassword = sqlite.prepare('SELECT password_hash AS hash FROM users WHERE id=?').get(administrator.id);
        if (bcryptjs_1.default.compareSync('1234', adminPassword.hash)) {
            sqlite.prepare('UPDATE users SET password_hash=?, must_change_password=1, updated_at=? WHERE id=?').run(bcryptjs_1.default.hashSync('12345', 10), new Date().toISOString(), administrator.id);
        }
        const addPermission = sqlite.prepare('INSERT OR IGNORE INTO roles_permissions (user_id, permission, allowed) VALUES (?, ?, 1)');
        for (const permission of permissions)
            addPermission.run(administrator.id, permission);
    }
    // Create two starter staff accounts once; never overwrite an existing account with the same code.
    const starterAccounts = [
        { name: 'الكاشير', code: '1002', password: '2222', role: 'كاشير', permissions: ['pos', 'orders', 'invoices', 'shifts'] },
        { name: 'الويتر', code: '1003', password: '3333', role: 'ويتر', permissions: ['pos', 'tables', 'orders', 'kitchen', 'shifts'] },
    ];
    const findStarter = sqlite.prepare('SELECT id FROM users WHERE code = ?');
    const addStarter = sqlite.prepare('INSERT INTO users (name, code, password_hash, role, active, must_change_password, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1, ?, ?)');
    const addStarterPermission = sqlite.prepare('INSERT OR IGNORE INTO roles_permissions (user_id, permission, allowed) VALUES (?, ?, 1)');
    const addStarterShift = sqlite.prepare("INSERT INTO shifts (user_id, opening_cash, opened_at, status) VALUES (?, 0, ?, 'open')");
    for (const starter of starterAccounts) {
        if (findStarter.get(starter.code))
            continue;
        const now = new Date().toISOString();
        const created = addStarter.run(starter.name, starter.code, bcryptjs_1.default.hashSync(starter.password, 10), starter.role, now, now);
        const userId = Number(created.lastInsertRowid);
        for (const permission of starter.permissions)
            addStarterPermission.run(userId, permission);
        addStarterShift.run(userId, now);
        audit(userId, 'إنشاء حساب افتراضي', 'users', String(userId), { role: starter.role });
    }
    if (!sqlite.prepare('SELECT key FROM settings WHERE key = ?').get('businessName')) {
        const now = new Date().toISOString();
        const insert = sqlite.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)');
        const defaults = { businessName: 'مطعم الأصالة', phone: '', address: 'القاهرة، مصر', taxRate: '0', serviceRate: '0', currency: 'ج.م' };
        for (const [key, value] of Object.entries(defaults))
            insert.run(key, value, now);
    }
    const masterPin = sqlite.prepare('SELECT value FROM settings WHERE key=?').get('masterPin');
    if (masterPin && /^\$2[aby]\$/.test(masterPin.value) && (0, domain_js_1.clearKnownDefaultMasterPin)(masterPin.value, (pin, hash) => bcryptjs_1.default.compareSync(pin, hash)))
        sqlite.prepare('UPDATE settings SET value=?,updated_at=? WHERE key=?').run('', new Date().toISOString(), 'masterPin');
    else if (masterPin?.value && !/^\$2[aby]\$/.test(masterPin.value))
        sqlite.prepare('UPDATE settings SET value=?,updated_at=? WHERE key=?').run(bcryptjs_1.default.hashSync(masterPin.value, 10), new Date().toISOString(), 'masterPin');
    if (sqlite.prepare('SELECT COUNT(*) AS count FROM categories').get().count === 0)
        seedCatalog(sqlite);
    if (sqlite.prepare('SELECT COUNT(*) AS count FROM wallets').get().count === 0)
        sqlite.prepare('INSERT INTO wallets (name, type) VALUES (?, ?)').run('الخزينة النقدية', 'cash');
    if (sqlite.prepare('SELECT COUNT(*) AS count FROM halls').get().count === 0) {
        const hallId = Number(sqlite.prepare('INSERT INTO halls (name, sort_order) VALUES (?, ?)').run('الصالة الرئيسية', 1).lastInsertRowid);
        const tableInsert = sqlite.prepare('INSERT INTO tables (hall_id, name, seats, position_x, position_y) VALUES (?,?,?,?,?)');
        for (const [name, seats, x, y] of [['طاولة 1', 4, 20, 20], ['طاولة 2', 4, 170, 20], ['طاولة 3', 2, 20, 150], ['طاولة 4', 6, 170, 150]])
            tableInsert.run(hallId, name, seats, x, y);
    }
    if (sqlite.prepare('SELECT COUNT(*) AS count FROM couriers').get().count === 0)
        sqlite.prepare('INSERT INTO couriers (name, phone, vehicle, status) VALUES (?,?,?,?)').run('أحمد السيد', '01011112222', 'دراجة نارية', 'available');
}
function seedCatalog(database) {
    const addCategory = database.prepare('INSERT INTO categories (name, color, sort_order) VALUES (?, ?, ?)');
    const categories = ['مشروبات', 'وجبات رئيسية', 'مقبلات', 'حلويات'];
    const ids = categories.map((name, index) => Number(addCategory.run(name, ['#3178c6', '#e8893c', '#3bad79', '#af68c9'][index], index).lastInsertRowid));
    const addItem = database.prepare('INSERT INTO items (code, name, category_id, cost_minor, price_minor, inventory_type, unit, stock_quantity, reorder_level, button_color) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const items = [
        ['1001', 'شاي', ids[0], 300, 1000, 'none', 'كوب', 0, 0, '#4286df'],
        ['1002', 'قهوة تركي', ids[0], 600, 1800, 'none', 'فنجان', 0, 0, '#87614c'],
        ['2001', 'كشري أصالة', ids[1], 4200, 9500, 'recipe', 'طبق', 0, 0, '#e8893c'],
        ['2002', 'فراخ مشوية', ids[1], 9800, 18500, 'recipe', 'وجبة', 0, 0, '#d95e54'],
        ['4001', 'أم علي', ids[3], 3000, 6500, 'stock', 'طبق', 12, 2, '#af68c9'],
    ];
    for (const item of items)
        addItem.run(...item);
    const addRaw = database.prepare('INSERT INTO raw_materials (name, unit, stock_quantity, reorder_level, avg_cost_minor) VALUES (?, ?, ?, ?, ?)');
    for (const raw of [['أرز', 'كجم', 18.5, 5, 4200], ['عدس', 'كجم', 7.2, 2, 6100], ['مكرونة', 'كجم', 12, 3, 3800], ['دجاج', 'كجم', 8, 3, 14500], ['زيت طعام', 'لتر', 14, 4, 6800], ['سكر', 'كجم', 9, 2, 3200], ['لبن', 'لتر', 16, 5, 2700]])
        addRaw.run(...raw);
    const rawId = (name) => database.prepare('SELECT id FROM raw_materials WHERE name = ?').get(name).id;
    const itemId = (code) => database.prepare('SELECT id FROM items WHERE code = ?').get(code).id;
    const addRecipe = database.prepare('INSERT INTO recipes (item_id, raw_material_id, quantity) VALUES (?,?,?)');
    for (const [material, quantity] of [['أرز', 0.15], ['عدس', 0.08], ['مكرونة', 0.15], ['زيت طعام', 0.02]])
        addRecipe.run(itemId('2001'), rawId(material), quantity);
    for (const [material, quantity] of [['دجاج', 0.35], ['زيت طعام', 0.02]])
        addRecipe.run(itemId('2002'), rawId(material), quantity);
    const addSupplier = database.prepare('INSERT INTO suppliers (name, phone, address) VALUES (?, ?, ?)');
    addSupplier.run('مؤسسة النيل للمواد الغذائية', '01012345678', 'القاهرة');
    audit(null, 'إضافة بيانات تجريبية للأصناف والخام', 'catalog', null, { categoryCount: categories.length, itemCount: items.length });
}
function getDatabase() { return db; }
function getSqlite() { return sqlite; }
function getDatabaseFilePath() { return databaseFilePath; }
function closeDatabase() { if (sqlite?.open)
    sqlite.close(); }
function audit(userId, action, entity, entityId, details) {
    sqlite.prepare('INSERT INTO audit_log (user_id, action, entity, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(userId, action, entity, entityId, details ? JSON.stringify(details) : null, new Date().toISOString());
}
function getUser(id) {
    const user = sqlite.prepare('SELECT id, name, role, active, must_change_password AS mustChangePassword FROM users WHERE id = ? AND deleted_at IS NULL').get(id);
    if (!user)
        return null;
    const perms = sqlite.prepare('SELECT permission FROM roles_permissions WHERE user_id = ? AND allowed = 1').all(id);
    return { id: user.id, name: user.name, role: user.role, active: Boolean(user.active), mustChangePassword: Boolean(user.mustChangePassword), permissions: perms.map((row) => row.permission) };
}
