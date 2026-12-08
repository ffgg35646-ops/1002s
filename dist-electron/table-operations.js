"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.transferActiveTableOrders = transferActiveTableOrders;
function transferActiveTableOrders(db, fromTableId, toTableId, userId, writeAudit) {
    if (fromTableId === toTableId)
        throw new Error('اختر طاولة مختلفة للنقل أو الدمج');
    return db.transaction(() => {
        const getTable = db.prepare('SELECT id,name FROM tables WHERE id=? AND active=1');
        const from = getTable.get(fromTableId);
        const to = getTable.get(toTableId);
        if (!from || !to)
            throw new Error('إحدى الطاولتين غير موجودة أو غير مفعّلة');
        const uniqueSourceName = db.prepare('SELECT COUNT(*) AS count FROM tables WHERE name=?').get(from.name).count === 1;
        const update = db.prepare(`UPDATE orders SET table_id=?,table_label=?
      WHERE type='dine_in' AND status IN ('pending','preparing','ready')
        AND (table_id=? OR (table_id IS NULL AND table_label=? AND ?=1))`);
        const result = update.run(to.id, to.name, from.id, from.name, uniqueSourceName ? 1 : 0);
        if (!result.changes)
            throw new Error('لا توجد طلبات صالة مفتوحة على الطاولة المصدر');
        writeAudit(userId, 'نقل أو دمج طلبات الطاولات', 'orders', String(from.id), { fromName: from.name, toTableId: to.id, toName: to.name, movedOrders: result.changes });
        return { fromName: from.name, toName: to.name, movedOrders: result.changes };
    })();
}
