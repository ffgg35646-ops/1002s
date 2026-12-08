"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isFinancial = exports.canAny = exports.ROLE_DEFAULTS = exports.INHERIT = exports.PERMISSIONS = void 0;
exports.permissionsOf = permissionsOf;
exports.can = can;
exports.migratePermissions = migratePermissions;
exports.dropsItems = dropsItems;
exports.refusal = refusal;
/** Every permission key with its label (the users screen shows the same list). */
exports.PERMISSIONS = {
    pos: 'عرض شاشة البيع',
    create_sale: 'إنشاء فاتورة بيع',
    sell_takeaway: 'البيع تيك أواي',
    sell_dine_in: 'البيع صالة',
    sell_delivery: 'البيع دليفري',
    cashier_only: 'الكاشير — شاشة البيع فقط',
    edit_invoices: 'تعديل الفواتير',
    delete_invoices: 'حذف / إلغاء فاتورة',
    delete_cart_item: 'حذف صنف من السلة قبل الحفظ',
    cancel_item_takeaway: 'إلغاء صنف من طلب تيك أواي محفوظ',
    cancel_item_dine_in: 'إلغاء صنف من طلب صالة محفوظ',
    cancel_item_delivery: 'إلغاء صنف من طلب دليفري محفوظ',
    delete_order_takeaway: 'حذف / إلغاء طلب تيك أواي',
    delete_order_dine_in: 'حذف / إلغاء طلب صالة',
    delete_order_delivery: 'حذف / إلغاء طلب دليفري',
    refunds: 'المرتجعات',
    discounts: 'الخصومات',
    edit_prices: 'تعديل الأسعار',
    reports: 'التقارير',
    shift_report: 'عرض تقرير الوردية',
    close_shift: 'إغلاق الوردية',
    accounts: 'حسابات العملاء',
    supplier_accounts: 'حسابات الموردين',
    purchases: 'تسجيل المشتريات',
    expenses: 'المصروفات',
    payment_methods: 'طرق الدفع والخزينة',
    print_settings: 'إعدادات الطباعة',
    settings: 'الإعدادات',
    users: 'المستخدمون والصلاحيات',
};
/** A key added after a user was saved takes the value of the key it grew out of (one-time data migration). */
exports.INHERIT = {
    create_sale: 'pos', sell_takeaway: 'pos', sell_dine_in: 'pos', sell_delivery: 'pos', shift_report: 'shifts', close_shift: 'pos',
    delete_invoices: 'edit_invoices', supplier_accounts: 'accounts', purchases: 'products', edit_prices: 'products', discounts: 'products',
    print_settings: 'settings', cashier_only: null,
    // deleting / cancelling items was open to everyone at the sale screen before these keys existed
    delete_cart_item: 'pos', cancel_item_takeaway: 'pos', cancel_item_dine_in: 'pos', cancel_item_delivery: 'pos',
    // deleting a whole order was the «حذف / إلغاء فاتورة» permission before it was split by sale type
    delete_order_takeaway: 'delete_invoices', delete_order_dine_in: 'delete_invoices', delete_order_delivery: 'delete_invoices',
};
/** Users saved without their own permission list use their role's defaults. */
exports.ROLE_DEFAULTS = {
    cashier: { pos: true, create_sale: true, sell_takeaway: true, sell_dine_in: true, sell_delivery: true, close_shift: true, refunds: false, expenses: false, delete_cart_item: true, cancel_item_takeaway: true, cancel_item_dine_in: true, cancel_item_delivery: true },
    waiter: { pos: true, halls: true, kitchen: true, create_sale: true, sell_dine_in: true, delete_cart_item: true, cancel_item_dine_in: true },
    kitchen: { pos: true, kitchen: true },
    delivery: { pos: true, delivery: true, create_sale: true, sell_delivery: true, delete_cart_item: true, cancel_item_delivery: true },
};
function permissionsOf(staff) {
    const own = staff.permissions;
    return own && typeof own === 'object' && Object.keys(own).length ? own : exports.ROLE_DEFAULTS[String(staff.role)] ?? {};
}
/** Same rule as the app: a manager has everything not switched off, anyone else only what is switched on. */
function can(staff, perm) {
    if (!staff || staff.active === false)
        return false;
    const p = permissionsOf(staff);
    if (staff.role === 'manager')
        return perm === 'cashier_only' ? false : p[perm] !== false; // a manager is never locked to the cashier screen
    return p[perm] === true;
}
const canAny = (staff, perms) => perms.some((p) => can(staff, p));
exports.canAny = canAny;
/** Fills keys a saved permission list does not have yet; returns null when nothing changes. */
function migratePermissions(staff) {
    const own = staff.permissions;
    if (!own || typeof own !== 'object' || !Object.keys(own).length)
        return null;
    const next = { ...own };
    let changed = false;
    for (const [key, parent] of Object.entries(exports.INHERIT)) {
        if (key in next)
            continue;
        next[key] = parent ? (staff.role === 'manager' ? own[parent] !== false : own[parent] === true) : false;
        changed = true;
    }
    return changed ? next : null;
}
const COUNTER = /_counter$/;
const SALE_TYPE = { takeaway: 'sell_takeaway', dine_in: 'sell_dine_in', delivery: 'sell_delivery' };
const CANCEL_ITEM = { takeaway: 'cancel_item_takeaway', dine_in: 'cancel_item_dine_in', delivery: 'cancel_item_delivery' };
const DELETE_ORDER = { takeaway: 'delete_order_takeaway', dine_in: 'delete_order_dine_in', delivery: 'delete_order_delivery' };
/** Cancellations the system makes itself (merging bills, held orders at shift close, the manager's reset of open orders). */
const SYSTEM_CANCEL = /^(دمج|إغلاق وردية|إنهاء الطلبات المفتوحة)/;
const OPEN_ORDER = new Set(['new', 'in_kitchen', 'preparing', 'ready', 'out_for_delivery', 'held']);
/** True when an update takes items (or part of their quantity) out of an order. */
function dropsItems(before, after) {
    const key = (l) => String(l.product_id || l.name || '') + '|' + String(l.size_name || '');
    const left = new Map();
    for (const l of (Array.isArray(before) ? before : []))
        left.set(key(l), (left.get(key(l)) ?? 0) + (Number(l.quantity) || 0));
    for (const l of (Array.isArray(after) ? after : []))
        left.set(key(l), (left.get(key(l)) ?? 0) - (Number(l.quantity) || 0));
    return [...left.values()].some((q) => q > 0.0001);
}
const FINANCIAL = new Set(['WalletTransaction', 'Refund', 'ShiftExpenses', 'AccountEntry', 'SalaryPayment', 'DriverSettlement', 'Shift', 'Installment', 'EmpAdvance']);
const PRICE_FIELDS = ['price', 'sizes', 'add_ons', 'prices'];
const STOCK_FIELDS = new Set(['stock', 'current_stock', 'sold_count']);
const STAMP_FIELDS = new Set(['updated_by_staff', 'updated_by_staff_id', 'updated_date', 'updated_by']);
/** The fields an update touches, looking inside $set / $inc / … as well. */
function touched(body) {
    const out = [];
    for (const [k, v] of Object.entries(body)) {
        if (k.startsWith('$') && v && typeof v === 'object')
            out.push(...Object.keys(v));
        else
            out.push(k);
    }
    return out.filter((k) => !STAMP_FIELDS.has(k));
}
const TABLE_SERVICE = new Set(['status', 'opened_time', 'guests', 'captain_name', 'customer_name', 'customer_phone', 'hall_id', 'hall_name', 'current_order_id']);
const only = (body, allowed) => { const t = touched(body); return t.length > 0 && t.every((k) => allowed.has(k)); };
/**
 * What a request needs. Returns null when it is allowed, or the Arabic reason it is refused.
 * Reads are open except the private ones; writes follow the table below. Before any staff exists
 * (first run, setup) everything is allowed so the restaurant and its first manager can be created.
 */
