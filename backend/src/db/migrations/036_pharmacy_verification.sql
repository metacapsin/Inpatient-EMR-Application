-- RBAC Phase B portal 6 (pharmacy queue): pharmacist verification stamp on CPOE medication orders.
-- Read by GET /api/worklists/pharmacy ("orders to verify" = active medication orders with no
-- verified_at). The verify action that sets these columns is Phase C (plan §3 B2 #6 / §5).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS verified_by TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS orders_pharmacy_verify_idx ON orders (tenant_id, status) WHERE order_type IN ('medication', 'prn_stat') AND verified_at IS NULL;
