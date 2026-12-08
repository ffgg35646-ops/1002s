CREATE TABLE IF NOT EXISTS order_line_addons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_line_id INTEGER NOT NULL REFERENCES order_lines(id) ON DELETE CASCADE,
  addon_id INTEGER REFERENCES item_addons(id) ON DELETE SET NULL,
  addon_name TEXT NOT NULL,
  price_minor INTEGER NOT NULL CHECK (price_minor >= 0)
);
CREATE INDEX IF NOT EXISTS idx_order_line_addons_line ON order_line_addons(order_line_id);