function refusal(staff, c) {
    if (c.staffCount === 0)
        return null;
    const { method, entity, body, existing } = c;
    const write = method !== 'GET';
    const need = (perms, what) => ((0, exports.canAny)(staff, perms) ? null : staff ? `لا تملك صلاحية ${what}` : 'سجّل الدخول أولاً');
    if (!write) {
        if (['Employee', 'Attendance', 'EmpAdvance', 'SalaryPayment'].includes(entity))
            return need(['payroll'], 'الموظفين والمرتبات');
        if (entity === 'AccountEntry' || entity === 'Installment')
            return need(['accounts', 'supplier_accounts'], 'حسابات العملاء والموردين');
        if (entity === 'AuditLog' || entity === 'Role')
            return need(['users', 'reports'], 'سجل المراجعة');
        return null;
    }
    if (method === 'DELETE' && FINANCIAL.has(entity))
        return need(['users'], 'حذف الحركات المالية (للمدير فقط)');
    switch (entity) {
        case 'Staff':
        case 'Role': return need(['users'], 'إدارة المستخدمين والصلاحيات');
        case 'AppSettings': {
            const key = String(body.key ?? existing?.key ?? '');
            if (COUNTER.test(key))
                return null;
            if (key === 'print_config' || key === 'print_ports')
                return need(['print_settings', 'settings'], 'إعدادات الطباعة');
            return need(['settings'], 'إعدادات النظام');
        }
        case 'Order':
            if (method === 'DELETE') {
                const key = DELETE_ORDER[String(existing?.type ?? '')];
                return need([key || 'delete_invoices'], 'حذف هذا النوع من الطلبات');
            }
            // cancelling a whole order: the permission of its sale type, with a reason
            if (method === 'PUT' && body.status === 'cancelled' && existing && existing.status !== 'cancelled') {
                const reason = String(body.cancelled_reason ?? '').trim();
                if (!SYSTEM_CANCEL.test(reason)) {
                    const key = DELETE_ORDER[String(existing.type ?? '')];
                    const r = need([key || 'delete_invoices'], 'حذف / إلغاء هذا النوع من الطلبات');
                    if (r)
                        return r;
                    if (!reason)
                        return 'اكتب سبب إلغاء الطلب';
                }
            }
            if (method === 'POST') {
                const type = SALE_TYPE[String(body.type ?? '')];
                return need(['create_sale'], 'إنشاء فاتورة بيع') ?? (type ? need([type], 'هذا النوع من البيع') : null);
            }
            // cancelling items of a saved order that is not paid yet needs the permission of its sale type
            if (method === 'PUT' && Array.isArray(body.items) && existing && OPEN_ORDER.has(String(existing.status)) && dropsItems(existing.items, body.items)) {
                const key = CANCEL_ITEM[String(existing.type ?? '')];
                const r = key ? need([key], 'إلغاء صنف من طلب محفوظ') : null;
                if (r)
                    return r;
            }
            // giving an order to a driver / switching its driver belongs to the delivery screens
            if (body.delivery_driver_id !== undefined && String(body.delivery_driver_id ?? '') !== String(existing?.delivery_driver_id ?? '') && body.delivery_driver_id)
                return need(['delivery'], 'توزيع الطلبات على الطيارين');
            // turning an order into another sale type needs that type too
            if (body.type !== undefined && body.type !== existing?.type) {
                const type = SALE_TYPE[String(body.type ?? '')];
                return type ? need([type], 'هذا النوع من البيع') : null;
            }
            return null;
        case 'Refund': return method === 'POST' ? need(['refunds'], 'المرتجعات') : need(['users'], 'تعديل المرتجعات');
        case 'ShiftExpenses': return need(['expenses', 'payroll'], 'المصروفات');
        case 'RawMaterialPurchase':
        case 'Purchase': return need(['purchases'], 'تسجيل المشتريات');
        case 'Supplier': return need(['purchases', 'supplier_accounts'], 'الموردين');
        case 'Discount': return need(['discounts'], 'الخصومات');
        case 'AccountEntry':
        case 'Installment': {
            const party = String(body.party_type ?? existing?.party_type ?? '');
            if (body.source === 'purchase' || existing?.source === 'purchase')
                return need(['purchases', 'supplier_accounts'], 'حسابات الموردين');
            return party === 'supplier' ? need(['supplier_accounts'], 'حسابات الموردين') : need(['accounts'], 'حسابات العملاء');
        }
        case 'Employee':
        case 'Attendance':
        case 'EmpAdvance':
        case 'SalaryPayment': return need(['payroll'], 'الموظفين والمرتبات');
        case 'Captain': return need(['captains'], 'الكباتن');
        case 'DeliveryDriver':
        case 'DeliveryZone': return need(['delivery', 'settings'], 'الدليفري والطيارين');
        case 'PaymentMethod': return method === 'PUT' ? null : need(['payment_methods'], 'طرق الدفع والخزينة');
        case 'Shift':
            if (method === 'PUT' && body.status === 'closed')
                return need(['close_shift'], 'إغلاق الوردية');
            return null;
        case 'Product':
        case 'Category':
        case 'Combo': {
            if (method === 'PUT' && only(body, STOCK_FIELDS))
                return staff ? null : 'سجّل الدخول أولاً'; // stock movements from sales (any signed-in staff)
            if (method === 'PUT' && only(body, new Set(['cost'])))
                return need(['products', 'purchases'], 'تكلفة الأصناف'); // recipe cost after a purchase
            const fields = touched(body);
            return need(['products'], 'الأصناف') ?? (PRICE_FIELDS.some((f) => fields.includes(f)) && method !== 'POST' ? need(['edit_prices'], 'تعديل الأسعار') : null);
        }
        case 'RawMaterial':
            if (method === 'PUT' && only(body, STOCK_FIELDS))
                return staff ? null : 'سجّل الدخول أولاً';
            return need(['products', 'purchases'], 'المواد الخام');
        case 'Restaurant':
        case 'Device': return need(['settings'], 'إعدادات النظام');
        case 'Hall': return need(['halls'], 'إدارة الصالات والطاولات');
        case 'Table':
            // opening / closing / moving a table during service is part of selling; its number, seats and layout are management
            if (method === 'PUT' && only(body, TABLE_SERVICE))
                return need(['halls', 'sell_dine_in', 'pos'], 'الطاولات');
            return need(['halls'], 'إدارة الصالات والطاولات');
        default: return null;
    }
}
const isFinancial = (entity) => FINANCIAL.has(entity) || entity === 'Order';
exports.isFinancial = isFinancial;
