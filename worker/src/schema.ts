import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const wallet = sqliteTable("wallet", {
  id: integer("id").primaryKey(),
  address: text("address").notNull(),
  xchMojos: integer("xch_mojos").notNull(),
  height: integer("height").notNull(),
});

export const tokens = sqliteTable("tokens", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ticker: text("ticker").notNull().unique(),
  name: text("name").notNull(),
  maxSupply: integer("max_supply").notNull(),
  mintLot: integer("mint_lot").notNull(),
  // Registry v4 deploy params: mint price per lot in mojos
  // (0 = free) and max lots per wallet (0 = unlimited).
  mintPriceMojos: integer("mint_price_mojos").notNull().default(0),
  maxPerWallet: integer("max_per_wallet").notNull().default(0),
  mintedLots: integer("minted_lots").notNull().default(0),
  volumeXch: real("volume_xch").notNull().default(0),
  deployerAddress: text("deployer_address"),
  deployId: text("deploy_id"),
  createdHeight: integer("created_height").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const coins = sqliteTable("coins", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  coinId: text("coin_id").notNull().unique(),
  ticker: text("ticker").notNull(),
  amount: integer("amount").notNull(),
  ownerAddress: text("owner_address").notNull(),
  ownerLabel: text("owner_label").notNull(),
  ownerPh: text("owner_ph"),
  puzzleHash: text("puzzle_hash").notNull(),
  parentCoinId: text("parent_coin_id"),
  createdHeight: integer("created_height").notNull(),
  spentHeight: integer("spent_height"),
  lineageDepth: integer("lineage_depth").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const offers = sqliteTable("offers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  coinDbId: integer("coin_db_id").notNull(),
  ticker: text("ticker").notNull(),
  amount: integer("amount").notNull(),
  priceMojos: integer("price_mojos").notNull(),
  sellerAddress: text("seller_address").notNull(),
  sellerLabel: text("seller_label").notNull(),
  status: text("status", { enum: ["open", "filled", "cancelled"] })
    .notNull()
    .default("open"),
  buyerLabel: text("buyer_label"),
  buyerAddress: text("buyer_address"),
  offerString: text("offer_string"),
  createdHeight: integer("created_height").notNull(),
  filledHeight: integer("filled_height"),
  cancelledHeight: integer("cancelled_height"),
  statusAt: integer("status_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const bids = sqliteTable("bids", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ticker: text("ticker").notNull(),
  amount: integer("amount").notNull(),
  priceMojos: integer("price_mojos").notNull(),
  buyerAddress: text("buyer_address").notNull(),
  buyerLabel: text("buyer_label").notNull(),
  status: text("status", { enum: ["open", "filled", "cancelled"] })
    .notNull()
    .default("open"),
  sellerAddress: text("seller_address"),
  sellerLabel: text("seller_label"),
  coinDbId: integer("coin_db_id"),
  // Bearer bid offer: stored for the accept flow only, never
  // returned by getState or the public API.
  offerString: text("offer_string"),
  cloudOfferId: text("cloud_offer_id"),
  createdHeight: integer("created_height").notNull(),
  filledHeight: integer("filled_height"),
  cancelledHeight: integer("cancelled_height"),
  statusAt: integer("status_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const pricePoints = sqliteTable("price_points", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ticker: text("ticker").notNull(),
  priceXch: real("price_xch").notNull(),
  height: integer("height").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const events = sqliteTable("events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  height: integer("height").notNull(),
  kind: text("kind").notNull(),
  summary: text("summary").notNull(),
  detail: text("detail").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
