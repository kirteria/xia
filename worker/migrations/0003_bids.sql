CREATE TABLE IF NOT EXISTS bids (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticker TEXT NOT NULL,
  amount INTEGER NOT NULL,
  price_mojos INTEGER NOT NULL,
  buyer_address TEXT NOT NULL,
  buyer_label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  seller_address TEXT,
  seller_label TEXT,
  coin_db_id INTEGER,
  offer_string TEXT,
  cloud_offer_id TEXT,
  created_height INTEGER NOT NULL,
  filled_height INTEGER,
  cancelled_height INTEGER,
  status_at INTEGER,
  created_at INTEGER NOT NULL
);
