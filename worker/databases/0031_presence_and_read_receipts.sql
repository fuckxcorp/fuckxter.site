ALTER TABLE users ADD COLUMN last_active_at TEXT;
ALTER TABLE users ADD COLUMN online_status_visibility TEXT NOT NULL DEFAULT 'everyone';
ALTER TABLE users ADD COLUMN dm_read_receipts INTEGER NOT NULL DEFAULT 1;
