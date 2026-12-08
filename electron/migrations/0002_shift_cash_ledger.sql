ALTER TABLE wallet_transactions ADD COLUMN shift_id INTEGER REFERENCES shifts(id);
CREATE INDEX IF NOT EXISTS idx_wallet_transactions_shift ON wallet_transactions(shift_id, wallet_id, created_at);
