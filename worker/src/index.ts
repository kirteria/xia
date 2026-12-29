// XIA data API Worker: 
//
// Public read API (Docs -> API Reference):
//   GET /api/health
//   GET /api/tokens
//   GET /api/tokens/{ticker}-{coinId}
//   GET /api/offers?ticker=XIA
//   GET /api/bids?ticker=XIA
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
async function refreshState(env:Env){if(!refreshing)refreshing=runAction(env,"getState",{}).then(async v=>{await cacheSet(env,"state",v);return v}).finally(()=>refreshing=null);return refreshing}
type Peak={height:number,headerHash:string|null,timestamp:number|null,prevTxHeight:number|null};
// Last-good Coinset peak, memory + D1. Coinset intermittently
// times out; a stale peak beats null/slow on every request.
let peakMem:{v:Peak,at:number}|null=null;
let peakRefreshing:Promise<Peak|null>|null=null;
async function fetchPeak(env:Env):Promise<Peak|null>{const base=(env.COINSET_API??"").trim().replace(/\/+$/,"");if(!base)return null;try{const r=await fetch(`${base}/get_blockchain_state`,{method:"POST",headers:{"content-type":"application/json",...(env.COINSET_API_KEY?{authorization:`Bearer ${env.COINSET_API_KEY}`}:{})},body:"{}",signal:AbortSignal.timeout(4000)});if(!r.ok)return null;const j:any=await r.json();const pk=j?.blockchain_state?.peak;if(!pk||typeof pk.height!=="number"||pk.height<=0)return null;const v:Peak={height:pk.height,headerHash:typeof pk.header_hash==="string"?pk.header_hash:null,timestamp:typeof pk.timestamp==="number"?pk.timestamp:null,prevTxHeight:typeof pk.prev_transaction_block_height==="number"?pk.prev_transaction_block_height:null};peakMem={v,at:Date.now()};await cacheSet(env,"peak",v);return v}catch{return null}}
function refreshPeak(env:Env){if(!peakRefreshing)peakRefreshing=fetchPeak(env).finally(()=>peakRefreshing=null);return peakRefreshing}
async function peak(env:Env,ctx?:ExecutionContext):Promise<Peak|null>{let cached=peakMem;if(!cached){const c=await cacheGet(env,"peak");if(c&&typeof c.value?.height==="number"&&c.value.height>0){cached={v:c.value as Peak,at:Date.now()-c.age};peakMem=cached}}if(cached&&Date.now()-cached.at<10000)return cached.v;if(cached&&ctx){ctx.waitUntil(refreshPeak(env).catch(()=>null));return cached.v}return (await refreshPeak(env))??cached?.v??null}
async function cachedState(env:Env,ctx?:ExecutionContext):Promise<State>{const c=await cacheGet(env,"state");let state:State;if(c){if(c.age>10000&&ctx)ctx.waitUntil(refreshState(env).catch(()=>{}));state=c.value as State}else state=await refreshState(env) as State;const pk=await peak(env,ctx);if(pk&&pk.height>state.height)return {...state,height:pk.height};return state}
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

