CREATE TABLE wallet (
  id INTEGER PRIMARY KEY,
  address TEXT NOT NULL,
  xch_mojos INTEGER NOT NULL,
  height INTEGER NOT NULL
);
CREATE TABLE tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticker TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  max_supply INTEGER NOT NULL,
  mint_lot INTEGER NOT NULL,
  mint_price_mojos INTEGER NOT NULL DEFAULT 0,
  max_per_wallet INTEGER NOT NULL DEFAULT 0,
  minted_lots INTEGER NOT NULL DEFAULT 0,
  volume_xch REAL NOT NULL DEFAULT 0,
  deployer_address TEXT,
  deploy_id TEXT,
  created_height INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE coins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  coin_id TEXT NOT NULL UNIQUE,
  ticker TEXT NOT NULL,
  amount INTEGER NOT NULL,
  owner_address TEXT NOT NULL,
  owner_label TEXT NOT NULL,
  owner_ph TEXT,
  puzzle_hash TEXT NOT NULL,
  parent_coin_id TEXT,
  created_height INTEGER NOT NULL,
  spent_height INTEGER,
  lineage_depth INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  coin_db_id INTEGER NOT NULL,
  ticker TEXT NOT NULL,
  amount INTEGER NOT NULL,
  price_mojos INTEGER NOT NULL,
  seller_address TEXT NOT NULL,
  seller_label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  buyer_label TEXT,
  buyer_address TEXT,
  offer_string TEXT,
  created_height INTEGER NOT NULL,
  filled_height INTEGER,
  cancelled_height INTEGER,
  status_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE price_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticker TEXT NOT NULL,
  price_xch REAL NOT NULL,
  height INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  height INTEGER NOT NULL,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
