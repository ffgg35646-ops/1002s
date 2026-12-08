"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.saveRecipeSnapshot = saveRecipeSnapshot;
exports.loadRecipeSnapshot = loadRecipeSnapshot;
function saveRecipeSnapshot(db, orderLineId, components) {
    const insert = db.prepare(`INSERT INTO order_line_recipe_components
    (order_line_id,raw_material_id,material_name,unit,quantity_per_item,unit_cost_minor)
    VALUES (?,?,?,?,?,?)`);
    for (const component of components) {
        insert.run(orderLineId, component.rawMaterialId, component.materialName, component.unit, component.quantityPerItem, component.unitCostMinor);
    }
}
function loadRecipeSnapshot(db, orderLineId) {
    return db.prepare(`SELECT raw_material_id AS rawMaterialId,material_name AS materialName,unit,
    quantity_per_item AS quantityPerItem,unit_cost_minor AS unitCostMinor
    FROM order_line_recipe_components WHERE order_line_id=? ORDER BY id`).all(orderLineId);
}
