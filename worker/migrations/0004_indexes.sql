-- D1 optimization indexes: height / coin / ticker / puzzle lookups.
-- Permanent inscription history is kept; these only speed reads.
CREATE INDEX IF NOT EXISTS idx_tokens_deployer ON tokens(deployer_address);
CREATE INDEX IF NOT EXISTS idx_tokens_created_height ON tokens(created_height);
CREATE INDEX IF NOT EXISTS idx_coins_ticker_height ON coins(ticker, created_height);
CREATE INDEX IF NOT EXISTS idx_coins_owner_spent ON coins(owner_address, spent_height);
CREATE INDEX IF NOT EXISTS idx_coins_puzzle_hash ON coins(puzzle_hash);
CREATE INDEX IF NOT EXISTS idx_coins_parent ON coins(parent_coin_id);
CREATE INDEX IF NOT EXISTS idx_coins_created_height ON coins(created_height);
CREATE INDEX IF NOT EXISTS idx_coins_spent_height ON coins(spent_height);
CREATE INDEX IF NOT EXISTS idx_offers_ticker_status ON offers(ticker, status);
CREATE INDEX IF NOT EXISTS idx_offers_seller ON offers(seller_address);
CREATE INDEX IF NOT EXISTS idx_offers_buyer ON offers(buyer_address);
CREATE INDEX IF NOT EXISTS idx_offers_coin_db ON offers(coin_db_id);
CREATE INDEX IF NOT EXISTS idx_offers_created_height ON offers(created_height);
CREATE INDEX IF NOT EXISTS idx_bids_ticker_status ON bids(ticker, status);
CREATE INDEX IF NOT EXISTS idx_bids_buyer ON bids(buyer_address);
CREATE INDEX IF NOT EXISTS idx_bids_seller ON bids(seller_address);
CREATE INDEX IF NOT EXISTS idx_bids_created_height ON bids(created_height);
CREATE INDEX IF NOT EXISTS idx_price_points_ticker_height ON price_points(ticker, height);
CREATE INDEX IF NOT EXISTS idx_events_height ON events(height);
CREATE INDEX IF NOT EXISTS idx_events_kind_height ON events(kind, height);
CREATE INDEX IF NOT EXISTS idx_webhook_events_received ON webhook_events(received_at);
