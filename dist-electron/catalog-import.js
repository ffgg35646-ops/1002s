"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.importCatalogItems = importCatalogItems;
function importCatalogItems(sqlite, rows, actorId, writeAudit) {
    return sqlite.transaction(() => {
        let created = 0;
        let updated = 0;
        for (const row of rows) {
            const category = row.categoryName ? sqlite.prepare('SELECT id FROM categories WHERE name=? AND active=1 AND deleted_at IS NULL').get(row.categoryName) : undefined;
            if (row.categoryName && !category)
                throw new Error(`القسم غير موجود للصنف ${row.name}: ${row.categoryName}`);
            const existing = sqlite.prepare('SELECT id FROM items WHERE code=? AND deleted_at IS NULL').get(row.code);
            if (existing) {
                sqlite.prepare('UPDATE items SET name=?,category_id=?,cost_minor=?,price_minor=?,inventory_type=?,unit=?,reorder_level=? WHERE id=?').run(row.name, category?.id ?? null, Math.round(row.cost * 100), Math.round(row.price * 100), row.inventoryType, row.unit, row.reorderLevel, existing.id);
                updated++;
            }
            else {
                sqlite.prepare('INSERT INTO items(code,name,category_id,cost_minor,price_minor,inventory_type,unit,stock_quantity,reorder_level,button_color) VALUES(?,?,?,?,?,?,?,0,?,?)').run(row.code, row.name, category?.id ?? null, Math.round(row.cost * 100), Math.round(row.price * 100), row.inventoryType, row.unit, row.reorderLevel, '#5278e8');
                created++;
            }
        }
        writeAudit(actorId, { rows: rows.length, created, updated, stockBalancesChanged: false });
        return { created, updated };
    })();
}
