CREATE TABLE IF NOT EXISTS verified_redeem_codes (
  code TEXT PRIMARY KEY,
  duration_days INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  redeemed_by TEXT,
  redeemed_at TEXT
);

CREATE INDEX IF NOT EXISTS verified_redeem_codes_created_idx
  ON verified_redeem_codes(created_at DESC);

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
