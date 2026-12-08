"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.importCustomers = importCustomers;
exports.importSuppliers = importSuppliers;
function importCustomers(sqlite, rows, actorId, writeAudit) {
    return sqlite.transaction(() => {
        let created = 0, updated = 0;
        for (const row of rows) {
            const existing = sqlite.prepare('SELECT id FROM customers WHERE phone=? AND deleted_at IS NULL').get(row.phone);
            if (existing) {
                sqlite.prepare('UPDATE customers SET name=?,address=? WHERE id=?').run(row.name, row.address, existing.id);
                updated++;
            }
            else {
                sqlite.prepare('INSERT INTO customers(name,phone,address) VALUES(?,?,?)').run(row.name, row.phone, row.address);
                created++;
            }
        }
        writeAudit(actorId, { type: 'customers', rows: rows.length, created, updated, financialFieldsChanged: false });
        return { created, updated };
    })();
}
function importSuppliers(sqlite, rows, actorId, writeAudit) {
    return sqlite.transaction(() => {
        let created = 0, updated = 0;
        for (const row of rows) {
            const existing = sqlite.prepare('SELECT id FROM suppliers WHERE name=? AND phone=? AND deleted_at IS NULL').get(row.name, row.phone);
            if (existing) {
                sqlite.prepare('UPDATE suppliers SET address=? WHERE id=?').run(row.address, existing.id);
                updated++;
            }
            else {
                sqlite.prepare('INSERT INTO suppliers(name,phone,address) VALUES(?,?,?)').run(row.name, row.phone, row.address);
                created++;
            }
        }
        writeAudit(actorId, { type: 'suppliers', rows: rows.length, created, updated, financialFieldsChanged: false });
        return { created, updated };
    })();
}
