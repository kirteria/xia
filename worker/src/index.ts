// XIA data API Worker: 
//
// Public read API (Docs -> API Reference):
//   GET /api/health
//   GET /api/tokens
//   GET /api/tokens/{ticker}-{coinId}
//   GET /api/offers?ticker=XIA
//   GET /api/transactions?ticker=XIA&status=Success
//   GET /api/blocks/latest
//   GET /api/wallets/{address}/lots
//   GET /api/activity/{address}
// Frontend endpoints (same Worker):
//   GET /api/state  GET /api/price  GET /api/fee
//   POST /api/block-records  POST /api/actions/{name}
//
// Chain truth comes from the Coinset registry-lineage indexer in
// xia-actions.ts; D1 only caches indexed rows and stored offers.
// No wallet credential ever reaches this Worker.

import { drizzle } from "drizzle-orm/d1";
import { Actions, setRegistryLauncherId, setCoinsetApi, setChiaPriceApi } from "./xia-actions";
import * as schema from "./schema";

export interface Env {
  DB: D1Database;
  REGISTRY_LAUNCHER_ID: string;
  COINSET_API: string;
  CHIA_CLOUD_API?: string;
  CHIA_CLOUD_OAUTH_AUTHORIZE_URL?: string;
  CHIA_CLOUD_OAUTH_TOKEN_URL?: string;
  CHIA_CLOUD_OAUTH_REVOKE_URL?: string;
  CHIA_PRICE_API_URL?: string;
  CHIA_PRICE_FALLBACK_API_URL?: string;
}

const MOJOS_PER_XCH = 1_000_000_000_000;

function cors(origin: string | null): Record<string, string> {
  const allowed =
    origin === "https://usexia.pages.dev" ||
    (origin !== null && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));
  return {
    "access-control-allow-origin": allowed && origin ? origin : "https://usexia.pages.dev",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
  };
}

function json(data: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...cors(origin) },
  });
}

type Ctx = {
  db: <S>() => ReturnType<typeof drizzle<typeof schema>>;
  invalidateQueries: () => void;
};

async function runAction(
  env: Env,
  name: string,
  args: unknown,
): Promise<unknown> {
  setRegistryLauncherId(env.REGISTRY_LAUNCHER_ID); setCoinsetApi(env.COINSET_API); setChiaPriceApi(env.CHIA_PRICE_API_URL, env.CHIA_PRICE_FALLBACK_API_URL);
  const action = (Actions as Record<string, {
    request?: { parse: (v: unknown) => unknown };
    handler: (ctx: Ctx, args: unknown) => Promise<unknown>;
  }>)[name];
  if (!action) throw new Error(`Unknown action ${name}`);
  const parsed = action.request ? action.request.parse(args ?? {}) : {};
  const ctx: Ctx = {
    db: () => drizzle(env.DB, { schema }),
    invalidateQueries: () => {},
  };
  return action.handler(ctx, parsed);
}

type State = Awaited<ReturnType<typeof Actions.getState.handler>>;
type Token = State["tokens"][number];

const publicToken = (t: Token) => ({
  ticker: t.ticker,
  name: t.name,
  coin_id: t.deployId?.replace(/^0x/i, "") ?? null,
  max_supply: t.maxSupply,
  mint_lot: t.mintLot,
  mint_price_mojos: t.mintPriceMojos,
  max_per_wallet: t.maxPerWallet,
  minted_lots: t.mintedLots,
  remaining_lots: Math.max(0, t.maxLots - t.mintedLots),
  holders: t.holders,
  volume_xch: t.volumeXch,
  last_price_xch: t.lastPriceXch,
  deployer: t.deployerAddress,
  block_deployed: t.createdHeight,
  floor_mojos:
    t.floorXch === null ? null : Math.round(t.floorXch * MOJOS_PER_XCH),
});

const publicLot = (c: State["coins"][number]) => ({
  coin_id: c.coinId,
  ticker: c.ticker,
  amount: c.amount,
  owner: c.ownerAddress,
  puzzle_hash: c.puzzleHash,
  parent_coin: c.parentCoinId,
  created_height: c.createdHeight,
  spent_height: c.spentHeight,
  lineage_depth: c.lineageDepth,
});

const publicOffer = (o: State["offers"][number]) => ({
  ticker: o.ticker,
  amount: o.amount,
  price_mojos: o.priceMojos,
  seller: o.sellerAddress,
  buyer: o.buyerAddress,
  status: o.status,
  block: o.filledHeight ?? o.cancelledHeight ?? o.createdHeight,
  date: o.historyAt,
  coin_id: o.coinId,
});