const publicBid = (b: State["bids"][number]) => ({
  ticker: b.ticker,
  amount: b.amount,
  price_mojos: b.priceMojos,
  buyer: b.buyerAddress,
  seller: b.sellerAddress,
  status: b.status,
  block: b.filledHeight ?? b.cancelledHeight ?? b.createdHeight,
  date: b.historyAt,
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
  const tokenByTicker = new Map(state.tokens.map((t) => [t.ticker, t]));
  const rows = state.events.map((e) => {
    const found = state.tokens.map((t) => t.ticker).find((t) =>
      new RegExp(`(^|[^A-Z0-9])${t}([^A-Z0-9]|$)`).test(e.summary),
    );
    const amount = /^([\d,]+)/.exec(e.summary)?.[1];
    const token = found ? tokenByTicker.get(found) : undefined;
    const filled = e.kind === "TRADE"
      ? state.offers.find((o) => o.status === "filled" && o.filledHeight === e.height && o.ticker === found)
      : undefined;
    return {
      type: e.kind === "TRADE" ? "Sell"
        : e.kind === "BID" ? "Bid"
        : e.kind === "CANCEL BID" ? "Cancel Bid"
        : e.kind.charAt(0) + e.kind.slice(1).toLowerCase(),
      ticker: found ?? null,
      amount: e.kind === "DEPLOY" ? (token?.maxSupply ?? null)
        : amount ? Number(amount.replace(/,/g, "")) : null,
      value_mojos: e.kind === "MINT" ? (token && token.mintPriceMojos > 0 ? token.mintPriceMojos : null)
        : e.kind === "BID" || e.kind === "CANCEL BID"
          ? ((state.bids ?? []).find((b) => b.ticker === found && b.createdHeight <= e.height && e.summary.includes(`${b.priceMojos / MOJOS_PER_XCH}`))?.priceMojos
            ?? (Math.round(Number(/at ([\d.]+) XCH/.exec(e.summary)?.[1] ?? 0) * MOJOS_PER_XCH) || null))
        : filled ? filled.priceMojos : null,
      address: e.kind === "DEPLOY" ? (token?.deployerAddress ?? null)
        : e.kind === "BID" || e.kind === "CANCEL BID"
          ? ((state.bids ?? []).find((b) => b.ticker === found && b.buyerLabel !== "" && e.detail.includes(b.buyerLabel))?.buyerAddress ?? null)
        : filled ? filled.buyerAddress : null,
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
      date: o.historyAt ?? null,
    });
  }
  return rows
    .filter((r) => !ticker || r.ticker === ticker)
    .filter((r) => !status || r.status.toLowerCase() === status.toLowerCase())
    .sort((a, b) => b.block - a.block);
}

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
        const eventId=request.headers.get("x-coinset-event-id");
        if (eventId) { const seen=await env.DB.prepare("INSERT OR IGNORE INTO webhook_events(event_id,received_at) VALUES(?,?)").bind(eventId,Date.now()).run(); if(!seen.meta.changes) return json({ok:true,duplicate:true},200,origin); }
        ctx.waitUntil(refreshState(env).catch(()=>{}));
        return json({ok:true},200,origin);
      }
      // Frontend endpoints (D1 cache, stale-while-revalidate)
      if (path === "/api/state") return json(await cachedState(env,ctx),200,origin);
      if (path === "/api/price") return json(await cachedAction(env,ctx,"price","getChiaPrice",{},60000,(v:any)=>typeof v?.usd==="number"&&v.usd>0),200,origin);
      if (path === "/api/fee") return json(await cachedAction(env,ctx,"fee","getFeeEstimate",{},15000,(v:any)=>typeof v?.feeMojos==="number"&&v.feeMojos>0),200,origin);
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
        if (!name.startsWith("fetch"))
          await env.DB.prepare("DELETE FROM cache WHERE key='state'")
            .run()
            .catch(() => {});
        return json(result, 200, origin);
      }

      // Public read API
      const state = await cachedState(env,ctx);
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
      if (path === "/api/bids") {
        const ticker = url.searchParams.get("ticker");
        const status = url.searchParams.get("status") ?? "open";
        return json(
          {
            bids: (state.bids ?? [])
              .filter((b) => !ticker || b.ticker === ticker)
              .filter((b) => status === "all" || b.status === status)
              .map(publicBid),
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
        const pk = await peak(env, ctx);
        const height = pk?.height ?? state.height;
        let timestamp = pk?.timestamp ?? null;
        if (timestamp === null && height > 0) {
          const records = (await runAction(env,"getBlockRecords",{heights:[height]})) as { records: { timestamp: number | null }[] };
          timestamp = records.records[0]?.timestamp ?? null;
        }
        return json({height,header_hash:pk?.headerHash ?? null,timestamp,date:timestamp?new Date(timestamp*1000).toISOString():null,inscriptions:state.coins.filter(c=>c.createdHeight===height).length},200,origin);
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
            bids: (state.bids ?? [])
              .filter(
                (b) => b.buyerAddress === address || b.sellerAddress === address,
              )
              .map(publicBid),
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
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil((async()=>{await env.DB.prepare("DELETE FROM webhook_events WHERE received_at<?").bind(Date.now()-7*86400000).run().catch(()=>{});await refreshPeak(env);await refreshState(env);await cachedAction(env,undefined,"price","getChiaPrice",{},0,(v:any)=>typeof v?.usd==="number"&&v.usd>0);await cachedAction(env,undefined,"fee","getFeeEstimate",{},0,(v:any)=>typeof v?.feeMojos==="number"&&v.feeMojos>0);})().catch(()=>{}));
  },
};
