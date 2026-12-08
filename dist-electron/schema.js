"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.supplierPayments = exports.expenses = exports.returns = exports.walletTransactions = exports.payments = exports.orderLineRecipeComponents = exports.orderLineAddons = exports.orderLines = exports.invoices = exports.orders = exports.suppliers = exports.wallets = exports.rawMaterials = exports.itemAddons = exports.items = exports.categories = exports.shifts = exports.auditLog = exports.settings = exports.rolePermissions = exports.users = void 0;
const sqlite_core_1 = require("drizzle-orm/sqlite-core");
exports.users = (0, sqlite_core_1.sqliteTable)('users', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    name: (0, sqlite_core_1.text)('name').notNull(),
    code: (0, sqlite_core_1.text)('code').notNull().unique(),
    passwordHash: (0, sqlite_core_1.text)('password_hash').notNull(),
    role: (0, sqlite_core_1.text)('role').notNull(),
    active: (0, sqlite_core_1.integer)('active', { mode: 'boolean' }).notNull().default(true),
    mustChangePassword: (0, sqlite_core_1.integer)('must_change_password', { mode: 'boolean' }).notNull().default(false),
    deletedAt: (0, sqlite_core_1.text)('deleted_at'),
    createdAt: (0, sqlite_core_1.text)('created_at').notNull(),
    updatedAt: (0, sqlite_core_1.text)('updated_at').notNull(),
});
exports.rolePermissions = (0, sqlite_core_1.sqliteTable)('roles_permissions', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    userId: (0, sqlite_core_1.integer)('user_id').notNull().references(() => exports.users.id),
    permission: (0, sqlite_core_1.text)('permission').notNull(),
    allowed: (0, sqlite_core_1.integer)('allowed', { mode: 'boolean' }).notNull().default(false),
});
exports.settings = (0, sqlite_core_1.sqliteTable)('settings', {
    key: (0, sqlite_core_1.text)('key').primaryKey(),
    value: (0, sqlite_core_1.text)('value').notNull(),
    updatedAt: (0, sqlite_core_1.text)('updated_at').notNull(),
});
exports.auditLog = (0, sqlite_core_1.sqliteTable)('audit_log', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    userId: (0, sqlite_core_1.integer)('user_id').references(() => exports.users.id),
    action: (0, sqlite_core_1.text)('action').notNull(),
    entity: (0, sqlite_core_1.text)('entity').notNull(),
    entityId: (0, sqlite_core_1.text)('entity_id'),
    reason: (0, sqlite_core_1.text)('reason'),
    details: (0, sqlite_core_1.text)('details'),
    createdAt: (0, sqlite_core_1.text)('created_at').notNull(),
});
exports.shifts = (0, sqlite_core_1.sqliteTable)('shifts', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    userId: (0, sqlite_core_1.integer)('user_id').notNull().references(() => exports.users.id),
    openingCash: (0, sqlite_core_1.integer)('opening_cash').notNull().default(0),
    closingCash: (0, sqlite_core_1.integer)('closing_cash'),
    openedAt: (0, sqlite_core_1.text)('opened_at').notNull(),
    closedAt: (0, sqlite_core_1.text)('closed_at'),
    status: (0, sqlite_core_1.text)('status').notNull().default('open'),
});
exports.categories = (0, sqlite_core_1.sqliteTable)('categories', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    name: (0, sqlite_core_1.text)('name').notNull().unique(),
    color: (0, sqlite_core_1.text)('color').notNull().default('#4f74e8'),
    sortOrder: (0, sqlite_core_1.integer)('sort_order').notNull().default(0),
    active: (0, sqlite_core_1.integer)('active', { mode: 'boolean' }).notNull().default(true),
    deletedAt: (0, sqlite_core_1.text)('deleted_at'),
});
exports.items = (0, sqlite_core_1.sqliteTable)('items', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    code: (0, sqlite_core_1.text)('code').unique(),
    name: (0, sqlite_core_1.text)('name').notNull(),
    categoryId: (0, sqlite_core_1.integer)('category_id').references(() => exports.categories.id),
    costMinor: (0, sqlite_core_1.integer)('cost_minor').notNull().default(0),
    priceMinor: (0, sqlite_core_1.integer)('price_minor').notNull(),
    inventoryType: (0, sqlite_core_1.text)('inventory_type').notNull().default('none'),
    unit: (0, sqlite_core_1.text)('unit').notNull().default('قطعة'),
    stockQuantity: (0, sqlite_core_1.real)('stock_quantity').notNull().default(0),
    reorderLevel: (0, sqlite_core_1.real)('reorder_level').notNull().default(0),
    buttonColor: (0, sqlite_core_1.text)('button_color').notNull().default('#5278e8'),
    active: (0, sqlite_core_1.integer)('active', { mode: 'boolean' }).notNull().default(true),
    deletedAt: (0, sqlite_core_1.text)('deleted_at'),
});
exports.itemAddons = (0, sqlite_core_1.sqliteTable)('item_addons', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    itemId: (0, sqlite_core_1.integer)('item_id').notNull().references(() => exports.items.id),
    name: (0, sqlite_core_1.text)('name').notNull(),
    priceMinor: (0, sqlite_core_1.integer)('price_minor').notNull().default(0),
    active: (0, sqlite_core_1.integer)('active', { mode: 'boolean' }).notNull().default(true),
});
exports.rawMaterials = (0, sqlite_core_1.sqliteTable)('raw_materials', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    name: (0, sqlite_core_1.text)('name').notNull().unique(),
    unit: (0, sqlite_core_1.text)('unit').notNull().default('كجم'),
    stockQuantity: (0, sqlite_core_1.real)('stock_quantity').notNull().default(0),
    reorderLevel: (0, sqlite_core_1.real)('reorder_level').notNull().default(0),
    avgCostMinor: (0, sqlite_core_1.integer)('avg_cost_minor').notNull().default(0),
    active: (0, sqlite_core_1.integer)('active', { mode: 'boolean' }).notNull().default(true),
    deletedAt: (0, sqlite_core_1.text)('deleted_at'),
});
exports.wallets = (0, sqlite_core_1.sqliteTable)('wallets', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    name: (0, sqlite_core_1.text)('name').notNull().unique(),
    type: (0, sqlite_core_1.text)('type').notNull(),
    accountNumber: (0, sqlite_core_1.text)('account_number').notNull().default(''),
    balanceMinor: (0, sqlite_core_1.integer)('balance_minor').notNull().default(0),
    active: (0, sqlite_core_1.integer)('active', { mode: 'boolean' }).notNull().default(true),
    deletedAt: (0, sqlite_core_1.text)('deleted_at'),
});
exports.suppliers = (0, sqlite_core_1.sqliteTable)('suppliers', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    name: (0, sqlite_core_1.text)('name').notNull(),
    phone: (0, sqlite_core_1.text)('phone').notNull().default(''),
    address: (0, sqlite_core_1.text)('address').notNull().default(''),
    balanceMinor: (0, sqlite_core_1.integer)('balance_minor').notNull().default(0),
    active: (0, sqlite_core_1.integer)('active', { mode: 'boolean' }).notNull().default(true),
    deletedAt: (0, sqlite_core_1.text)('deleted_at'),
});
exports.orders = (0, sqlite_core_1.sqliteTable)('orders', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    orderDate: (0, sqlite_core_1.text)('order_date').notNull(),
    orderNo: (0, sqlite_core_1.integer)('order_no').notNull(),
    type: (0, sqlite_core_1.text)('type').notNull(),
    tableId: (0, sqlite_core_1.integer)('table_id'),
    tableLabel: (0, sqlite_core_1.text)('table_label').notNull().default(''),
    customerName: (0, sqlite_core_1.text)('customer_name').notNull().default(''),
    notes: (0, sqlite_core_1.text)('notes').notNull().default(''),
    subtotalMinor: (0, sqlite_core_1.integer)('subtotal_minor').notNull(),
    discountMinor: (0, sqlite_core_1.integer)('discount_minor').notNull().default(0),
    serviceMinor: (0, sqlite_core_1.integer)('service_minor').notNull().default(0),
    taxMinor: (0, sqlite_core_1.integer)('tax_minor').notNull().default(0),
    totalMinor: (0, sqlite_core_1.integer)('total_minor').notNull(),
    status: (0, sqlite_core_1.text)('status').notNull().default('pending'),
    userId: (0, sqlite_core_1.integer)('user_id').notNull().references(() => exports.users.id),
    shiftId: (0, sqlite_core_1.integer)('shift_id').references(() => exports.shifts.id),
    createdAt: (0, sqlite_core_1.text)('created_at').notNull(),
});
exports.invoices = (0, sqlite_core_1.sqliteTable)('invoices', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    invoiceNo: (0, sqlite_core_1.text)('invoice_no').notNull().unique(),
    orderId: (0, sqlite_core_1.integer)('order_id').notNull().unique().references(() => exports.orders.id),
    paidMinor: (0, sqlite_core_1.integer)('paid_minor').notNull().default(0),
    createdAt: (0, sqlite_core_1.text)('created_at').notNull(),
});
exports.orderLines = (0, sqlite_core_1.sqliteTable)('order_lines', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    orderId: (0, sqlite_core_1.integer)('order_id').notNull().references(() => exports.orders.id),
    itemId: (0, sqlite_core_1.integer)('item_id').notNull().references(() => exports.items.id),
    itemName: (0, sqlite_core_1.text)('item_name').notNull(),
    quantity: (0, sqlite_core_1.real)('quantity').notNull(),
    unitPriceMinor: (0, sqlite_core_1.integer)('unit_price_minor').notNull(),
    unitCostMinor: (0, sqlite_core_1.integer)('unit_cost_minor').notNull(),
    lineTotalMinor: (0, sqlite_core_1.integer)('line_total_minor').notNull(),
    note: (0, sqlite_core_1.text)('note').notNull().default(''),
    inventoryTypeSnapshot: (0, sqlite_core_1.text)('inventory_type_snapshot'),
});
exports.orderLineAddons = (0, sqlite_core_1.sqliteTable)('order_line_addons', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    orderLineId: (0, sqlite_core_1.integer)('order_line_id').notNull().references(() => exports.orderLines.id, { onDelete: 'cascade' }),
    addonId: (0, sqlite_core_1.integer)('addon_id').references(() => exports.itemAddons.id, { onDelete: 'set null' }),
    addonName: (0, sqlite_core_1.text)('addon_name').notNull(),
    priceMinor: (0, sqlite_core_1.integer)('price_minor').notNull(),
});
exports.orderLineRecipeComponents = (0, sqlite_core_1.sqliteTable)('order_line_recipe_components', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    orderLineId: (0, sqlite_core_1.integer)('order_line_id').notNull().references(() => exports.orderLines.id, { onDelete: 'cascade' }),
    rawMaterialId: (0, sqlite_core_1.integer)('raw_material_id').references(() => exports.rawMaterials.id, { onDelete: 'set null' }),
    materialName: (0, sqlite_core_1.text)('material_name').notNull(),
    unit: (0, sqlite_core_1.text)('unit').notNull(),
    quantityPerItem: (0, sqlite_core_1.real)('quantity_per_item').notNull(),
    unitCostMinor: (0, sqlite_core_1.integer)('unit_cost_minor').notNull(),
});
exports.payments = (0, sqlite_core_1.sqliteTable)('payments', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    invoiceId: (0, sqlite_core_1.integer)('invoice_id').notNull().references(() => exports.invoices.id),
    walletId: (0, sqlite_core_1.integer)('wallet_id').notNull().references(() => exports.wallets.id),
    amountMinor: (0, sqlite_core_1.integer)('amount_minor').notNull(),
    payerName: (0, sqlite_core_1.text)('payer_name').notNull().default(''),
    createdAt: (0, sqlite_core_1.text)('created_at').notNull(),
});
exports.walletTransactions = (0, sqlite_core_1.sqliteTable)('wallet_transactions', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    walletId: (0, sqlite_core_1.integer)('wallet_id').notNull().references(() => exports.wallets.id),
    transactionType: (0, sqlite_core_1.text)('transaction_type').notNull(),
    amountMinor: (0, sqlite_core_1.integer)('amount_minor').notNull(),
    reference: (0, sqlite_core_1.text)('reference'),
    userId: (0, sqlite_core_1.integer)('user_id').references(() => exports.users.id),
    createdAt: (0, sqlite_core_1.text)('created_at').notNull(),
    shiftId: (0, sqlite_core_1.integer)('shift_id').references(() => exports.shifts.id),
});
exports.returns = (0, sqlite_core_1.sqliteTable)('returns', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    invoiceId: (0, sqlite_core_1.integer)('invoice_id').notNull().references(() => exports.invoices.id),
    walletId: (0, sqlite_core_1.integer)('wallet_id').notNull().references(() => exports.wallets.id),
    returnType: (0, sqlite_core_1.text)('return_type').notNull(),
    refundMinor: (0, sqlite_core_1.integer)('refund_minor').notNull(),
    reason: (0, sqlite_core_1.text)('reason').notNull(),
    userId: (0, sqlite_core_1.integer)('user_id').notNull().references(() => exports.users.id),
    createdAt: (0, sqlite_core_1.text)('created_at').notNull(),
});
exports.expenses = (0, sqlite_core_1.sqliteTable)('expenses', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    category: (0, sqlite_core_1.text)('category').notNull(),
    description: (0, sqlite_core_1.text)('description').notNull(),
    amountMinor: (0, sqlite_core_1.integer)('amount_minor').notNull(),
    walletId: (0, sqlite_core_1.integer)('wallet_id').notNull().references(() => exports.wallets.id),
    userId: (0, sqlite_core_1.integer)('user_id').notNull().references(() => exports.users.id),
    createdAt: (0, sqlite_core_1.text)('created_at').notNull(),
});
exports.supplierPayments = (0, sqlite_core_1.sqliteTable)('supplier_payments', {
    id: (0, sqlite_core_1.integer)('id').primaryKey({ autoIncrement: true }),
    supplierId: (0, sqlite_core_1.integer)('supplier_id').notNull().references(() => exports.suppliers.id),
    walletId: (0, sqlite_core_1.integer)('wallet_id').notNull().references(() => exports.wallets.id),
    amountMinor: (0, sqlite_core_1.integer)('amount_minor').notNull(),
    notes: (0, sqlite_core_1.text)('notes').notNull().default(''),
    userId: (0, sqlite_core_1.integer)('user_id').notNull().references(() => exports.users.id),
    createdAt: (0, sqlite_core_1.text)('created_at').notNull(),
});