// Confirmed chain rows only, so status is Success; the status
// query filters on it (Pending/Failed rows exist only in a
// connected wallet session, never in the indexer).
function transactions(state: State, ticker: string | null, status: string | null) {
  const tickers = state.tokens.map((t) => t.ticker);
  const rows = state.events.map((e) => {
    const found = tickers.find((t) =>
      new RegExp(`(^|[^A-Z0-9])${t}([^A-Z0-9]|$)`).test(e.summary),
    );
    const amount = /^([\d,]+)/.exec(e.summary)?.[1];
    return {
      type:
        e.kind === "TRADE"
          ? "Sell"
          : e.kind.charAt(0) + e.kind.slice(1).toLowerCase(),
      ticker: found ?? null,
      amount: amount ? Number(amount.replace(/,/g, "")) : null,
      value_mojos: null as number | null,
      address: null as string | null,
      block: e.height,
      summary: e.summary,
      detail: e.detail,
      status: "Success",
    };
  });
  for (const o of state.offers) {
    if (o.status === "open") continue;
    rows.push({
      type: o.status === "cancelled" ? "Cancel" : "Sell",
      ticker: o.ticker,
      amount: o.amount,
      value_mojos: o.status === "filled" ? o.priceMojos : null,
      address: o.buyerAddress ?? o.sellerAddress,
      block: o.filledHeight ?? o.cancelledHeight ?? o.createdHeight,
      summary: `${o.amount} ${o.ticker} ${o.status}`,
      detail: "",
      status: "Success",
    });
  }
  return rows
    .filter((r) => !ticker || r.ticker === ticker)
    .filter(
      (r) => !status || r.status.toLowerCase() === status.toLowerCase(),
    )
    .sort((a, b) => b.block - a.block);
}

