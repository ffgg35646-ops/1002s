ALTER TABLE orders ADD COLUMN table_id INTEGER REFERENCES tables(id);

UPDATE orders
SET table_id = (
  SELECT MIN(t.id)
  FROM tables t
  WHERE t.name = orders.table_label
    AND (SELECT COUNT(*) FROM tables same_name WHERE same_name.name = orders.table_label) = 1
)
WHERE type = 'dine_in' AND table_label <> '';

CREATE INDEX IF NOT EXISTS idx_orders_table_status ON orders(table_id, status);
