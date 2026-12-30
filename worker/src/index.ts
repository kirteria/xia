// XIA data API Worker: 
//
// Public read API (Docs -> API Reference). List routes take
// ?page=1&limit=50 (limit max 200) and return page/limit/
// total/total_pages beside the rows:
//   GET /api/health
//   GET /api/tokens?page=1&limit=50
//   GET /api/tokens/{ticker}-{coinId}
//   GET /api/offers?ticker=XIA&status=open
//   GET /api/bids?ticker=XIA&status=open
//   GET /api/transactions?ticker=XIA&type=buy&status=Success
//   GET /api/blocks?page=1&limit=50
//   GET /api/blocks/latest
//   GET /api/blocks/{height}
//   GET /api/wallets/{address}
//   GET /api/wallets/{address}/lots
//   GET /api/activity/{address}
//   GET /api/stats
//   GET /api/fee
// Frontend endpoints (same Worker, not public API):
//   GET /api/internal/state (x-xia-web header; /api/state is 404)
//   GET /api/price  GET /api/fee
//   POST /api/block-records  POST /api/actions/{name}
//
// Chain truth comes from the Coinset registry-lineage indexer in
// xia-actions.ts; D1 only caches indexed rows and stored offers.
// No wallet credential ever reaches this Worker.

import { drizzle } from "drizzle-orm/d1";
import { Actions, setRegistryLauncherId, setCoinsetApi, setCoinsetApiKey, setChiaPriceApi } from "./xia-actions";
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
  COINSET_WEBHOOK_SECRET?: string;
  COINSET_API_KEY?: string;
}

const MOJOS_PER_XCH = 1_000_000_000_000;
const xchOf = (mojos: number | null | undefined) =>
  mojos === null || mojos === undefined ? null : mojos / MOJOS_PER_XCH;

// Professional list paging: ?page=1&limit=50, limit capped at
// 200 so one call can never dump the whole indexer.
function paginate<T>(rows: T[], url: URL) {
  const page = Math.max(1, Math.floor(Number(url.searchParams.get("page"))) || 1);
  const rawLimit = Math.floor(Number(url.searchParams.get("limit")));
  const limit = Math.min(200, Math.max(1, rawLimit || 50));
  const total = rows.length;
  return {
    items: rows.slice((page - 1) * limit, page * limit),
    page,
    limit,
    total,
    total_pages: Math.max(1, Math.ceil(total / limit)),
  };
}
const pageMeta = (p: ReturnType<typeof paginate>) => ({
  page: p.page, limit: p.limit, total: p.total, total_pages: p.total_pages,
});
// Offer/bid status words: open, closed (filled), cancelled.
// Filters accept filled/closed and cancel/cancelled alike.
const publicStatus = (status: string) => (status === "filled" ? "closed" : status);
function statusFilter(url: URL) {
  const raw = (url.searchParams.get("status") ?? "all").toLowerCase();
  return raw === "closed" ? "filled" : raw === "cancel" ? "cancelled" : raw;
}

function cors(origin: string | null): Record<string, string> {
  const allowed =
    origin === "https://usexia.pages.dev" ||
    (origin !== null && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));
  return {
    "access-control-allow-origin": allowed && origin ? origin : "https://usexia.pages.dev",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-xia-web",
  };
}

// Public Explorer/API reads are cacheable at the edge and in
// browsers (short for live lists, long for historical blocks),
// so repeat visitors do not each cost a Worker + D1 read.
// Internal state / health / fee stay uncached.
function json(data: unknown, status: number, origin: string | null, cacheSeconds = 0): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": cacheSeconds > 0 && status === 200
        ? `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}, stale-while-revalidate=60`
        : "no-store",
      ...cors(origin),
    },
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
  setRegistryLauncherId(env.REGISTRY_LAUNCHER_ID); setCoinsetApi(env.COINSET_API); setCoinsetApiKey(env.COINSET_API_KEY); setChiaPriceApi(env.CHIA_PRICE_API_URL, env.CHIA_PRICE_FALLBACK_API_URL);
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