async function health(env: Env) {
  const registryLauncherConfigured = /^0x[0-9a-fA-F]{64}$/.test(
    (env.REGISTRY_LAUNCHER_ID ?? "").trim(),
  );

  const d1Check = (async () => {
    await env.DB.prepare("SELECT 1 AS ok").first();
    return true;
  })();

  const coinsetCheck = (async (): Promise<number | null> => {
    const base = (env.COINSET_API ?? "").trim().replace(/\/+$/, "");
    if (!base) return null;
    const res = await fetch(`${base}/get_blockchain_state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      blockchain_state?: { peak?: { height?: unknown } };
    } | null;
    const height = data?.blockchain_state?.peak?.height;
    return typeof height === "number" && height > 0 ? height : null;
  })();

  const indexerCheck = (async () => {
    if (!registryLauncherConfigured) return null;
    return (await runAction(env, "getState", {})) as State;
  })();

  const priceCheck = (async () => {
    if (!registryLauncherConfigured) return null;
    return (await runAction(env, "getChiaPrice", {})) as {
      usd: number | null;
      change24h: number | null;
      updatedAt: string | null;
    };
  })();

  const [d1, coinset, indexer, price] = await Promise.allSettled([
    d1Check,
    coinsetCheck,
    indexerCheck,
    priceCheck,
  ]);

  const d1Ok = d1.status === "fulfilled" && d1.value === true;
  const coinsetHeight =
    coinset.status === "fulfilled" ? coinset.value : null;
  const coinsetOk = coinsetHeight !== null;
  const state = indexer.status === "fulfilled" ? indexer.value : null;
  const registryLineageReachable = Boolean(
    state?.indexer.ok && state.registry,
  );
  const indexerOk = registryLineageReachable;
  const priceData = price.status === "fulfilled" ? price.value : null;
  const priceOk = Boolean(
    priceData && typeof priceData.usd === "number" && priceData.usd > 0,
  );
  const latestBlock =
    coinsetHeight ??
    (state?.indexer.peakHeight && state.indexer.peakHeight > 0
      ? state.indexer.peakHeight
      : state?.height && state.height > 0
        ? state.height
        : null);
  const ok =
    registryLauncherConfigured &&
    d1Ok &&
    coinsetOk &&
    indexerOk &&
    priceOk &&
    latestBlock !== null;

  return {
    status: ok ? "ok" : "degraded",
    timestamp: new Date().toISOString(),
    api: { ok: true },
    indexer: {
      ok: indexerOk,
      registry_lineage_reachable: registryLineageReachable,
      indexed_height: state?.indexer.indexedHeight || null,
      synced_at: state?.indexer.syncedAt ?? null,
    },
    d1: { ok: d1Ok },
    coinset: { ok: coinsetOk, latest_block: coinsetHeight },
    price: {
      ok: priceOk,
      usd: priceData?.usd ?? null,
      updated_at: priceData?.updatedAt ?? null,
    },
    latest_block: latestBlock,
    registry_launcher_configured: registryLauncherConfigured,
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: cors(origin) });
    try {
      if (path === "/api/health" && request.method === "GET") {
        const result = await health(env);
        return json(result, result.status === "ok" ? 200 : 503, origin);
      }
      // Frontend endpoints
      if (path === "/api/state")
        return json(await runAction(env, "getState", {}), 200, origin);
      if (path === "/api/price")
        return json(await runAction(env, "getChiaPrice", {}), 200, origin);
      if (path === "/api/fee")
        return json(await runAction(env, "getFeeEstimate", {}), 200, origin);
      if (path === "/api/block-records" && request.method === "POST")
        return json(
          await runAction(env, "getBlockRecords", await request.json()),
          200,
          origin,
        );
      const actionMatch = /^\/api\/actions\/([A-Za-z]+)$/.exec(path);
      if (actionMatch && request.method === "POST") {
        const name = actionMatch[1] as string;
        if (name.startsWith("get")) throw new Error("Read actions are GET.");
        return json(
          await runAction(env, name, await request.json().catch(() => ({}))),
          200,
          origin,
        );
      }

      // Public read API
      const state = (await runAction(env, "getState", {})) as State;
      if (path === "/api/tokens")
        return json({ tokens: state.tokens.map(publicToken) }, 200, origin);
      const tokenMatch = /^\/api\/tokens\/(.+)-([0-9a-fA-F]{64})$/.exec(path);
      if (tokenMatch) {
        const token = state.tokens.find(
          (t) =>
            t.ticker === decodeURIComponent(tokenMatch[1] as string) &&
            t.deployId?.replace(/^0x/i, "").toLowerCase() ===
              (tokenMatch[2] as string).toLowerCase(),
        );
        if (!token) return json({ error: "Token not found." }, 404, origin);
        return json(publicToken(token), 200, origin);
      }
      if (path === "/api/offers") {
        const ticker = url.searchParams.get("ticker");
        const status = url.searchParams.get("status") ?? "open";
        return json(
          {
            offers: state.offers
              .filter((o) => !ticker || o.ticker === ticker)
              .filter((o) => status === "all" || o.status === status)
              .map(publicOffer),
          },
          200,
          origin,
        );
      }
      if (path === "/api/transactions")
        return json(
          {
            transactions: transactions(
              state,
              url.searchParams.get("ticker"),
              url.searchParams.get("status"),
            ),
          },
          200,
          origin,
        );
      if (path === "/api/blocks/latest") {
        const records = (await runAction(env, "getBlockRecords", {
          heights: state.height > 0 ? [state.height] : [],
        })) as { records: { height: number; headerHash: string | null; timestamp: number | null }[] };
        const record = records.records[0];
        return json(
          {
            height: state.height,
            header_hash: record?.headerHash ?? null,
            timestamp: record?.timestamp ?? null,
            inscriptions: state.coins.filter(
              (c) => c.createdHeight === state.height,
            ).length,
          },
          200,
          origin,
        );
      }
      const lotsMatch = /^\/api\/wallets\/([^/]+)\/lots$/.exec(path);
      if (lotsMatch) {
        const address = decodeURIComponent(lotsMatch[1] as string);
        return json(
          {
            address,
            lots: state.coins
              .filter((c) => c.ownerAddress === address && c.spentHeight === null)
              .map(publicLot),
          },
          200,
          origin,
        );
      }
      const activityMatch = /^\/api\/activity\/([^/]+)$/.exec(path);
      if (activityMatch) {
        const address = decodeURIComponent(activityMatch[1] as string);
        const short =
          address.length > 13
            ? `${address.slice(0, 6)}…${address.slice(-6)}`
            : address;
        return json(
          {
            address,
            lots: state.coins
              .filter((c) => c.ownerAddress === address)
              .map(publicLot),
            offers: state.offers
              .filter(
                (o) => o.sellerAddress === address || o.buyerAddress === address,
              )
              .map(publicOffer),
            transactions: transactions(state, null, null).filter(
              (r) =>
                r.address === address ||
                r.summary.includes(short) ||
                r.detail.includes(short),
            ),
          },
          200,
          origin,
        );
      }
      return json({ error: "Not found." }, 404, origin);
    } catch (e) {
      return json(
        { error: e instanceof Error ? e.message : String(e) },
        500,
        origin,
      );
    }
  },
};
