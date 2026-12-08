"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.LocalBackend = void 0;
const node_async_hooks_1 = require("node:async_hooks");
const node_crypto_1 = require("node:crypto");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const local_query_js_1 = require("./local-query.js");
const demo_menu_js_1 = require("./demo-menu.js");
const permissions_js_1 = require("./permissions.js");
const ok = (body = {}) => ({ status: 200, body });
const fail = (status, message) => ({ status, body: { message, detail: message, error_type: status === 401 ? 'auth_required' : 'error' } });
const newId = () => (0, node_crypto_1.randomBytes)(12).toString('hex');
const now = () => new Date().toISOString();
class LocalBackend {
    db;
    onChange;
    /** Changes made by the current request; announced only after it succeeds (never for failed requests). */
    requestChanges = new node_async_hooks_1.AsyncLocalStorage();
    constructor(db, onChange) {
        this.db = db;
        this.onChange = onChange;
    }
    changed(entity, type, id, data) {
        this.requestChanges.getStore()?.push({ entity, type, id, data });
    }
    // ───────── records ─────────
    row(row) {
        return { ...JSON.parse(row.data), id: row.id, created_date: row.created_date, updated_date: row.updated_date };
    }
    all(entity) {
        const rows = this.db.prepare('SELECT id, data, created_date, updated_date FROM app_records WHERE entity=?').all(entity);
        return rows.map((r) => this.row(r));
    }
    getOne(entity, id) {
        const row = this.db.prepare('SELECT id, data, created_date, updated_date FROM app_records WHERE entity=? AND id=?').get(entity, id);
        return row ? this.row(row) : null;
    }
    strip(doc) {
        const { id: _id, created_date: _c, updated_date: _u, ...rest } = doc;
        return rest;
    }
    insert(entity, input, user) {
        const id = typeof input.id === 'string' && input.id ? input.id : newId();
        const stamp = now();
        const data = { ...this.withCosts(entity, this.strip(input)), ...(user ? { created_by: user.email, created_by_id: user.id } : {}) };
        this.db.prepare('INSERT INTO app_records(entity,id,data,created_date,updated_date) VALUES (?,?,?,?,?)').run(entity, id, JSON.stringify(data), stamp, stamp);
        const doc = { ...data, id, created_date: stamp, updated_date: stamp };
        this.changed(entity, 'create', id, doc);
        return doc;
    }
    save(entity, input) {
        const stamp = now();
        let source = input;
        if (entity === 'Staff' && input && input.id != null) {
            const previous = this.getOne('Staff', String(input.id));
            if (previous && String(input.pin ?? '') !== String(previous.pin ?? '')) {
                source = { ...input };
                delete source.pin_hash;
            }
        }
        const doc = this.withCosts(entity, source);
        this.db.prepare('UPDATE app_records SET data=?, updated_date=? WHERE entity=? AND id=?').run(JSON.stringify(this.strip(doc)), stamp, entity, String(doc.id));
        const saved = { ...doc, updated_date: stamp };
        this.changed(entity, 'update', String(doc.id), saved);
        return saved;
    }
    // ───────── document numbers ─────────
    /**
     * One number sequence per kind of document, shared by every device and every sale type (takeaway, dine-in,
     * delivery all draw from the same invoice sequence). The counter lives in the same AppSettings record the
     * screens always used (invoice_counter …) and is read and raised inside one SQLite transaction, so two
     * cashiers paying at the same moment can never get the same number. It never goes below a number already
     * on a saved document, and it never resets (not per shift, not per day).
     */
    static SEQUENCES = {
        invoice: { prefix: 'INV', entity: 'Order', field: 'invoice_number' },
        order: { prefix: 'ORD', entity: 'Order', field: 'order_number' },
        refund: { prefix: 'REF', entity: 'Refund', field: 'refund_number' },
        purchase: { prefix: 'PO', entity: 'RawMaterialPurchase', field: 'purchase_number' },
    };
    highestUsed = new Map();
    usedMax(name) {
        const seq = LocalBackend.SEQUENCES[name];
        if (!this.highestUsed.has(name)) {
            const row = this.db.prepare(`SELECT MAX(CAST(substr(json_extract(data,'$.' || ?), ?) AS INTEGER)) AS n FROM app_records WHERE entity=? AND json_extract(data,'$.' || ?) LIKE ?`)
                .get(seq.field, seq.prefix.length + 2, seq.entity, seq.field, seq.prefix + '-%');
            this.highestUsed.set(name, Number(row?.n) || 0);
        }
        return this.highestUsed.get(name) ?? 0;
    }
    nextNumber(name, floor = 0) {
        const seq = LocalBackend.SEQUENCES[name];
        if (!seq)
            throw new Error('unknown sequence ' + name);
        const key = `${name}_counter`;
        const n = this.db.transaction(() => {
            const counter = this.find('AppSettings', { key })[0] ?? null;
            const next = Math.max(parseInt(String(counter?.value ?? '0'), 10) || 0, this.usedMax(name), Number(floor) || 0) + 1;
            if (counter)
                this.save('AppSettings', { ...counter, value: String(next) });
            else
                this.insert('AppSettings', { key, value: String(next), restaurant_id: this.find('Restaurant', {})[0]?.id ?? '' }, null);
            this.highestUsed.set(name, next);
            return next;
        })();
        return `${seq.prefix}-${String(n).padStart(5, '0')}`;
    }
    /** An invoice number already used by another order is replaced by the next free one (offline fallbacks, old copies). */
    uniqueInvoice(body, id) {
        const num = body.invoice_number;
        // a new delivery / dine-in order always gets an invoice number (with its order number)
        if ((typeof num !== 'string' || !num) && id === '' && (body.type === 'delivery' || body.type === 'dine_in'))
            return { ...body, invoice_number: this.nextNumber('invoice') };
        if (typeof num !== 'string' || !num)
            return body;
        const taken = this.db.prepare(`SELECT id FROM app_records WHERE entity='Order' AND json_extract(data,'$.invoice_number')=? AND id<>? LIMIT 1`).get(num, id);
        if (!taken) {
            const m = /^INV-(\d+)$/.exec(num);
            if (m && Number(m[1]) > (this.highestUsed.get('invoice') ?? 0) && this.highestUsed.has('invoice'))
                this.highestUsed.set('invoice', Number(m[1]));
            return body;
        }
        const fresh = this.nextNumber('invoice');
        this.audit(null, 'رقم فاتورة مكرر', `${num} كان مستخدماً لفاتورة أخرى — أُعطيت الرقم ${fresh}`, 'Order', id);
        return { ...body, invoice_number: fresh, invoice_number_requested: num };
    }
    find(entity, query, sort, limit, skip) {
        let docs = this.all(entity).filter((d) => (0, local_query_js_1.matches)(d, query));
        docs = (0, local_query_js_1.sortDocs)(docs, sort || '-created_date');
        const start = skip && skip > 0 ? skip : 0;
        return limit && limit > 0 ? docs.slice(start, start + limit) : docs.slice(start);
    }
    // ───────── cost of goods sold ─────────
    /**
     * Every sold line keeps the cost it had at the moment of sale (unit_cost, cost_total), so later
     * changes to recipes or ingredient prices never rewrite the profit of past invoices.
     * Cost of one portion = recipe ingredients at their average cost ÷ recipe yield; without a
     * recipe, the product's own cost price.
     */
    withCosts(entity, doc) {
        if (entity !== 'Order' || !Array.isArray(doc.items) || !doc.items.some((i) => i && typeof i === 'object' && i.unit_cost === undefined))
            return doc;
        const recipes = this.all('Recipe');
        const materials = new Map(this.all('RawMaterial').map((m) => [String(m.id), m]));
        const products = new Map(this.all('Product').map((p) => [String(p.id), p]));
        const portionCost = (productId, size) => {
            const recipe = recipes.find((r) => String(r.product_id) === productId && String(r.size_name || '') === size) ?? recipes.find((r) => String(r.product_id) === productId && !r.size_name);
            if (recipe && Array.isArray(recipe.items) && recipe.items.length) {
                let total = 0;
                for (const line of recipe.items) {
                    const mat = materials.get(String(line.raw_material_id));
                    if (!mat)
                        continue;
                    const unit = String(line.unit ?? mat.base_unit ?? '');
                    const factor = unit === String(mat.base_unit ?? '') ? 1 : Number((mat.conversions ?? {})[unit]) || 0;
                    total += (Number(line.quantity) || 0) * factor * (Number(mat.avg_cost) || 0);
                }
                return total / (Number(recipe.yield_quantity) || 1);
            }
            return Number(products.get(productId)?.cost) || 0;
        };
        const items = doc.items.map((raw) => {
            if (!raw || typeof raw !== 'object')
                return raw;
            const item = raw;
            if (item.unit_cost !== undefined || !item.product_id)
                return item;
            // a combo costs what the products inside it cost
            const parts = Array.isArray(item.combo_items) ? item.combo_items.filter((p) => p && p.product_id) : [];
            const cost = parts.length
                ? parts.reduce((sum, p) => sum + portionCost(String(p.product_id), String(p.size_name || '')) * (Number(p.quantity) || 1), 0)
                : portionCost(String(item.product_id), String(item.size_name || ''));
            const unit = Math.round(cost * 10000) / 10000;
            return { ...item, unit_cost: unit, cost_total: Math.round(unit * (Number(item.quantity) || 0) * 100) / 100 };
        });
        return { ...doc, items };
    }
    // ───────── staff sessions & permissions ─────────
    /** Signed-in staff per browser session: token → staff id. Kept in memory; a restart signs everyone out. */
    staffTokens = new Map();
    migrated = false;
    invalidateStaffSessions(staffId) {
        const id = String(staffId);
        for (const [token, staff] of this.staffTokens) {
            if (String(staff) === id)
                this.staffTokens.delete(token);
        }
    }
    staffByHeader(headers) {
        const token = headers.get('x-staff-token') ?? '';
        const id = token ? this.staffTokens.get(token) : undefined;
        const staff = id ? this.getOne('Staff', id) : null;
        if (!staff || staff.active === false)
            return null;
        const filled = (0, permissions_js_1.migratePermissions)(staff); // a list saved without the newer keys is read with them filled in
        return filled ? { ...staff, permissions: filled } : staff;
    }
    /** The signed-in staff for a session token (the phone's live-updates stream sends it in the address). */
    staffForToken(token) {
        return this.staffByHeader(new Headers({ 'x-staff-token': token }));
    }
    /** Whether this person may read records of an entity (used to filter live updates sent to phones). */
    canRead(staff, entity) {
        return (0, permissions_js_1.refusal)(staff, { method: 'GET', entity, body: {}, existing: null, staffCount: this.staffCount() }) === null;
    }
    // Wrong passwords from the network: after 8 in 10 minutes that device waits 5 minutes.
    remoteFails = new Map();
    remoteLocked(req) {
        if (!req.remote)
            return false;
        const r = this.remoteFails.get(req.ip ?? '');
        return !!r && r.until > Date.now();
    }
    remoteFailed(req) {
        if (!req.remote)
            return;
        const key = req.ip ?? '', t = Date.now();
        const r = this.remoteFails.get(key);
        const cur = r && t - r.first < 10 * 60_000 ? r : { n: 0, first: t, until: 0 };
        cur.n++;
        if (cur.n >= 8) {
            cur.until = t + 5 * 60_000;
            cur.n = 0;
            cur.first = t;
        }
        this.remoteFails.set(key, cur);
    }
    /**
     * Requests from the restaurant network see nothing until someone signs in with a staff name and password:
     * only what the login screen itself needs is open (user names without passwords, settings, the restaurant).
     * After sign-in the same permissions as on the PC apply (entities()).
     */
    remoteRefusal(req, parts) {
        if (!req.remote)
            return null;
        if (parts[0] === 'local' || (parts[0] === 'apps' && (parts[1] === 'public' || parts[1] === 'auth')))
            return null;
        if (parts[0] !== 'apps')
            return null;
        const section = parts[2];
        if (section === 'analytics' || section === 'app-logs' || section === 'staff-session')
            return null;
        if (section === 'auth')
            return fail(403, 'غير متاح من الموبايل');
        if (!this.staffCount())
            return fail(403, 'جهّز النظام من جهاز الكاشير أولاً');
        if (this.staffByHeader(req.headers))
            return null;
        if (section === 'entities' && req.method === 'GET' && ['Staff', 'AppSettings', 'Restaurant'].includes(parts[3] ?? ''))
            return null;
        if (section === 'entities' && parts[3] === 'User' && parts[4] === 'me' && (req.method === 'GET' || req.method === 'PUT'))
            return null;
        return fail(401, 'سجّل الدخول أولاً');
    }
    staffCount() {
        return this.db.prepare("SELECT COUNT(*) AS n FROM app_records WHERE entity='Staff'").get().n;
    }
    /** Permission keys added later get the value of the key they grew out of, once, without changing anyone's access. */
    migratePermissions() {
        if (this.migrated)
            return;
        this.migrated = true;
        for (const staff of this.all('Staff')) {
            const next = (0, permissions_js_1.migratePermissions)(staff);
            if (next)
                this.save('Staff', { ...staff, permissions: next });
        }
    }
    pinMatches(staff, enteredPin) {
        const hash = String(staff?.pin_hash ?? '');
        if (/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(hash)) {
            try {
                return bcryptjs_1.default.compareSync(String(enteredPin), hash);
            }
            catch {
                return false;
            }
        }
        const stored = String(staff?.pin ?? '');
        if (/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(stored)) {
            try {
                return bcryptjs_1.default.compareSync(String(enteredPin), stored);
            }
            catch {
                return false;
            }
        }
        return stored === String(enteredPin);
    }
    findStaffLogin(login, pin) {
        const wanted = login.trim().toLowerCase();
        return this.all('Staff').find((s) => s.active !== false && [s.code, s.phone, s.name].filter(Boolean).some((v) => String(v).trim().toLowerCase() === wanted) && this.pinMatches(s, pin)) ?? null;
    }
    publicStaff(staff) {
        const { pin: _p, pin_hash: _h, ...rest } = staff;
        return rest;
    }
    isManagerActor(staff) {
        return !!staff && (staff.role === 'manager' || staff.role === 'مدير' || staff.permissions?.users === true);
    }
    auditManagedMutation(staff, action, entity, record) {
        const tracked = new Set(['Staff', 'Product', 'Category', 'Combo', 'Order', 'AppSettings', 'Shift', 'Discount', 'RawMaterial', 'RawMaterialPurchase', 'PaymentMethod', 'Restaurant']);
        if (!this.isManagerActor(staff) || !tracked.has(entity))
            return;
        const subject = record && (record.invoice_number || record.name || record.code || record.key || record.id);
        const details = subject ? entity + ': ' + String(subject).slice(0, 100) : entity;
        this.audit(staff, action, details, entity, String(record?.id ?? ''));
    }
    audit(staff, action, details, entity, id, extra = {}) {
        try {
            // written straight to the store: the log is not a change the screens need to hear about
            const stamp = now();
            const data = { staff_id: staff?.id ?? '', staff_name: staff?.name ?? 'غير معروف', action, details, entity_type: entity, entity_id: id, source: 'server', restaurant_id: staff?.restaurant_id ?? '', ...extra };
            this.db.prepare('INSERT INTO app_records(entity,id,data,created_date,updated_date) VALUES (?,?,?,?,?)').run('AuditLog', newId(), JSON.stringify(data), stamp, stamp);
        }
        catch { /* never block the request on the log */ }
    }
    async staffSession(method, rest, req) {
        this.migratePermissions();
        const action = rest.join('/');
        const body = method === 'GET' ? {} : (await req.json().catch(() => ({})));
        if ((action === 'login' || action === 'verify-manager') && this.remoteLocked(req))
            return fail(429, 'محاولات خاطئة كثيرة من هذا الجهاز، انتظر 5 دقائق');
        if (action === 'login' && method === 'POST') {
            const staff = this.findStaffLogin(String(body.login ?? ''), String(body.pin ?? ''));
            if (!staff) {
                this.remoteFailed(req);
                this.audit(null, 'محاولة دخول فاشلة', `المستخدم: ${String(body.login ?? '')}${req.remote ? ` (من الشبكة ${req.ip ?? ''})` : ''}`, 'Staff', '');
                return fail(401, 'اسم المستخدم أو كلمة السر غير صحيحة');
            }
            const filled = (0, permissions_js_1.migratePermissions)(staff);
            if (filled)
                this.save('Staff', { ...staff, permissions: filled });
            const token = (0, node_crypto_1.randomBytes)(24).toString('base64url');
            this.staffTokens.set(token, String(staff.id));
            this.audit(staff, req.remote ? 'تسجيل دخول من الموبايل' : 'تسجيل دخول', `${String(staff.name ?? '')}${req.remote ? ` (${req.ip ?? ''})` : ''}`, 'Staff', String(staff.id));
            return ok({ token, staff: this.publicStaff(filled ? { ...staff, permissions: filled } : staff) });
        }
        if (action === 'logout' && method === 'POST') {
            const token = req.headers.get('x-staff-token') ?? '';
            const staff = this.staffByHeader(req.headers);
            this.staffTokens.delete(token);
            if (staff)
                this.audit(staff, 'تسجيل خروج', String(staff.name ?? ''), 'Staff', String(staff.id));
            return ok({});
        }
        // a manager's password unlocks one sensitive step for someone else (the "manager approval" boxes)
        if (action === 'verify-manager' && method === 'POST') {
            const pin = String(body.pin ?? '');
            const manager = pin ? this.all('Staff').find((s) => s.active !== false && this.isManagerActor(s) && this.pinMatches(s, pin)) : undefined;
            const asker = this.staffByHeader(req.headers);
            if (!manager)
                this.remoteFailed(req);
            this.audit(asker, manager ? 'موافقة مدير' : 'كلمة سر مدير خاطئة', String(body.reason ?? ''), 'Staff', manager ? String(manager.id) : '');
            return manager ? ok({ ok: true, name: manager.name }) : fail(401, 'كلمة سر المدير غير صحيحة');
        }
        if (action === 'me') {
            const staff = this.staffByHeader(req.headers);
            return staff ? ok(this.publicStaff(staff)) : fail(401, 'سجّل الدخول أولاً');
        }
        return fail(404, 'Not found');
    }
    // ───────── users & tokens ─────────
    userDoc(row) {
        const data = JSON.parse(row.data);
        return { role: 'admin', ...data, id: row.id, email: row.email, created_date: row.created_date, updated_date: row.updated_date };
    }
    userByToken(headers) {
        const header = headers.get('authorization') ?? '';
        const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
        if (!token)
            return null;
        const row = this.db.prepare('SELECT u.id, u.email, u.data, u.created_date, u.updated_date FROM app_tokens t JOIN app_users u ON u.id=t.user_id WHERE t.token=?').get(token);
        return row ? this.userDoc(row) : null;
    }
    issueToken(userId) {
        const token = (0, node_crypto_1.randomBytes)(32).toString('base64url');
        this.db.prepare('INSERT INTO app_tokens(token,user_id,created_at) VALUES (?,?,?)').run(token, userId, now());
        return token;
    }
    userRow(email) {
        return this.db.prepare('SELECT id, email, password_hash, data, created_date, updated_date FROM app_users WHERE email=?').get(email.trim());
    }
    hasUsers() {
        return Boolean(this.db.prepare('SELECT 1 FROM app_users LIMIT 1').get());
    }
    /**
     * The desktop app has no e-mail accounts: this standalone desktop app signs in one local owner
     * account automatically, and people log in through the staff screen (manager / cashier).
     */
    ownerSession() {
        let row = this.db.prepare("SELECT id FROM app_users ORDER BY CASE WHEN json_extract(data,'$.role')='admin' THEN 0 ELSE 1 END, created_date LIMIT 1").get();
        if (!row) {
            const stamp = now();
            const id = newId();
            this.db.prepare('INSERT INTO app_users(id,email,password_hash,data,created_date,updated_date) VALUES (?,?,?,?,?,?)').run(id, 'owner@local.pos', bcryptjs_1.default.hashSync((0, node_crypto_1.randomBytes)(24).toString('hex'), 10), JSON.stringify({ full_name: 'مطعمي', role: 'admin' }), stamp, stamp);
            row = { id };
        }
        this.db.prepare('DELETE FROM app_tokens WHERE created_at < ?').run(new Date(Date.now() - 30 * 86_400_000).toISOString());
        const epoch = this.db.prepare("SELECT value FROM settings WHERE key='dataEpoch'").get();
        return { access_token: this.issueToken(row.id), data_epoch: epoch?.value ?? '' };
    }
    /** Vendor/admin recovery: set a new password for an account. */
    resetPassword(email, password) {
        const row = this.userRow(email);
        if (!row)
            return false;
        this.db.prepare('UPDATE app_users SET password_hash=?, updated_date=? WHERE id=?').run(bcryptjs_1.default.hashSync(password, 10), now(), row.id);
        this.db.prepare('DELETE FROM app_tokens WHERE user_id=?').run(row.id);
        return true;
    }
    // ───────── files ─────────
    file(id) {
        const row = this.db.prepare('SELECT mime, content FROM app_files WHERE id=?').get(id);
        return row ? { data: row.content, mime: row.mime } : null;
    }
    // ───────── router ─────────
    async handle(req) {
        const events = [];
        const result = await this.requestChanges.run(events, () => this.route(req));
        if (result.status < 400 && events.length && this.onChange)
            this.onChange(events);
        return result;
    }
    async route(req) {
        const { method, path, headers } = req;
        const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
        const blocked = this.remoteRefusal(req, parts);
        if (blocked)
            return blocked;
        if (parts[0] === 'local' && parts[1] === 'session')
            return ok(this.ownerSession());
        if (parts[0] === 'app-logs')
            return ok();
        if (parts[0] === 'apps' && parts[1] === 'public')
            return ok({ id: parts.at(-1), public_settings: { requires_auth: false }, name: 'POS' });
        if (parts[0] === 'apps' && parts[1] === 'auth' && parts[2] === 'logout') {
            // No account screen on the desktop: back to the app, which signs in again and shows the staff login.
            return { status: 302, headers: { Location: '/' } };
        }
        if (parts[0] !== 'apps' || parts.length < 3)
            return fail(404, 'Not found');
        const section = parts[2];
        const rest = parts.slice(3);
        const user = this.userByToken(headers);
        if (section === 'analytics' || section === 'app-logs')
            return ok();
        if (section === 'auth')
            return this.auth(method, rest, req, user);
        if (section === 'staff-session')
            return this.staffSession(method, rest, req);
        if (section === 'sequence' && method === 'POST' && rest[0] === 'next') {
            const { name, floor } = ((await req.json().catch(() => ({}))) ?? {});
            if (!name || !LocalBackend.SEQUENCES[name])
                return fail(400, 'Unknown sequence');
            return ok({ number: this.nextNumber(name, floor) });
        }
        if (section === 'entities')
            return this.entities(method, rest, req, user);
        if (section === 'integration-endpoints')
            return this.integrations(rest, req);
        if (section === 'payments')
            return ok({ enabled: false });
        return fail(404, 'هذه الخدمة غير متاحة في النسخة المحلية');
    }
    async auth(method, rest, req, user) {
        const action = rest.join('/');
        const body = method === 'GET' ? {} : (await req.json().catch(() => ({})));
        if (action === 'login') {
            const email = String(body.email ?? '');
            const row = this.userRow(email);
            if (!row || !bcryptjs_1.default.compareSync(String(body.password ?? ''), row.password_hash))
                return fail(401, 'البريد الإلكتروني أو كلمة المرور غير صحيحة');
            return ok({ access_token: this.issueToken(row.id), user: this.userDoc(row) });
        }
        if (action === 'register') {
            const email = String(body.email ?? '').trim();
            const password = String(body.password ?? '');
            if (!/^\S+@\S+\.\S+$/.test(email))
                return fail(400, 'البريد الإلكتروني غير صالح');
            if (password.length < 8)
                return fail(400, 'كلمة المرور يجب ألا تقل عن 8 أحرف');
            if (this.userRow(email))
                return fail(400, 'هذا البريد مسجل بالفعل، سجّل الدخول');
            const first = !this.hasUsers();
            const stamp = now();
            const data = { full_name: String(body.full_name ?? email.split('@')[0]), role: first ? 'admin' : 'user' };
            this.db.prepare('INSERT INTO app_users(id,email,password_hash,data,created_date,updated_date) VALUES (?,?,?,?,?,?)').run(newId(), email, bcryptjs_1.default.hashSync(password, 10), JSON.stringify(data), stamp, stamp);
            return ok({ message: 'registered' });
        }
        if (action === 'verify-otp') {
            // No e-mail offline: the account was created locally on this local machine, so verification is immediate.
            const row = this.userRow(String(body.email ?? ''));
            if (!row)
                return fail(400, 'الحساب غير موجود');
            return ok({ access_token: this.issueToken(row.id), user: this.userDoc(row) });
        }
        if (action === 'resend-otp')
            return ok();
        if (action === 'reset-password-request' || action === 'reset-password')
            return fail(400, 'استعادة كلمة المرور بالبريد غير متاحة دون إنترنت. تواصل مع الدعم لإعادة تعيينها.');
        if (action === 'change-password') {
            if (!user)
                return fail(401, 'يلزم تسجيل الدخول');
            const row = this.userRow(String(user.email));
            if (!row || !bcryptjs_1.default.compareSync(String(body.current_password ?? ''), row.password_hash))
                return fail(400, 'كلمة المرور الحالية غير صحيحة');
            if (String(body.new_password ?? '').length < 8)
                return fail(400, 'كلمة المرور يجب ألا تقل عن 8 أحرف');
            this.db.prepare('UPDATE app_users SET password_hash=?, updated_date=? WHERE id=?').run(bcryptjs_1.default.hashSync(String(body.new_password), 10), now(), row.id);
            return ok();
        }
        return fail(400, 'تسجيل الدخول بحساب Google غير متاح دون إنترنت. استخدم البريد وكلمة المرور.');
    }
    async entities(method, rest, req, user) {
        const [entity, sub, ...more] = rest;
        if (!entity || !/^[A-Za-z0-9_]+$/.test(entity))
            return fail(400, 'Invalid entity');
        const q = req.query.get('q');
        let query = null;
        try {
            query = q ? JSON.parse(q) : null;
        }
        catch {
            return fail(400, 'Invalid query');
        }
        if (entity === 'User')
            return this.usersEntity(method, sub, req, user, query);
        this.migratePermissions();
        const staff = this.staffByHeader(req.headers);
        const staffCount = this.staffCount();
        const refuse = (body, existing, m = method) => {
            const reason = (0, permissions_js_1.refusal)(staff, { method: m, entity, body, existing, staffCount });
            if (!reason)
                return null;
            if (m !== 'GET')
                this.audit(staff, 'محاولة بدون صلاحية', `${m} ${entity}${sub ? '/' + sub : ''}: ${reason}`, entity, sub ?? '');
            return fail(403, reason);
        };
        // the screens never see PINs unless the user manages users
        const hidePins = entity === 'Staff' && staffCount > 0 && !(0, permissions_js_1.can)(staff, 'users');
        const out = (d) => (hidePins ? this.publicStaff(d) : d);
        if (method === 'GET') {
            const r = refuse({}, null);
            if (r)
                return r;
        }
        if (method === 'GET' && !sub) {
            const docs = this.find(entity, query, req.query.get('sort'), Number(req.query.get('limit') ?? 0), Number(req.query.get('skip') ?? 0));
            return ok(docs.map((d) => (0, local_query_js_1.project)(out(d), req.query.get('fields'))));
        }
        if (method === 'GET' && sub === 'v2' && more[0] === 'list') {
            const limit = Number(req.query.get('limit') ?? 100);
            const skip = Number(req.query.get('cursor') ?? 0);
            const docs = this.find(entity, query, req.query.get('sort'));
            const page = docs.slice(skip, skip + limit).map((d) => (0, local_query_js_1.project)(out(d), req.query.get('fields')));
            return ok({ items: page, next_cursor: skip + limit < docs.length ? String(skip + limit) : null });
        }
        if (method === 'GET' && sub === 'count')
            return ok({ count: this.find(entity, query).length });
        if (method === 'GET' && sub) {
            const doc = this.getOne(entity, sub);
            return doc ? ok(out(doc)) : fail(404, 'السجل غير موجود');
        }
        const body = (await req.json().catch(() => ({})));
        // who did it: every write carries the signed-in staff member
        const stampNew = (d) => (staff ? { ...d, created_by_staff: staff.name, created_by_staff_id: staff.id } : d);
        const stampEdit = (d) => {
            if (!staff)
                return d;
            const who = { updated_by_staff: staff.name, updated_by_staff_id: staff.id };
            // a Mongo-style update ($inc / $set …) only applies operator keys, so the stamp goes into $set
            if (Object.keys(d).some((k) => k.startsWith('$')))
                return { ...d, $set: { ...(d.$set ?? {}), ...who } };
            return { ...d, ...who };
        };
        const one = (body ?? {});
        if (method === 'POST' && !sub) {
            const r = refuse(one, null);
            if (r)
                return r;
        }
        if (method === 'POST' && (sub === 'bulk' || sub === 'upsert')) {
            const list = sub === 'bulk' ? (Array.isArray(body) ? body : []) : (one.records ?? []);
            for (const item of list) {
                const r = refuse(item, null, 'POST');
                if (r)
                    return r;
            }
        }
        if (method === 'PUT' && sub && sub !== 'bulk') {
            const r = refuse(one, this.getOne(entity, sub));
            if (r)
                return r;
        }
        if (method === 'PUT' && sub === 'bulk') {
            for (const item of Array.isArray(body) ? body : []) {
                const r = refuse(item, this.getOne(entity, String(item.id)));
                if (r)
                    return r;
            }
        }
        if (method === 'PATCH') {
            const r = refuse(one.data ?? {}, null, 'PUT');
            if (r)
                return r;
        }
        if (method === 'DELETE') {
            const r = refuse(one, sub ? this.getOne(entity, sub) : null);
            if (r)
                return r;
        }
        // cash handed over by a delivery driver is recorded once per order: a second collection is refused
        if (entity === 'WalletTransaction' && method === 'POST' && !sub && one.source === 'driver_cash' && one.order_id && this.find('WalletTransaction', { source: 'driver_cash', order_id: one.order_id }).some((t) => !one.split_group || t.split_group !== one.split_group))
            return fail(409, 'تم استلام نقدية هذا الطلب من الطيار من قبل');
        if (entity === 'Order' && method === 'PUT' && sub && one.cash_collected === true && this.getOne(entity, sub)?.cash_collected === true)
            return fail(409, 'تم استلام نقدية هذا الطلب من الطيار من قبل');
        if (method === 'POST' && !sub) {
            const created = this.insert(entity, stampNew(entity === 'Order' ? this.uniqueInvoice((body ?? {}), '') : (body ?? {})), user);
            this.auditManagedMutation(staff, 'إضافة سجل', entity, created);
            // A new restaurant starts with a cash drawer so the cashier can take payments right away.
            if (entity === 'Restaurant' && !this.find('PaymentMethod', { restaurant_id: created.id, type: 'cash' }).length) {
                this.insert('PaymentMethod', { name: 'الخزينة النقدية', type: 'cash', balance: 0, phone: '', active: true, restaurant_id: created.id }, user);
            }
            // TEMPORARY (customer demo copy): the first restaurant on an empty install starts with a full menu.
            if (entity === 'Restaurant' && demo_menu_js_1.DEMO_MENU_ENABLED && !this.find('Product', {}).length && !this.find('Category', {}).length) {
                this.db.transaction(() => (0, demo_menu_js_1.seedDemoMenu)((name, doc) => this.insert(name, doc, user), String(created.id)))();
            }
            return ok(created);
        }
        if (method === 'POST' && sub === 'bulk') {
            const list = Array.isArray(body) ? body : [];
            const created = this.db.transaction(() => list.map((item) => this.insert(entity, stampNew(item), user)))();
            if (created.length)
                this.auditManagedMutation(staff, 'إضافة مجموعة سجلات', entity, { name: created.length + ' سجل' });
            return ok(created);
        }
        if (method === 'PUT' && sub === 'bulk') {
            const list = Array.isArray(body) ? body : [];
            const updated = this.db.transaction(() => list.flatMap((item) => {
                const existing = this.getOne(entity, String(item.id));
                return existing ? [this.save(entity, (0, local_query_js_1.applyUpdate)(existing, stampEdit(this.strip(item))))] : [];
            }))();
            if (updated.length)
                this.auditManagedMutation(staff, 'تعديل مجموعة سجلات', entity, { name: updated.length + ' سجل' });
            return ok(updated);
        }
        if (method === 'PUT' && sub) {
            const existing = this.getOne(entity, sub);
            if (!existing)
                return fail(404, 'السجل غير موجود');
            let change = this.strip((body ?? {}));
            // an older open delivery / dine-in order saved without an invoice number gets one now
            if (entity === 'Order' && !existing.invoice_number && !change.invoice_number && !Object.keys(change).some((k) => k.startsWith('$')) && ['delivery', 'dine_in'].includes(String(change.type ?? existing.type)) && !['cancelled'].includes(String(change.status ?? existing.status)))
                change = { ...change, invoice_number: this.nextNumber('invoice') };
            const saved = this.save(entity, (0, local_query_js_1.applyUpdate)(existing, stampEdit(entity === 'Order' ? this.uniqueInvoice(change, sub) : change)));
            this.auditManagedMutation(staff, 'تعديل سجل', entity, saved);
            return ok(saved);
        }
        if (method === 'DELETE' && sub) {
            // nothing disappears without a trace: the log keeps who deleted it and a copy of the record
            const gone = this.getOne(entity, sub);
            if (gone && entity !== 'AuditLog' && entity !== 'KitchenTicket')
                this.audit(staff, 'حذف سجل', `${entity} ${String(gone.invoice_number ?? gone.refund_number ?? gone.name ?? gone.description ?? sub)}`, entity, sub, { snapshot: gone });
            this.db.prepare('DELETE FROM app_records WHERE entity=? AND id=?').run(entity, sub);
            this.changed(entity, 'delete', sub, null);
            return ok({});
        }
        if (method === 'DELETE' && !sub) {
            const targets = this.find(entity, (body ?? {}));
            if (targets.length && entity !== 'AuditLog' && entity !== 'KitchenTicket')
                this.audit(staff, 'حذف مجموعة سجلات', `${entity}: ${targets.length} سجل`, entity, '', { snapshot_ids: targets.map((d) => d.id) });
            const del = this.db.prepare('DELETE FROM app_records WHERE entity=? AND id=?');
            this.db.transaction(() => targets.forEach((d) => del.run(entity, String(d.id))))();
            targets.forEach((d) => this.changed(entity, 'delete', String(d.id), null));
            return ok({ deleted: targets.length });
        }
        if (method === 'PATCH' && sub === 'update-many') {
            const { query: filter, data } = (body ?? {});
            const targets = this.find(entity, filter ?? {});
            this.db.transaction(() => targets.forEach((d) => this.save(entity, (0, local_query_js_1.applyUpdate)(d, stampEdit(data ?? {})))))();
            if (targets.length)
                this.auditManagedMutation(staff, 'تعديل مجموعة سجلات', entity, { name: targets.length + ' سجل' });
            return ok({ updated: targets.length });
        }
        if (method === 'POST' && sub === 'upsert') {
            const { records, key } = (body ?? {});
            const out = this.db.transaction(() => (records ?? []).map((record) => {
                const existing = key ? this.find(entity, { [key]: record[key] })[0] : null;
                return existing ? this.save(entity, { ...existing, ...stampEdit(this.strip(record)) }) : this.insert(entity, stampNew(record), user);
            }))();
            if (out.length)
                this.auditManagedMutation(staff, 'مزامنة سجلات', entity, { name: out.length + ' سجل' });
            return ok(out);
        }
        if (method === 'POST' && sub === 'aggregate')
            return ok([]);
        return fail(405, 'Unsupported operation');
    }
    async usersEntity(method, sub, req, user, query) {
        if (sub === 'me') {
            if (!user)
                return { status: 401, body: { message: 'Authentication required', extra_data: { reason: 'auth_required' } } };
            if (method === 'PUT') {
                const patch = this.strip((await req.json().catch(() => ({}))));
                delete patch.email;
                delete patch.role;
                const row = this.db.prepare('SELECT data FROM app_users WHERE id=?').get(String(user.id));
                const data = { ...JSON.parse(row.data), ...patch };
                this.db.prepare('UPDATE app_users SET data=?, updated_date=? WHERE id=?').run(JSON.stringify(data), now(), String(user.id));
                return ok({ ...user, ...data });
            }
            return ok(user);
        }
        if (method === 'GET') {
            const rows = this.db.prepare('SELECT id, email, data, created_date, updated_date FROM app_users').all();
            return ok((0, local_query_js_1.sortDocs)(rows.map((r) => this.userDoc(r)).filter((d) => (0, local_query_js_1.matches)(d, query)), req.query.get('sort')));
        }
        return fail(405, 'Unsupported operation');
    }
    async integrations(rest, req) {
        const name = rest.at(-1);
        if (name === 'UploadFile') {
            const form = await req.formData();
            const file = form.get('file');
            if (!file || typeof file === 'string')
                return fail(400, 'لم يتم إرسال ملف');
            if (file.size > 15 * 1024 * 1024)
                return fail(400, 'حجم الملف كبير جداً');
            const id = `${newId()}${(file.name.match(/\.[A-Za-z0-9]{1,6}$/) ?? [''])[0].toLowerCase()}`;
            this.db.prepare('INSERT INTO app_files(id,name,mime,content,created_at) VALUES (?,?,?,?,?)').run(id, file.name, file.type || 'application/octet-stream', Buffer.from(await file.arrayBuffer()), now());
            return ok({ file_url: `/files/${id}` });
        }
        if (name === 'SendEmail')
            return fail(400, 'إرسال البريد غير متاح دون إنترنت');
        return fail(400, 'هذه الخدمة تحتاج إنترنت وغير متاحة في النسخة المحلية');
    }
}
exports.LocalBackend = LocalBackend;
