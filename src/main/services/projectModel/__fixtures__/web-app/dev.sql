-- Seed for the `order` type. Tests build dev.db from this file into a temp copy;
-- dev.db itself is gitignored so no binary sits in the repo.
CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  customer_email TEXT NOT NULL,
  product_sku TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  total_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'shipped', 'refunded')),
  placed_at TEXT NOT NULL,
  notes TEXT
);
CREATE TABLE order_lines (
  order_id INTEGER NOT NULL REFERENCES orders(id),
  line_no INTEGER NOT NULL,
  sku TEXT NOT NULL,
  PRIMARY KEY (order_id, line_no)
) WITHOUT ROWID;
CREATE TABLE audit_log (message TEXT NOT NULL, at TEXT NOT NULL);
INSERT INTO orders (customer_email, product_sku, quantity, total_cents, status, placed_at, notes) VALUES
  ('ada@example.com', 'chef-knife', 1, 8900, 'paid', '2025-03-02T10:15:00Z', NULL),
  ('grace@example.com', 'whetstone', 2, 7000, 'shipped', '2025-03-03T08:00:00Z', 'Gift wrap'),
  ('alan@example.com', 'pruning-guide', 1, 900, 'pending', '2025-03-04T12:30:00Z', NULL);
INSERT INTO order_lines VALUES (1, 1, 'chef-knife'), (2, 1, 'whetstone'), (2, 2, 'whetstone');
INSERT INTO audit_log VALUES ('seeded', '2025-03-01T00:00:00Z');
