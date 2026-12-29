# XIA - Chia Inscription Asset

XIA is an on-chain inscription asset protocol on Chia, where fixed token lots live inside one-mojo coins and move by puzzle rules.

## What is XIA?

A normal Chia coin can carry any amount. An XIA inscription coin carries exactly **1 mojo** and locks a fixed token lot inside its puzzle.

Example: deploy `XIA` with supply `100,000` and lot `1,000`. The supply becomes 100 inscription lots. Each mint creates one 1-mojo coin worth `1,000 XIA`. The lot cannot split, merge, or change amount.

## How it works

- **Registry** - one singleton controls deploy and mint, rejects duplicate tickers, and enforces supply, mint price, and max per wallet.
- **Inscription coin** - one unspent 1-mojo coin carries ticker, lot, deploy ID, and owner.
- **Transfer** - spend the old coin, create one descendant with the same ticker and lot, new owner.
- **Burn** - spend the coin with no descendant. The lot ends and the mojo returns.
- **Buy / Sell** - Chia offers move the inscription lot and XCH in one bundle.
- **Indexer** - reads registry lineage from chain, verifies puzzle hashes, and displays tokens, lots, offers, and activity. The indexer cannot create supply.

Rules live in Chia puzzles, not in a server database.

## Web

- Web: https://usexia.pages.dev
- Wallet: Chia Cloud Wallet OAuth

## Routes

`/market` `/market/{ticker}-{coinId}` `/trade` `/trade/select/{ticker}-{coinId}` `/trade/token/{ticker}-{coinId}` `/deploy` `/mint` `/mint/token/{ticker}-{coinId}` `/explorer` `/explorer/token/{ticker}-{coinId}` `/wallet` `/wallet/{address}` `/activity` `/activity/{address}` `/docs` `/oauth/callback`

## API

```
GET /api/health
GET /api/tokens
GET /api/tokens/{ticker}-{coinId}
GET /api/offers?ticker=XIA
GET /api/transactions?ticker=XIA&status=Success
GET /api/blocks/latest
GET /api/wallets/{address}/lots
GET /api/activity/{address}
```

Health example:

```json
{
  "status": "ok",
  "timestamp": "2026-12-29T06:07:09.000Z",
  "api": { "ok": true },
  "indexer": {
    "ok": true,
    "registry_lineage_reachable": true,
    "indexed_height": 9778964,
    "synced_at": "2026-12-29T06:07:09.000Z"
  },
  "d1": { "ok": true },
  "coinset": { "ok": true, "latest_block": 9778964 },
  "price": {
    "ok": true,
    "usd": 0.85,
    "updated_at": "2026-12-29T06:07:09.000Z"
  },
  "latest_block": 9778964,
  "registry_launcher_configured": true
}
```

`status` is `degraded` when API dependencies are not all healthy. Health never returns secrets or offer strings.

## Structure

- `src/` - web app, Cloudflare Pages
- `public/` - `icon.png`, `og-image.png`, SPA fallback
- `worker/` - data API Worker and D1 migrations
- `wrangler.toml` - Worker `data`

## Deploy

```
npm install
npx wrangler d1 create xia-data
npm run db:migrate
npm run worker:deploy
npm run build
```

Pages project `usexia`, build `npm run build`, output `dist`.

OAuth redirect URI: `https://usexia.pages.dev/oauth/callback`

XIA is experimental and unaudited.
