CREATE TABLE IF NOT EXISTS order_line_recipe_components (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_line_id INTEGER NOT NULL REFERENCES order_lines(id) ON DELETE CASCADE,
  raw_material_id INTEGER REFERENCES raw_materials(id) ON DELETE SET NULL,
  material_name TEXT NOT NULL,
  unit TEXT NOT NULL,
  quantity_per_item REAL NOT NULL CHECK (quantity_per_item > 0),
  unit_cost_minor INTEGER NOT NULL CHECK (unit_cost_minor >= 0)
);
CREATE INDEX IF NOT EXISTS idx_order_line_recipe_components_line ON order_line_recipe_components(order_line_id);