async function cacheGet(env:Env,key:string){try{const r=await env.DB.prepare("SELECT value,updated_at FROM cache WHERE key=?").bind(key).first<{value:string,updated_at:number}>();return r?{value:JSON.parse(r.value),age:Date.now()-r.updated_at}:null}catch{return null}}
async function cacheSet(env:Env,key:string,value:unknown){try{await env.DB.prepare("INSERT INTO cache(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(key,JSON.stringify(value),Date.now()).run()}catch{}}
let refreshing:Promise<unknown>|null=null;
type Peak={height:number,headerHash:string|null,timestamp:number|null,prevTxHeight:number|null};
// Last-good Coinset peak, memory + D1. Coinset intermittently
// times out; a stale peak beats null/slow on every request.
let peakMem:{v:Peak,at:number}|null=null;
let peakRefreshing:Promise<Peak|null>|null=null;
async function fetchPeak(env:Env):Promise<Peak|null>{const base=(env.COINSET_API??"").trim().replace(/\/+$/,"");if(!base)return null;try{const r=await fetch(`${base}/get_blockchain_state`,{method:"POST",headers:{"content-type":"application/json",...(env.COINSET_API_KEY?{authorization:`Bearer ${env.COINSET_API_KEY}`}:{})},body:"{}",signal:AbortSignal.timeout(4000)});if(!r.ok)return null;const j:any=await r.json();const pk=j?.blockchain_state?.peak;if(!pk||typeof pk.height!=="number"||pk.height<=0)return null;const v:Peak={height:pk.height,headerHash:typeof pk.header_hash==="string"?pk.header_hash:null,timestamp:typeof pk.timestamp==="number"?pk.timestamp:null,prevTxHeight:typeof pk.prev_transaction_block_height==="number"?pk.prev_transaction_block_height:null};peakMem={v,at:Date.now()};await cacheSet(env,"peak",v);return v}catch{return null}}
function refreshPeak(env:Env){if(!peakRefreshing)peakRefreshing=fetchPeak(env).finally(()=>peakRefreshing=null);return peakRefreshing}
async function peak(env:Env,ctx?:ExecutionContext):Promise<Peak|null>{let cached=peakMem;if(!cached){const c=await cacheGet(env,"peak");if(c&&typeof c.value?.height==="number"&&c.value.height>0){cached={v:c.value as Peak,at:Date.now()-c.age};peakMem=cached}}if(cached&&Date.now()-cached.at<10000)return cached.v;if(cached&&ctx){ctx.waitUntil(refreshPeak(env).catch(()=>null));return cached.v}return (await refreshPeak(env))??cached?.v??null}
// Batch indexing: one lineage sync covers every height from
// the D1 checkpoint to the current peak (the walk follows
// parent->child sequentially, so no height can be skipped).
// Webhook/API triggers are gated to one batch per 60s; the
// every-minute cron forces a batch but still skips when the
// peak has not moved past the checkpoint. The checkpoint only
// advances after a successful sync, so a failed batch is
// retried over the same range by the next trigger.
type Checkpoint={height:number,batchFrom:number,batchTo:number,at:number};
async function refreshState(env:Env,minIntervalMs=60000):Promise<unknown>{
  if(refreshing)return refreshing;
  refreshing=(async()=>{
    const [stateCache,cpCache]=await Promise.all([cacheGet(env,"state"),cacheGet(env,"indexer_checkpoint")]);
    const cp=(cpCache?.value??null) as Checkpoint|null;
    if(stateCache&&cp){
      if(Date.now()-cp.at<minIntervalMs)return stateCache.value;
      const pk=await peak(env);
      if(pk&&cp.height>=pk.height)return stateCache.value;
    }
    const v:any=await runAction(env,"getState",{});
    await cacheSet(env,"state",v);
    if(v?.indexer?.ok&&typeof v.indexer.indexedHeight==="number"&&v.indexer.indexedHeight>0){
      const to=v.indexer.indexedHeight as number;
      await cacheSet(env,"indexer_checkpoint",{height:to,batchFrom:cp?Math.min(cp.height+1,to):to,batchTo:to,at:Date.now()} satisfies Checkpoint);
    }
    return v;
  })().finally(()=>refreshing=null);
  return refreshing;
}
let stateMem:{v:State,at:number}|null=null;
async function cachedState(env:Env,ctx?:ExecutionContext):Promise<State>{let state:State;if(stateMem&&Date.now()-stateMem.at<10000){state=stateMem.v}else{const c=await cacheGet(env,"state");if(c){if(c.age>10000&&ctx)ctx.waitUntil(refreshState(env).catch(()=>{}));state=c.value as State}else state=await refreshState(env) as State;stateMem={v:state,at:Date.now()}}const pk=await peak(env,ctx);if(pk&&pk.height>state.height)return {...state,height:pk.height};return state}
// Stale-while-revalidate that never caches an invalid value
// (a null fee/price from a Coinset timeout used to stick in D1
// and show Gas -) and never overwrites last-good with invalid.
async function cachedAction(env:Env,ctx:ExecutionContext|undefined,key:string,name:string,args:unknown,ttl:number,isValid:(v:any)=>boolean=(v)=>v!=null){const c=await cacheGet(env,key);const good=c&&isValid(c.value)?c:null;const refresh=async()=>{const v=await runAction(env,name,args);if(isValid(v)){await cacheSet(env,key,v);return v}return good?good.value:v};if(good){if(good.age>ttl&&ctx)ctx.waitUntil(refresh().catch(()=>{}));return good.value}return refresh()}
type State = Awaited<ReturnType<typeof Actions.getState.handler>>;
type Token = State["tokens"][number];

const publicToken = (t: Token) => ({
  ticker: t.ticker,
  name: t.name,
  coin_id: t.deployId?.replace(/^0x/i, "") ?? null,
  supply: t.maxSupply,
  max_supply: t.maxSupply,
  lot: t.mintLot,
  mint_lot: t.mintLot,
  mint_price_mojos: t.mintPriceMojos,
  mint_price_xch: xchOf(t.mintPriceMojos),
  max_per_wallet: t.maxPerWallet,
  max_lots: t.maxLots,
  minted_lots: t.mintedLots,
  minted_units: t.mintedUnits,
  remaining_lots: Math.max(0, t.maxLots - t.mintedLots),
  status: t.mintedLots >= t.maxLots ? "sold_out" : "minting",
  holders: t.holders,
  volume_xch: t.volumeXch,
  last_price_xch: t.lastPriceXch,
  deployer: t.deployerAddress,
  block_deployed: t.createdHeight,
  floor_mojos:
    t.floorXch === null ? null : Math.round(t.floorXch * MOJOS_PER_XCH),
  floor_xch: t.floorXch,
});

const publicLot = (c: State["coins"][number]) => ({
  coin_id: c.coinId,
  ticker: c.ticker,
  amount: c.amount,
  owner: c.ownerAddress,
  status: c.spentHeight === null ? "unspent" : "spent",
  puzzle_hash: c.puzzleHash,
  parent_coin: c.parentCoinId,
  created_height: c.createdHeight,
  spent_height: c.spentHeight,
  block: c.createdHeight,
  lineage_depth: c.lineageDepth,
});

const coinIdOf = (state: State, coinDbId: number | null) =>
  coinDbId === null
    ? null
    : (state.coins.find((c) => c.id === coinDbId)?.coinId ?? null);

const publicBid = (state: State, b: State["bids"][number]) => ({
  id: b.id,
  ticker: b.ticker,
  amount: b.amount,
  price_mojos: b.priceMojos,
  price_xch: xchOf(b.priceMojos),
  maker: b.buyerAddress,
  buyer: b.buyerAddress,
  seller: b.sellerAddress,
  status: publicStatus(b.status),
  coin_id: coinIdOf(state, b.coinDbId),
  created_block: b.createdHeight,
  filled_block: b.filledHeight,
  cancelled_block: b.cancelledHeight,
  block: b.filledHeight ?? b.cancelledHeight ?? b.createdHeight,
  date: b.historyAt,
});

const publicOffer = (o: State["offers"][number]) => ({
  id: o.id,
  ticker: o.ticker,
  amount: o.amount,
  price_mojos: o.priceMojos,
  price_xch: xchOf(o.priceMojos),
  maker: o.sellerAddress,
  seller: o.sellerAddress,
  buyer: o.buyerAddress,
  status: publicStatus(o.status),
  coin_id: o.coinId,
  descendant_coin_id: o.descendantCoinId,
  created_block: o.createdHeight,
  filled_block: o.filledHeight,
  cancelled_block: o.cancelledHeight,
  block: o.filledHeight ?? o.cancelledHeight ?? o.createdHeight,
  date: o.historyAt,
});

// Confirmed chain rows only, so status is Success; the status
// query filters on it (Pending/Failed rows exist only in a
// connected wallet session, never in the indexer). Every row
// carries type, from, to, coin_id and value so one summary
// call shows the whole movement.
type TxFilter = {
  ticker?: string | null;
  status?: string | null;
  type?: string | null;
  address?: string | null;
};
function transactions(state: State, filter: TxFilter = {}) {
  const tokenByTicker = new Map<string, Token>(state.tokens.map((t) => [t.ticker, t]));
  const descendantOf = new Map<string, State["coins"][number]>(
    state.coins
      .filter((c) => c.parentCoinId)
      .map((c) => [c.parentCoinId as string, c]),
  );
  const used = new Set<string>();
  const takeCoin = (pred: (c: State["coins"][number]) => boolean) => {
    const coin = state.coins.find((c) => !used.has(c.coinId) && pred(c));
    if (coin) used.add(coin.coinId);
    return coin;
  };
  // Oldest first so same-height lots match their own event.
  const events = [...state.events].sort(
    (a, b) => a.height - b.height || a.id - b.id,
  );
  const rows = events.map((e) => {
    const found = state.tokens.map((t) => t.ticker).find((t) =>
      new RegExp(`(^|[^A-Z0-9])${t}([^A-Z0-9]|$)`).test(e.summary),
    );
    const amount = /^([\d,]+)/.exec(e.summary)?.[1];
    const token = found ? tokenByTicker.get(found) : undefined;
    let type = e.kind.charAt(0) + e.kind.slice(1).toLowerCase();
    let from: string | null = null;
    let to: string | null = null;
    let coinId: string | null = null;
    let valueMojos: number | null = null;
    let offerId: number | null = null;
    let bidId: number | null = null;
    if (e.kind === "DEPLOY") {
      type = "Deploy";
      to = token?.deployerAddress ?? null;
      coinId = token?.deployId?.replace(/^0x/i, "") ?? null;
    } else if (e.kind === "MINT") {
      type = "Mint";
      const coin = takeCoin(
        (c) => c.ticker === found && c.lineageDepth === 0 && c.createdHeight === e.height,
      );
      from = token?.deployerAddress ?? null;
      to = coin?.ownerAddress ?? null;
      coinId = coin?.coinId ?? null;
      valueMojos = token && token.mintPriceMojos > 0 ? token.mintPriceMojos : null;
    } else if (e.kind === "TRANSFER") {
      type = "Transfer";
      const spent = takeCoin(
        (c) => c.ticker === found && c.spentHeight === e.height && descendantOf.has(c.coinId),
      );
      const descendant = spent ? descendantOf.get(spent.coinId) : undefined;
      from = spent?.ownerAddress ?? null;
      to = descendant?.ownerAddress ?? null;
      coinId = descendant?.coinId ?? null;
    } else if (e.kind === "BURN") {
      type = "Burn";
      const spent = takeCoin(
        (c) => c.ticker === found && c.spentHeight === e.height && !descendantOf.has(c.coinId),
      );
      from = spent?.ownerAddress ?? null;
      coinId = spent?.coinId ?? null;
    } else if (e.kind === "TRADE") {
      type = "Sell";
      const filled = state.offers.find(
        (o) => o.status === "filled" && o.filledHeight === e.height && o.ticker === found,
      );
      const bid = (state.bids ?? []).find(
        (b) => b.status === "filled" && b.filledHeight === e.height && b.ticker === found,
      );
      from = filled?.sellerAddress ?? bid?.sellerAddress ?? null;
      to = filled?.buyerAddress ?? bid?.buyerAddress ?? null;
      coinId = filled?.descendantCoinId ?? coinIdOf(state, bid?.coinDbId ?? null);
      valueMojos = filled?.priceMojos ?? bid?.priceMojos ?? null;
      offerId = filled?.id ?? null;
      bidId = bid?.id ?? null;
    } else if (e.kind === "OFFER") {
      const cancelled = e.summary.includes("cancelled");
      type = cancelled ? "Cancel" : "List";
      const offer = state.offers.find(
        (o) =>
          o.ticker === found &&
          (cancelled
            ? o.cancelledHeight === e.height
            : o.createdHeight === e.height) &&
          e.detail.includes(o.sellerLabel),
      );
      from = offer?.sellerAddress ?? null;
      coinId = offer?.coinId ?? null;
      valueMojos = offer?.priceMojos ?? null;
      offerId = offer?.id ?? null;
    } else if (e.kind === "BID" || e.kind === "CANCEL BID") {
      type = e.kind === "BID" ? "Bid" : "Cancel Bid";
      const bid = (state.bids ?? []).find(
        (b) =>
          b.ticker === found &&
          e.detail.includes(b.buyerLabel) &&
          (e.kind === "BID"
            ? b.createdHeight === e.height
            : b.cancelledHeight === e.height),
      );
      from = bid?.buyerAddress ?? null;
      to = bid?.sellerAddress ?? null;
      coinId = coinIdOf(state, bid?.coinDbId ?? null);
      valueMojos =
        bid?.priceMojos ??
        (Math.round(Number(/at ([\d.]+) XCH/.exec(e.summary)?.[1] ?? 0) * MOJOS_PER_XCH) || null);
      bidId = bid?.id ?? null;
    } else if (e.kind === "XCH SEND") {
      type = "Send";
      valueMojos =
        Math.round(Number(/^([\d.]+) XCH/.exec(e.summary)?.[1] ?? 0) * MOJOS_PER_XCH) || null;
    }
    return {
      id: e.id as number | null,
      type,
      ticker: found ?? null,
      amount: e.kind === "DEPLOY" ? (token?.maxSupply ?? null)
        : amount ? Number(amount.replace(/,/g, "")) : null,
      value_mojos: valueMojos,
      value_xch: xchOf(valueMojos),
      from,
      to,
      address: to ?? from,
      coin_id: coinId,
      offer_id: offerId,
      bid_id: bidId,
      block: e.height,
      summary: e.summary,
      detail: e.detail,
      status: "Success",
      date: (e as any).date ?? null,
    };
  });
  for (const o of state.offers) {
    if (o.status === "open") continue;
    // Filled offers already appear as the indexer Sell event.
    if (o.status === "filled" && state.events.some((e) => e.kind === "TRADE" && e.height === o.filledHeight)) continue;
    // Listed/cancelled offers already appear as OFFER events.
    if (o.status === "cancelled" && state.events.some((e) => e.kind === "OFFER" && e.height === o.cancelledHeight)) continue;
    rows.push({
      id: null,
      type: o.status === "cancelled" ? "Cancel" : "Sell",
      ticker: o.ticker,
      amount: o.amount,
      value_mojos: o.status === "filled" ? o.priceMojos : null,
      value_xch: o.status === "filled" ? xchOf(o.priceMojos) : null,
      from: o.sellerAddress,
      to: o.buyerAddress,
      address: o.buyerAddress ?? o.sellerAddress,
      coin_id: o.descendantCoinId ?? o.coinId,
      offer_id: o.id,
      bid_id: null,
      block: o.filledHeight ?? o.cancelledHeight ?? o.createdHeight,
      summary: `${o.amount} ${o.ticker} ${publicStatus(o.status)}`,
      detail: "",
      status: "Success",
      date: o.historyAt ?? null,
    });
  }
  const typeWanted = filter.type?.toLowerCase() ?? null;
  const typeMatches = (rowType: string) => {
    if (!typeWanted) return true;
    const row = rowType.toLowerCase();
    // One settlement is a buy for the buyer and a sell for the
    // seller, so buy/sell/trade all match the Sell row.
    if (["buy", "sell", "trade"].includes(typeWanted)) return row === "sell";
    if (typeWanted === "cancel") return row === "cancel" || row === "cancel bid";
    return row === typeWanted;
  };
  return rows
    .filter((r) => !filter.ticker || r.ticker === filter.ticker)
    .filter((r) => !filter.status || r.status.toLowerCase() === filter.status.toLowerCase())
    .filter((r) => typeMatches(r.type))
    .filter(
      (r) =>
        !filter.address || r.from === filter.address || r.to === filter.address,
    )
    .sort((a, b) => b.block - a.block || (b.id ?? 0) - (a.id ?? 0));
}

const inscriptionsAt = (state: State, height: number) =>
  state.tokens.filter((t) => t.createdHeight === height).length +
  state.coins.filter((c) => c.createdHeight === height && c.lineageDepth === 0).length;

async function health(env: Env, ctx?: ExecutionContext) {
  const registryLauncherConfigured = /^0x[0-9a-fA-F]{64}$/.test(
    (env.REGISTRY_LAUNCHER_ID ?? "").trim(),
  );

  const d1Check = (async () => {
    await env.DB.prepare("SELECT 1 AS ok").first();
    return true;
  })();

  // Cached last-good peak counts: one Coinset timeout must
  // not flip health degraded or stall it for 10s.
  const coinsetCheck = (async (): Promise<number | null> => {
    const pk = await peak(env, ctx);
    return pk && pk.height > 0 ? pk.height : null;
  })();

  const indexerCheck = (async () => {
    return await cachedState(env, ctx);
  })();

  const priceCheck = (async () => {
    return (await cachedAction(env, ctx, "price", "getChiaPrice", {}, 60000,
      (v) => typeof v?.usd === "number" && v.usd > 0)) as {
      usd: number | null;
      change24h: number | null;
      updatedAt: string | null;
    };
  })();

  const [d1, coinset, indexer, price, checkpoint] = await Promise.allSettled([
    d1Check,
    coinsetCheck,
    indexerCheck,
    priceCheck,
    cacheGet(env, "indexer_checkpoint"),
  ]);
  const batch = checkpoint.status === "fulfilled"
    ? (checkpoint.value?.value as Checkpoint | undefined)
    : undefined;

  const d1Ok = d1.status === "fulfilled" && d1.value === true;
  const coinsetHeight =
    coinset.status === "fulfilled" ? coinset.value : null;
  const coinsetOk = coinsetHeight !== null;
  const state = indexer.status === "fulfilled" ? indexer.value : null;
  const registryLineageReachable = Boolean(
    state?.indexer.ok && state.registry,
  );
  // Empty registry is intentional (new registry after OAuth):
  // indexer is ok serving the clean empty state.
  const indexerOk = Boolean(
    state?.indexer.ok &&
      (!registryLauncherConfigured || registryLineageReachable),
  );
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
      checkpoint_height: batch?.height ?? null,
      batch_from: batch?.batchFrom ?? null,
      batch_to: batch?.batchTo ?? null,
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
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: cors(origin) });
    try {
      if (path === "/api/health" && request.method === "GET") {
        const result = await health(env, ctx);
        return json(result, result.status === "ok" ? 200 : 503, origin);
      }
      if (path === "/api/webhooks/coinset" && request.method === "POST") {
        const raw = await request.text();
        let body:any={}; try{body=JSON.parse(raw)}catch{}
        if (body.type === "coinset.webhook.verify") return json({challenge: body.challenge ?? request.headers.get("x-coinset-webhook-challenge")},200,origin);
        const secrets=(env.COINSET_WEBHOOK_SECRET||"").split(",").map((x:string)=>x.trim()).filter(Boolean);
        if (secrets.length) {
          const ts=request.headers.get("x-coinset-timestamp-ms")||""; const sig=(request.headers.get("x-coinset-signature")||"").toLowerCase();
          let ok=false;
          for (const secret of secrets) {
            const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
            const mac=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(ts+"."+raw));
            const hex=[...new Uint8Array(mac)].map(b=>b.toString(16).padStart(2,"0")).join("");
            if (hex===sig) { ok=true; break; }
          }
          if (!ok) return json({error:"Invalid signature."},401,origin);
        }
        // Throttle: at most one webhook-triggered batch per
        // 60s (atomic claim in D1, safe across isolates).
        // Throttled events are acked, not lost: the cron batch
        // indexes from the checkpoint, covering their heights.
        const now=Date.now();
        const claim=await env.DB.prepare("INSERT INTO cache(key,value,updated_at) VALUES('webhook_last_index','1',?) ON CONFLICT(key) DO UPDATE SET updated_at=excluded.updated_at WHERE cache.updated_at<? RETURNING updated_at").bind(now,now-60000).first().catch(()=>null);
        if(!claim) return json({ok:true,throttled:true},200,origin);
        const eventId=request.headers.get("x-coinset-event-id");
        if (eventId) { const seen=await env.DB.prepare("INSERT OR IGNORE INTO webhook_events(event_id,received_at) VALUES(?,?)").bind(eventId,Date.now()).run(); if(!seen.meta.changes) return json({ok:true,duplicate:true},200,origin); }
        ctx.waitUntil(refreshState(env).catch(()=>{}));
        return json({ok:true,batch:true},200,origin);
      }
      // Frontend endpoints (D1 cache, stale-while-revalidate).
      // Full indexed state is web-internal only: the public
      // /api/state route is hidden (404) and the web reads
      // /api/internal/state with its x-xia-web header.
      if (path === "/api/state")
        return json({ error: "Not found." }, 404, origin);
      if (path === "/api/internal/state") {
        if (request.headers.get("x-xia-web") !== "1")
          return json({ error: "Not found." }, 404, origin);
        return json(await cachedState(env,ctx),200,origin);
      }
      if (path === "/api/price") return json(await cachedAction(env,ctx,"price","getChiaPrice",{},60000,(v:any)=>typeof v?.usd==="number"&&v.usd>0),200,origin);
      if (path === "/api/fee") { const fee = (await runAction(env,"getFeeEstimate",{})) as { feeMojos: number }; return json({ feeMojos: fee.feeMojos, fee_xch: xchOf(fee.feeMojos) },200,origin); }
      if (path === "/api/block-records" && request.method === "POST") {
        const args:any=await request.json(); const key="blocks:"+(args.heights||[]).join(",");
        return json(await runAction(env,"getBlockRecords",args),200,origin);
      }
      const actionMatch = /^\/api\/actions\/([A-Za-z]+)$/.exec(path);
      if (actionMatch && request.method === "POST") {
        const name = actionMatch[1] as string;
        if (name.startsWith("get")) throw new Error("Read actions are GET.");
        const result = await runAction(
          env,
          name,
          await request.json().catch(() => ({})),
        );
        // A mutation must show on the next state read (a placed
        // bid in the book, a cancelled bid gone), never behind
        // the stale-while-revalidate cache.
        if (!name.startsWith("fetch")) {
          stateMem = null;
          await env.DB.prepare("DELETE FROM cache WHERE key='state'")
            .run()
            .catch(() => {});
        }
        return json(result, 200, origin);
      }

      // Public read API
      const state = await cachedState(env,ctx);
      if (path === "/api/tokens") {
        const ticker = url.searchParams.get("ticker");
        const rows = state.tokens
          .filter((t) => !ticker || t.ticker === ticker.toUpperCase())
          .map(publicToken);
        const p = paginate(rows, url);
        return json({ tokens: p.items, ...pageMeta(p) }, 200, origin, 10);
      }
      const tokenMatch = /^\/api\/tokens\/(.+)-([0-9a-fA-F]{64})$/.exec(path);
      if (tokenMatch) {
        const token = state.tokens.find(
          (t) =>
            t.ticker === decodeURIComponent(tokenMatch[1] as string) &&
            t.deployId?.replace(/^0x/i, "").toLowerCase() ===
              (tokenMatch[2] as string).toLowerCase(),
        );
        if (!token) return json({ error: "Token not found." }, 404, origin);
        return json(publicToken(token), 200, origin, 10);
      }
      if (path === "/api/offers") {
        const ticker = url.searchParams.get("ticker");
        const status = statusFilter(url);
        const rows = state.offers
          .filter((o) => !ticker || o.ticker === ticker.toUpperCase())
          .filter((o) => status === "all" || o.status === status)
          .map(publicOffer);
        const p = paginate(rows, url);
        return json({ offers: p.items, ...pageMeta(p) }, 200, origin, 10);
      }
      if (path === "/api/bids") {
        const ticker = url.searchParams.get("ticker");
        const status = statusFilter(url);
        const rows = (state.bids ?? [])
          .filter((b) => !ticker || b.ticker === ticker.toUpperCase())
          .filter((b) => status === "all" || b.status === status)
          .map((b) => publicBid(state, b));
        const p = paginate(rows, url);
        return json({ bids: p.items, ...pageMeta(p) }, 200, origin, 10);
      }
      if (path === "/api/transactions") {
        const rows = transactions(state, {
          ticker: url.searchParams.get("ticker")?.toUpperCase() ?? null,
          status: url.searchParams.get("status"),
          type: url.searchParams.get("type"),
          address: url.searchParams.get("address"),
        });
        const p = paginate(rows, url);
        return json({ transactions: p.items, ...pageMeta(p) }, 200, origin, 10);
      }
      if (path === "/api/blocks/latest") {
        const pk = await peak(env, ctx);
        const height = pk?.height ?? state.height;
        let timestamp = pk?.timestamp ?? null;
        if (timestamp === null && height > 0) {
          const records = (await runAction(env,"getBlockRecords",{heights:[height]})) as { records: { timestamp: number | null }[] };
          timestamp = records.records[0]?.timestamp ?? null;
        }
        return json({height,header_hash:pk?.headerHash ?? null,timestamp,date:timestamp?new Date(timestamp*1000).toISOString():null,inscriptions:inscriptionsAt(state,height),transactions:state.events.filter(e=>e.height===height).length},200,origin,10);
      }
      if (path === "/api/blocks") {
        // Blocks with XIA activity, newest first, plus the
        // current peak so page 1 always starts at the tip.
        const heights = new Set<number>([
          ...state.events.map((e) => e.height),
          ...state.tokens.map((t) => t.createdHeight),
          ...state.coins.map((c) => c.createdHeight),
        ]);
        const pk = await peak(env, ctx);
        if (pk?.height) heights.add(pk.height);
        const rows = [...heights]
          .filter((h) => h > 0)
          .sort((a, b) => b - a)
          .map((height) => ({
            height,
            inscriptions: inscriptionsAt(state, height),
            transactions: state.events.filter((e) => e.height === height).length,
            date: state.events.find((e) => e.height === height)?.date ?? null,
          }));
        const p = paginate(rows, url);
        return json({ blocks: p.items, ...pageMeta(p) }, 200, origin, 10);
      }
      const blockMatch = /^\/api\/blocks\/(\d+)$/.exec(path);
      if (blockMatch) {
        const height = Number(blockMatch[1]);
        const records = (await runAction(env,"getBlockRecords",{heights:[height]})) as { records: { headerHash: string | null; timestamp: number | null }[] };
        const record = records.records[0];
        if (!record?.headerHash) return json({ error: "Block not found." }, 404, origin);
        return json({
          height,
          header_hash: record.headerHash,
          timestamp: record.timestamp,
          date: record.timestamp ? new Date(record.timestamp * 1000).toISOString() : null,
          inscriptions: inscriptionsAt(state, height),
          transactions: transactions(state).filter((r) => r.block === height),
        }, 200, origin, 3600);
      }
      const walletMatch = /^\/api\/wallets\/([^/]+)$/.exec(path);
      if (walletMatch) {
        const address = decodeURIComponent(walletMatch[1] as string);
        const lots = state.coins.filter(
          (c) => c.ownerAddress === address && c.spentHeight === null,
        );
        const deployed = state.tokens.filter((t) => t.deployerAddress === address);
        return json({
          address,
          lots: lots.length,
          deployed: deployed.length,
          deployed_tokens: deployed.map((t) => t.ticker),
          offers_open: state.offers.filter(
            (o) => o.sellerAddress === address && o.status === "open",
          ).length,
          bids_open: (state.bids ?? []).filter(
            (b) => b.buyerAddress === address && b.status === "open",
          ).length,
        }, 200, origin, 10);
      }
      const lotsMatch = /^\/api\/wallets\/([^/]+)\/lots$/.exec(path);
      if (lotsMatch) {
        const address = decodeURIComponent(lotsMatch[1] as string);
        const ticker = url.searchParams.get("ticker");
        const status = (url.searchParams.get("status") ?? "unspent").toLowerCase();
        const rows = state.coins
          .filter((c) => c.ownerAddress === address)
          .filter((c) => !ticker || c.ticker === ticker.toUpperCase())
          .filter((c) =>
            status === "all" ? true
            : status === "spent" ? c.spentHeight !== null
            : c.spentHeight === null,
          )
          .map(publicLot);
        const p = paginate(rows, url);
        return json({ address, lots: p.items, ...pageMeta(p) }, 200, origin, 10);
      }
      const activityMatch = /^\/api\/activity\/([^/]+)$/.exec(path);
      if (activityMatch) {
        const address = decodeURIComponent(activityMatch[1] as string);
        const short =
          address.length > 13
            ? `${address.slice(0, 6)}…${address.slice(-6)}`
            : address;
        const rows = transactions(state).filter(
          (r) =>
            r.from === address ||
            r.to === address ||
            r.summary.includes(short) ||
            r.detail.includes(short),
        );
        const p = paginate(rows, url);
        return json(
          {
            address,
            lots: state.coins
              .filter((c) => c.ownerAddress === address && c.spentHeight === null)
              .map(publicLot),
            offers: state.offers
              .filter(
                (o) => o.sellerAddress === address || o.buyerAddress === address,
              )
              .map(publicOffer),
            bids: (state.bids ?? [])
              .filter(
                (b) => b.buyerAddress === address || b.sellerAddress === address,
              )
              .map((b) => publicBid(state, b)),
            transactions: p.items,
            ...pageMeta(p),
          },
          200,
          origin,
        );
      }
      if (path === "/api/stats") {
        const pk = await peak(env, ctx);
        return json({
          registry_launcher_id:
            state.registry?.launcherId ??
            ((env.REGISTRY_LAUNCHER_ID ?? "").trim().toLowerCase() || null),
          tokens: state.tokens.length,
          inscriptions:
            state.tokens.length +
            state.tokens.reduce((sum, t) => sum + t.mintedLots, 0),
          minted_lots: state.tokens.reduce((sum, t) => sum + t.mintedLots, 0),
          holders: new Set(
            state.coins
              .filter((c) => c.spentHeight === null && c.ownerAddress !== "")
              .map((c) => c.ownerAddress),
          ).size,
          offers_open: state.offers.filter((o) => o.status === "open").length,
          bids_open: (state.bids ?? []).filter((b) => b.status === "open").length,
          volume_xch: state.tokens.reduce((sum, t) => sum + t.volumeXch, 0),
          latest_block: pk?.height ?? state.height,
        }, 200, origin, 10);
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
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    // Cron is the batch trigger: force past the 60s gate,
    // refreshState still skips when peak <= checkpoint.
    ctx.waitUntil((async()=>{await env.DB.prepare("DELETE FROM webhook_events WHERE received_at<?").bind(Date.now()-12*3600000).run().catch(()=>{});await refreshPeak(env);await refreshState(env,0);await cachedAction(env,undefined,"price","getChiaPrice",{},0,(v:any)=>typeof v?.usd==="number"&&v.usd>0);await runAction(env,"getFeeEstimate",{});})().catch(()=>{}));
  },
};
