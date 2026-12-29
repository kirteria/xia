# XIA - Chia Inscription Asset

XIA is an on-chain inscription asset protocol on Chia, where fixed token lots live inside one-mojo coins and move by puzzle rules.

Web: https://usexia.pages.dev
Data API: https://data.usexia.workers.dev

## Structure

- `src/` - web app (Cloudflare Pages)
- `public/` - `icon.png`, `og-image.png`, SPA fallback `_redirects`
- `worker/` - data API Worker + D1 migrations
- `wrangler.toml` - Worker `data` (data.usexia.workers.dev)

## Routes

`/market` `/market/{ticker}-{coinId}` `/trade` `/trade/select/{ticker}-{coinId}` `/trade/token/{ticker}-{coinId}` `/deploy` `/mint` `/mint/token/{ticker}-{coinId}` `/explorer` `/explorer/token/{ticker}-{coinId}` `/wallet` `/wallet/{address}` `/activity` `/activity/{address}` `/docs` `/oauth/callback`

## API

```
GET /api/tokens
GET /api/tokens/{ticker}-{coinId}
GET /api/offers?ticker=XIA
GET /api/transactions?ticker=XIA&status=Success
GET /api/blocks/latest
GET /api/wallets/{address}/lots
GET /api/activity/{address}
```

## Deploy

Worker + D1 first:

```
npm install
npx wrangler d1 create xia-data
# put the database_id into wrangler.toml
npm run db:migrate
npm run worker:deploy
```

Pages: connect this repo, project `usexia`, build command `npm run build`, output `dist`.

Wallet login is Chia Cloud Wallet OAuth. Register the app with redirect URI `https://usexia.pages.dev/oauth/callback`, then set `VITE_XIA_OAUTH_CLIENT_ID` in Pages environment variables.

XIA is experimental and unaudited. No warranty.
