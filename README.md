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

`/market` `/market/{ticker}-{coinId}` `/trade` `/trade/select/{ticker}-{coinId}` `/trade/token/{ticker}-{coinId}` `/trade/history/{ticker}-{coinId}?type=buy&status=success&date=2026-12-29` `/deploy` `/mint` `/mint/token/{ticker}-{coinId}` `/explorer` `/explorer/block/{block}` `/explorer/transactions/{ticker}-{coinId}?type=buy&status=success&date=2026-12-29` `/explorer/tokens/{ticker}-{coinId}` `/explorer/inspect/{ticker}-{coinId}?block={block}&status=success` `/wallet` `/wallet/user/{address}` `/wallet/user/{address}?{ticker}-{coinId}&action=transfer` `/activity` `/activity/user/all-{address}` `/activity/user/trade-{address}` `/activity/user/all-{address}?type=buy&{ticker}-{coinId}&status=success&date=2026-12-29` `/docs` `/oauth/callback`

## API

Base URL: `https://usexia.pages.dev/api`

```
GET /health
GET /tokens
GET /tokens/{ticker}-{coinId}
GET /offers?ticker=XIA
GET /bids?ticker=XIA
GET /transactions?ticker=XIA&status=Success
GET /blocks/latest
GET /wallets/{address}/lots
GET /activity/{address}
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
