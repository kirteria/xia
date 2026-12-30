// @ts-nocheck -- ported action handlers, validated by zod at runtime
// XIA full-working server: Coinset registry-v4 lineage indexer plus
// offer/name/send records. Chain truth comes from Coinset polling of
// the canonical registry launcher lineage; deploy/mint parameters,
// inscription owners, trades and prices are decoded from spend
// solutions and verified by puzzle-hash recomputation, never
// invented. Wallet signing happens client-side with Chia Cloud
// Vault over OAuth; no wallet credential or seed ever reaches
// this server. Sell offer
// strings are stored here so the order book can serve them to
// buyers (a Chia offer is a bearer instrument by design).

import { z } from "zod";
import type { DrizzleD1Database } from "drizzle-orm/d1";

// Worker port shim: the indexer/action logic below is the same
// code the artifact server runs; only the action wrapper and the
// DB type change (D1 through drizzle-orm/d1).
type SpaceDb<_S> = DrizzleD1Database<typeof schema>;
type ActionsModule = Record<string, unknown>;
const defineAction = <T>(config: T): T => config;
import { asc, desc, eq, notInArray } from "drizzle-orm";
import * as schema from "./schema";

const MOJOS_PER_XCH = 1_000_000_000_000;
type Db = SpaceDb<typeof schema>;

const xchMsg = (x: number) =>
  x.toFixed(12).replace(/\.?0+$/, "") || "0";
const fmtXchMojos = (mojos: number) => {
  const sign = mojos < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(mojos));
  const whole = Math.floor(abs / MOJOS_PER_XCH);
  const frac = abs % MOJOS_PER_XCH;
  return `${sign}${whole}.${String(frac).padStart(12, "0")}`;
};
const shortAddress = (address: string) =>
  !address
    ? "-"
    : address.length > 13
      ? `${address.slice(0, 6)}…${address.slice(-6)}`
      : address;

async function logEvent(db: Db, height: number, kind: string, summary: string, detail: string, timestamp?: number) {
  await db.insert(schema.events).values({ height, kind, summary, detail, ...(timestamp ? { createdAt: new Date(timestamp*1000) } : {}) });
}

// D1 optimization: sync writes are collected and sent with
// db.batch() (one round trip per chunk), and unchanged rows
// are never rewritten. A quiet batch (no new XIA activity)
// now costs zero row writes instead of rewriting every
// token/coin/event row each minute. Permanent history rows
// are never pruned here; only stale indexed duplicates are
// removed, exactly as before.
async function batchWrite(db: Db, stmts: any[]) {
  for (let i = 0; i < stmts.length; i += 50)
    await db.batch(stmts.slice(i, i + 50) as any);
}
const rowChanged = (row: any, values: Record<string, unknown>) =>
  Object.entries(values).some(([k, v]) => {
    if (v === undefined) return false;
    const cur = row[k] instanceof Date ? row[k].getTime() : row[k];
    const next = v instanceof Date ? v.getTime() : v;
    return cur !== next;
  });

async function getWallet(db: Db) {
  const rows = await db.select().from(schema.wallet).limit(1);
  const row = rows[0];
  if (row) return row;
  const [created] = await db
    .insert(schema.wallet)
    .values({ id: 1, address: "", xchMojos: 0, height: 0 })
    .returning();
  if (!created) throw new Error("Wallet could not be initialized.");
  return created;
}

const txResponse = z.object({ message: z.string(), height: z.number() });
type TxResult = z.infer<typeof txResponse>;
const deployResponse = txResponse.extend({ txId: z.string() });
type DeployResult = z.infer<typeof deployResponse>;

const addressField = z
  .string()
  .trim()
  .min(24)
  .max(90)
  .regex(/^xch1[0-9a-z]+$/i, "Address must look like xch1…");

async function loadCoin(db: Db, coinDbId: number) {
  const rows = await db
    .select()
    .from(schema.coins)
    .where(eq(schema.coins.id, coinDbId))
    .limit(1);
  const coin = rows[0];
  if (!coin) throw new Error("Inscription coin not found in the indexer.");
  return coin;
}

// Live Chia price / fee / block-record caches (price API + Coinset).
let chiaPriceCache: {
  usd: number | null;
  change24h: number | null;
  updatedAt: string | null;
  fetchedAt: number;
} | null = null;
let feeEstimateCache: { feeMojos: number | null; fetchedAt: number } | null =
  null;
// Coinset timeout fallback: 0.00001 XCH. Exact Coinset result
// still wins whenever it answers; this only stands in on failure
// so Gas never shows "-" and mint/actions never stop on fee.
const FEE_FALLBACK_MOJOS = 10_000_000;
const blockRecordCache = new Map<
  number,
  { headerHash: string | null; timestamp: number | null }
>();

// ---------------------------------------------------------------------------
// CLVM (sync SHA-256, SExp parse/tree-hash/curry) for puzzle proof.
// ---------------------------------------------------------------------------
const SHA_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
function sha256(msg: Uint8Array): Uint8Array {
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ];
  const bitLen = msg.length * 8;
  const paddedLen = ((msg.length + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 4, bitLen >>> 0);
  dv.setUint32(paddedLen - 8, Math.floor(bitLen / 4294967296));
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let block = 0; block < paddedLen; block += 64) {
    for (let t = 0; t < 16; t++) w[t] = dv.getUint32(block + t * 4);
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15]!, 7) ^ rotr(w[t - 15]!, 18) ^ (w[t - 15]! >>> 3);
      const s1 = rotr(w[t - 2]!, 17) ^ rotr(w[t - 2]!, 19) ^ (w[t - 2]! >>> 10);
      w[t] = (w[t - 16]! + s0 + w[t - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H as [
      number, number, number, number, number, number, number, number,
    ];
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA_K[t]! + w[t]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0]! + a) >>> 0; H[1] = (H[1]! + b) >>> 0;
    H[2] = (H[2]! + c) >>> 0; H[3] = (H[3]! + d) >>> 0;
    H[4] = (H[4]! + e) >>> 0; H[5] = (H[5]! + f) >>> 0;
    H[6] = (H[6]! + g) >>> 0; H[7] = (H[7]! + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, H[i]!);
  return out;
}

type SExp = { atom: Uint8Array } | { pair: [SExp, SExp] };
const sAtom = (bytes: Uint8Array): SExp => ({ atom: bytes });
const sCons = (a: SExp, b: SExp): SExp => ({ pair: [a, b] });
const sNil: SExp = { atom: new Uint8Array(0) };
function sIntAtom(n: bigint): SExp {
  if (n === 0n) return sNil;
  const neg = n < 0n;
  let v = neg ? -n : n;
  const bytes: number[] = [];
  while (v > 0n) {
    bytes.unshift(Number(v & 0xffn));
    v >>= 8n;
  }
  if (!neg && (bytes[0] ?? 0) & 0x80) bytes.unshift(0);
  if (neg) {
    for (let i = 0; i < bytes.length; i++) bytes[i] = ~bytes[i]! & 0xff;
    for (let i = bytes.length - 1; i >= 0; i--) {
      bytes[i] = (bytes[i]! + 1) & 0xff;
      if (bytes[i]) break;
    }
    if (!((bytes[0] ?? 0) & 0x80)) bytes.unshift(0xff);
  }
  return sAtom(new Uint8Array(bytes));
}
function toSExp(v: unknown): SExp {
  if (v === null || v === undefined) return sNil;
  if (v instanceof Uint8Array) return sAtom(v);
  if (typeof v === "number" || typeof v === "bigint") return sIntAtom(BigInt(v));
  if (Array.isArray(v)) {
    let out: SExp = sNil;
    for (let i = v.length - 1; i >= 0; i--) out = sCons(toSExp(v[i]), out);
    return out;
  }
  if (typeof v === "object" && ("atom" in v || "pair" in v)) return v as SExp;
  throw new Error("cannot convert to SExp");
}
function parseSExp(bytes: Uint8Array): SExp {
  let pos = 0;
  const read = (): SExp => {
    if (pos >= bytes.length) throw new Error("unexpected end of CLVM");
    const b = bytes[pos++]!;
    if (b === 0xff) {
      const f = read();
      return sCons(f, read());
    }
    if (b === 0x80) return sNil;
    if (b < 0x80) return sAtom(new Uint8Array([b]));
    let len: number;
    if ((b & 0xc0) === 0x80) len = b & 0x3f;
    else if ((b & 0xe0) === 0xc0) len = ((b & 0x1f) << 8) | bytes[pos++]!;
    else if ((b & 0xf0) === 0xe0) {
      len = ((b & 0x0f) << 16) | (bytes[pos]! << 8) | bytes[pos + 1]!;
      pos += 2;
    } else if ((b & 0xf8) === 0xf0) {
      len =
        ((b & 0x07) << 24) |
        (bytes[pos]! << 16) |
        (bytes[pos + 1]! << 8) |
        bytes[pos + 2]!;
      pos += 3;
    } else if (b === 0xf8) {
      len =
        (bytes[pos]! << 24) |
        (bytes[pos + 1]! << 16) |
        (bytes[pos + 2]! << 8) |
        bytes[pos + 3]!;
      pos += 4;
    } else throw new Error("bad CLVM length prefix");
    const a = bytes.slice(pos, pos + len);
    pos += len;
    if (a.length !== len) throw new Error("truncated CLVM atom");
    return sAtom(a);
  };
  const out = read();
  if (pos !== bytes.length) throw new Error("trailing bytes in CLVM");
  return out;
}
function treeHash(sexp: SExp): Uint8Array {
  if ("pair" in sexp) {
    const data = new Uint8Array(65);
    data[0] = 2;
    data.set(treeHash(sexp.pair[0]), 1);
    data.set(treeHash(sexp.pair[1]), 33);
    return sha256(data);
  }
  const data = new Uint8Array(1 + sexp.atom.length);
  data[0] = 1;
  data.set(sexp.atom, 1);
  return sha256(data);
}
function curry(prog: SExp, args: (Uint8Array | SExp)[]): SExp {
  let env: SExp = sIntAtom(1n);
  for (let i = args.length - 1; i >= 0; i--) {
    const a = args[i] instanceof Uint8Array ? sAtom(args[i] as Uint8Array) : (args[i] as SExp);
    env = toSExp([4, sCons(sIntAtom(1n), a), env]);
  }
  return toSExp([2, sCons(sIntAtom(1n), prog), env]);
}
const hexToBytes = (hex: string): Uint8Array => {
  const clean = hex.trim().replace(/^0x/i, "");
  const padded = clean.length % 2 ? `0${clean}` : clean;
  const out = new Uint8Array(padded.length / 2);
  for (let i = 0; i < out.length; i++)
    out[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  return out;
};
const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const hx = (bytes: Uint8Array): string => `0x${bytesToHex(bytes)}`;
const sexpList = (sexp: SExp): SExp[] => {
  const out: SExp[] = [];
  let node: SExp = sexp;
  while ("pair" in node) {
    out.push(node.pair[0]);
    node = node.pair[1];
  }
  return out;
};
const sexpAtomHex = (sexp: SExp | undefined): string | null =>
  sexp && "atom" in sexp ? hx(sexp.atom) : null;
const sexpInt = (sexp: SExp | undefined): bigint | null => {
  if (!sexp || !("atom" in sexp)) return null;
  if (sexp.atom.length === 0) return 0n;
  let v = 0n;
  for (const b of sexp.atom) v = (v << 8n) | BigInt(b);
  if ((sexp.atom[0] ?? 0) & 0x80) v -= 1n << BigInt(sexp.atom.length * 8);
  return v;
};
function curryParts(prog: SExp): { modHash: string; args: SExp[] } | null {
  if (!("pair" in prog)) return null;
  const items = sexpList(prog);
  if (items.length !== 3) return null;
  const quoted = items[1];
  if (!quoted || !("pair" in quoted)) return null;
  const modHash = hx(treeHash(quoted.pair[1]));
  const args: SExp[] = [];
  let env: SExp | undefined = items[2];
  while (env && "pair" in env) {
    const envItems = sexpList(env);
    if (envItems.length !== 3) break;
    const argPair = envItems[1];
    if (!argPair || !("pair" in argPair)) break;
    args.push(argPair.pair[1]);
    env = envItems[2];
  }
  return { modHash, args };
}

function puzzleHashToAddress(puzzleHashHex: string): string {
  const charset = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  const data = hexToBytes(puzzleHashHex);
  const words: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const byte of data) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((acc >> bits) & 31);
    }
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  const hrp = "xch";
  const values = [
    ...Array.from(hrp, (c) => c.charCodeAt(0) >> 5),
    0,
    ...Array.from(hrp, (c) => c.charCodeAt(0) & 31),
    ...words,
    0, 0, 0, 0, 0, 0,
  ];
  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let g = 0; g < 5; g++) if ((top >> g) & 1) chk ^= generators[g] ?? 0;
  }
  const polymod = (chk ^ 0x2bc830a3) >>> 0;
  const checksum = Array.from({ length: 6 }, (_, k) => (polymod >> (5 * (5 - k))) & 31);
  return `${hrp}1${[...words, ...checksum].map((w) => charset[w]).join("")}`;
}
const addressOfPh = (ph: string | null): string =>
  ph ? puzzleHashToAddress(ph) : "";
const labelOfPh = (ph: string | null): string => shortAddress(addressOfPh(ph));


// ---------------------------------------------------------------------------
// Registry v4 indexer: canonical launcher lineage from Coinset.
// ---------------------------------------------------------------------------
// Set from Worker variable REGISTRY_LAUNCHER_ID (wrangler [vars]).
let REGISTRY_LAUNCHER_ID = "";
let COINSET_API = "";
export function setCoinsetApi(v:string){COINSET_API=(v||"").replace(/\/$/,"");}
// Optional Worker variable COINSET_API_KEY: sent as Bearer on
// Coinset calls when Master sets it in Cloudflare. Public API
// works without it; key lifts limits/authenticates.
let COINSET_API_KEY = "";
export function setCoinsetApiKey(v: string | undefined) { COINSET_API_KEY = (v || "").trim(); }
export function coinsetHeaders(): Record<string, string> {
  return { "Content-Type": "application/json",
    ...(COINSET_API_KEY ? { Authorization: `Bearer ${COINSET_API_KEY}` } : {}) };
}
let CHIA_PRICE_API_URL = "";
let CHIA_PRICE_FALLBACK_API_URL = "";
export function setChiaPriceApi(primary: string | undefined, fallback: string | undefined) {
  CHIA_PRICE_API_URL = (primary || "").trim();
  CHIA_PRICE_FALLBACK_API_URL = (fallback || "").trim();
}
export function setRegistryLauncherId(id: string | undefined) {
  const v = (id ?? "").trim().toLowerCase();
  // Empty variable = no registry yet: clean empty state, no
  // tokens. A new registry launcher ID is set later.
  if (v && !/^0x[0-9a-f]{64}$/.test(v))
    throw new Error("REGISTRY_LAUNCHER_ID Worker variable invalid.");
  if (REGISTRY_LAUNCHER_ID !== v) {
    indexerCache = null;
    registryCache = null;
  }
  REGISTRY_LAUNCHER_ID = v;
}
const REG_MOD_HASH =
  "0xac68873f35a02935d82783706e7d42d948c225ac10813bd25edc25a8ac949737";
const INSC_MOD_HASH =
  "0x35195fe282f3a5f890da19f66917941de7617a118ebf37046560c9f1033c1686";
const DELEGATE_MOD_HASH =
  "0x8d98e2e9e12c2a8e185a37492a5ce64ee3c9d631cc8c3f865f6f34ebfc2af66f";
const SETTLEMENT_PH =
  "0xcfbfdeed5c4ca2de3d0bf520b9cb4bb7743a359bd2e6a188d19ce7dffc21d3e7";
const REG_V4_HEX = "ff02ffff01ff02ffff03ffff09ff5fff8080ffff01ff02ff6cffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff81bfffff04ff82017fff808080808080808080ffff01ff02ffff03ffff09ff5fffff010180ffff01ff02ff6affff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff81bfffff04ff82017fff808080808080808080ffff01ff088080ff018080ff0180ffff04ffff01ffffffffff4946ff47ff0233ffff3c04ff01ff0102ffffffff02ffff03ff05ffff01ff04ff09ffff02ff44ffff04ff02ffff04ff0dffff04ff0bff808080808080ffff01ff04ff0bff808080ff0180ff02ffff03ff0bffff01ff02ff64ffff04ff02ffff04ff0dffff04ffff11ff0bffff010180ff8080808080ffff010980ff0180ffff04ffff04ff50ffff04ffff02ff81f6ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff8080808080808080ff808080ffff04ffff04ff40ffff01ff018080ffff04ffff04ff60ffff04ffff02ff5effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff8080808080808080ff808080ff80808080ffff02ffff03ff05ffff01ff02ff81b4ffff04ff02ffff04ff0dffff04ffff0bff81f8ffff0bff58ff6880ffff0bff81f8ffff0bff81f8ffff0bff58ff81b880ff0980ffff0bff81f8ff0bffff0bff58ff8080808080ff8080808080ffff010b80ff0180ff0bff05ff0bffff010180ffffff02ffff03ff05ffff01ff02ffff03ffff09ff11ff0b80ffff01ff02ffff03ffff15ff17ffff02ff64ffff04ff02ffff04ff09ffff01ff018080808080ffff01ff04ffff04ff0bffff04ffff10ffff02ff64ffff04ff02ffff04ff09ffff01ff0180808080ffff010180ff808080ff0d80ffff01ff088080ff0180ffff01ff04ff09ffff02ff4cffff04ff02ffff04ff0dffff04ff0bffff04ff17ff8080808080808080ff0180ffff01ff04ffff04ff0bffff01ff018080ff808080ff0180ff02ffff03ffff12ffff02ff42ffff04ff02ffff04ff81bfff80808080ffff02ff62ffff04ff02ffff04ff2fffff04ff81bfff808080808080ffff01ff04ffff04ff81f0ffff04ffff02ff81aeffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ffff02ff44ffff04ff02ffff04ff2fffff04ffff02ff81fcffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfff808080808080808080ff8080808080ff80808080808080ffff04ffff0101ffff04ffff04ff17ff8080ff8080808080ffff04ffff04ff48ffff04ffff02ff81bcffff04ff02ffff04ffff0bffff02ff64ffff04ff02ffff04ff81bfffff01ff808080808080ffff04ffff02ff5cffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfff808080808080808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0280808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0380808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0480808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0580808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0680808080ff80808080808080808080ff808080ffff02ff54ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff80808080808080808080ffff01ff088080ff0180ffff0bffff0bffff02ff64ffff04ff02ffff04ff81bfffff01ff808080808080ffff02ff64ffff04ff02ffff04ff81bfffff01ff0480808080ffff02ff5effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff808080808080808080ffff02ff81eeffff04ff02ffff04ffff04ffff018a584941344445504c4f59ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfffff04ff82017fff808080808080808080ff80808080ff04ffff0bffff02ff64ffff04ff02ffff04ff81bfffff01ff808080808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0280808080ffff04ffff02ff5cffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfff808080808080808080ffff04ffff05ffff14ffff02ff64ffff04ff02ffff04ff81bfffff01ff0380808080ffff02ff64ffff04ff02ffff04ff81bfffff01ff02808080808080ffff04ffff05ffff14ffff02ff64ffff04ff02ffff04ff81bfffff01ff0380808080ffff02ff64ffff04ff02ffff04ff81bfffff01ff02808080808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0480808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0580808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0680808080ffff01ff80808080808080808080ffffffffff12ffff02ff81feffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff8080808080ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0180808080ffff01ff80ff808080808080ffff02ffff03ffff15ffff0164ffff02ff64ffff04ff02ffff04ff05ffff01ff028080808080ff80ffff01ff010180ff0180ffff02ffff03ffff15ffff018203e8ffff02ff64ffff04ff02ffff04ff05ffff01ff038080808080ff80ffff01ff010180ff0180ffff09ffff02ff64ffff04ff02ffff04ff05ffff01ff0380808080ffff12ffff05ffff14ffff02ff64ffff04ff02ffff04ff05ffff01ff0380808080ffff02ff64ffff04ff02ffff04ff05ffff01ff02808080808080ffff02ff64ffff04ff02ffff04ff05ffff01ff02808080808080ffff02ff81b2ffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0480808080ff8080808080ff12ffff02ffff03ffff15ffff0101ffff10ffff02ff64ffff04ff02ffff04ff0bffff01ff0580808080ffff01018080ff80ffff01ff010180ff0180ffff02ffff03ffff15ffff0101ffff10ffff02ff64ffff04ff02ffff04ff0bffff01ff0680808080ffff01018080ff80ffff01ff010180ff0180ffff02ffff03ffff15ffff02ff64ffff04ff02ffff04ff0bffff01ff0680808080ffff05ffff14ffff02ff64ffff04ff02ffff04ff0bffff01ff0380808080ffff02ff64ffff04ff02ffff04ff0bffff01ff0280808080808080ff80ffff01ff010180ff0180ffff02ffff03ffff02ff81beffff04ff02ffff04ff05ffff04ffff0bffff02ff64ffff04ff02ffff04ff0bffff01ff808080808080ff8080808080ff80ffff01ff010180ff018080ffff02ff4effff04ff02ffff04ff05ffff04ffff02ff81eeffff04ff02ffff04ff5fff80808080ffff04ffff02ff81eeffff04ff02ffff04ff2fff80808080ffff04ffff02ff81eeffff04ff02ffff04ff17ff80808080ffff04ffff02ff81eeffff04ff02ffff04ff0bff80808080ffff04ffff02ff81eeffff04ff02ffff04ff05ff80808080ff808080808080808080ffff09ffff0cff05ff80ffff012080ff0580ff12ffff02ffff03ffff15ffff0130ff0580ff80ffff01ff010180ff0180ffff02ffff03ffff15ff05ffff013980ff80ffff01ff010180ff018080ffffff12ffff02ffff03ffff15ffff0141ff0580ff80ffff01ff010180ff0180ffff02ffff03ffff15ff05ffff015a80ff80ffff01ff010180ff018080ff02ffff03ffff12ffff02ff81b2ffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff8080808080ff80808080ffff02ff81b2ffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0180808080ff8080808080ffff01ff02ff5affff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfffff04ffff02ff66ffff04ff02ffff04ff2fffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff8080808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0180808080ff808080808080ff80808080808080808080ffff01ff088080ff0180ffff02ffff03ffff02ff64ffff04ff02ffff04ff82027fffff01ff0680808080ffff01ff04ffff04ff81f0ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0580808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0680808080ffff04ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0580808080ff8080ff8080808080ffff02ff81baffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfffff04ff82017fff8080808080808080808080ffff01ff02ff81baffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfffff04ff82017fff8080808080808080808080ff0180ffff04ffff04ff81f0ffff04ffff02ff81aeffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff82037fff80808080808080ffff04ffff0101ffff04ffff04ff17ff8080ff8080808080ffff04ffff04ff81f0ffff04ffff02ff52ffff04ff02ffff04ff0bffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff8080808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0180808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0280808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0180808080ff8080808080808080ffff04ffff0101ffff04ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0180808080ff8080ff8080808080ffff04ffff04ff48ffff04ffff02ff81faffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff8080808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0280808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0180808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0180808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0680808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0780808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0580808080ff80808080808080808080ff808080ffff02ff54ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff8080808080808080808080ff02ff81eeffff04ff02ffff04ffff04ffff0188584941344d494e54ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfffff04ff82017fff808080808080808080ff80808080ffffffff04ff13ffff04ff05ff1b8080ff02ffff03ff05ffff01ff02ffff03ffff09ff11ff0b80ffff01ff02ffff03ffff15ffff02ff64ffff04ff02ffff04ff09ffff01ff0380808080ff8080ffff01ff04ff09ffff04ffff02ff81b6ffff04ff02ffff04ff09ffff04ff17ff8080808080ff0d8080ffff01ff088080ff0180ffff01ff02ff46ffff04ff02ffff04ff09ffff04ffff02ff66ffff04ff02ffff04ff0dffff04ff0bffff04ff17ff808080808080ff808080808080ff0180ffff01ff088080ff0180ffff02ffff03ffff02ff64ffff04ff02ffff04ff05ffff01ff0780808080ffff01ff02ff4cffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0880808080ffff04ff0bffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0780808080ff808080808080ff8080ff0180ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff8080808080ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0180808080ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0280808080ffff04ffff11ffff02ff64ffff04ff02ffff04ff05ffff01ff0380808080ffff010180ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0480808080ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0580808080ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0680808080ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0780808080ffff04ffff02ff56ffff04ff02ffff04ff05ffff04ff0bff8080808080ff80808080808080808080ff02ffff03ff819fffff01ff02ffff03ff2fffff01ff0880ffff011780ff0180ffff01ff02ff81f4ffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff5fffff01ff0180808080ffff04ffff02ff81aeffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ffff02ff64ffff04ff02ffff04ff5fffff01ff0280808080ff80808080808080ff808080808080ff0180ffffff0bff81f8ffff0bff58ff81b080ffff0bff81f8ffff0bff81f8ffff0bff58ff81b880ff0580ffff0bff81f8ffff02ff81b4ffff04ff02ffff04ff07ffff04ffff0bff58ff5880ff8080808080ffff0bff58ff8080808080ffff02ff4effff04ff02ffff04ff05ffff04ffff02ff81eeffff04ff02ffff04ff2fff80808080ffff04ffff02ff81eeffff04ff02ffff04ff17ff80808080ffff04ffff02ff81eeffff04ff02ffff04ff0bff80808080ffff04ffff02ff81eeffff04ff02ffff04ff05ff80808080ff8080808080808080ff02ffff03ffff07ff0580ffff01ff0bffff0102ffff02ff81eeffff04ff02ffff04ff09ff80808080ffff02ff81eeffff04ff02ffff04ff0dff8080808080ffff01ff0bffff0101ff058080ff0180ffff02ff81f4ffff04ff02ffff04ffff02ff81f6ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff8080808080808080ffff04ffff02ff81aeffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fff80808080808080ff8080808080ffff02ffff03ff05ffff01ff02ffff03ffff09ff11ff0b80ffff01ff0101ffff01ff02ff81beffff04ff02ffff04ff0dffff04ff0bff808080808080ff0180ff8080ff0180ff02ffff03ffff15ff0bff1780ffff01ff02ffff03ffff02ffff03ffff09ff17ff8080ffff01ff02ff4affff04ff02ffff04ffff10ffff0cff05ff17ffff10ff17ffff01018080ff8080ff80808080ffff01ff21ffff02ff4affff04ff02ffff04ffff10ffff0cff05ff17ffff10ff17ffff01018080ff8080ff80808080ffff02ff81f2ffff04ff02ffff04ffff10ffff0cff05ff17ffff10ff17ffff01018080ff8080ff808080808080ff0180ffff01ff02ff81feffff04ff02ffff04ff05ffff04ff0bffff04ffff10ff17ffff010180ffff04ffff0eff2fffff0cff05ff17ffff10ff17ffff0101808080ff80808080808080ffff01ff088080ff0180ffff01ff02ffff03ffff12ffff02ffff03ffff15ffff0101ff0b80ff80ffff01ff010180ff0180ffff02ffff03ffff15ff0bffff010a80ff80ffff01ff010180ff0180ffff09ff2fff058080ffff01ff0101ffff01ff088080ff018080ff0180ff018080";
const INSC_V5_HEX = "ff02ffff01ff02ffff03ffff09ffff02ff7effff04ff02ffff04ff82017fff80808080ff5f80ffff01ff02ffff03ffff09ff81bfff8080ffff01ff02ff7affff04ff02ffff04ffff02ff36ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ffff02ff82017fff8202ff80ff8080808080808080ff80808080ffff01ff02ffff03ffff09ff81bfffff010180ffff01ff02ff5affff04ff02ffff04ffff02ff22ffff04ff02ffff04ffff02ff82017fff8202ff80ff80808080ff80808080ffff01ff088080ff018080ff0180ffff01ff088080ff0180ffff04ffff01ffffffff4902ff33ff0401ffff0102ffff02ffff03ffff21ffff02ff26ffff04ff02ffff04ff05ff80808080ffff09ff05ffff013c80ffff09ff05ffff013d80ffff09ff05ffff013e80ffff09ff05ffff013f80ffff09ff05ffff014180ffff09ff05ffff014280ffff09ff05ffff01438080ffff01ff0101ffff01ff088080ff0180ffff02ffff03ffff09ff05ffff013d80ffff01ff0101ffff01ff02ffff03ffff09ff05ffff013f80ffff01ff0102ffff01ff02ffff03ffff09ff05ffff014180ffff01ff0104ff8080ff018080ff018080ff0180ff02ffff03ff05ffff01ff02ff7cffff04ff02ffff04ff0dffff04ffff0bff34ffff0bff78ff5880ffff0bff34ffff0bff34ffff0bff78ff2480ff0980ffff0bff34ff0bffff0bff78ff8080808080ff8080808080ffff010b80ff0180ffffffff02ffff03ff05ffff01ff02ff32ffff04ff02ffff04ff09ffff04ffff02ff22ffff04ff02ffff04ff0dff80808080ff8080808080ffff01ff01ffff80808080ff0180ff02ffff03ffff09ff09ff2880ffff01ff0880ffff01ff02ffff03ffff02ff2cffff04ff02ffff04ff09ff80808080ffff01ff04ffff04ffff10ffff02ffff03ffff02ff26ffff04ff02ffff04ff09ff80808080ffff01ff0101ff8080ff0180ff2380ffff19ffff02ff5cffff04ff02ffff04ff09ff80808080ff338080ffff04ff05ff1b8080ffff01ff088080ff018080ff0180ffff02ff5effff04ff02ffff04ff05ffff04ffff02ff7effff04ff02ffff04ff5fff80808080ffff04ffff02ff7effff04ff02ffff04ff2fff80808080ffff04ffff02ff7effff04ff02ffff04ff17ff80808080ffff04ffff02ff7effff04ff02ffff04ff0bff80808080ffff04ffff02ff7effff04ff02ffff04ff05ff80808080ff808080808080808080ffff02ffff03ffff21ff11ffff09ff19ffff01078080ffff01ff04ffff04ff20ffff01ff018080ff0d80ffff01ff088080ff0180ff02ffff03ffff09ff09ffff010180ffff01ff04ffff04ff20ffff01ff018080ff0d80ffff01ff088080ff0180ffffff21ffff09ff05ffff012b80ffff09ff05ffff012c80ffff09ff05ffff012d80ffff09ff05ffff012e80ffff09ff05ffff012f80ffff09ff05ffff013080ffff09ff05ffff013180ffff09ff05ffff01328080ff02ffff03ff5fffff01ff02ff2effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff819fffff04ffff02ff36ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff81dfff8080808080808080ff808080808080808080ffff01ff01ff808080ff0180ffff02ffff03ffff09ff819fff2880ffff01ff02ffff03ffff09ff8202dfffff010180ffff01ff04ffff10ffff0101ff82013f80ffff04ffff04ff28ffff04ffff02ff2affff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff82015fff8080808080808080ffff04ffff0101ffff04ffff04ff82015fff8080ff8080808080ff8201bf8080ffff01ff088080ff0180ffff01ff02ffff03ffff02ff2cffff04ff02ffff04ff819fff80808080ffff01ff04ff82013fffff04ff5fff8201bf8080ffff01ff088080ff018080ff0180ffff0bff34ffff0bff78ff3080ffff0bff34ffff0bff34ffff0bff78ff2480ff0580ffff0bff34ffff02ff7cffff04ff02ffff04ff07ffff04ffff0bff78ff7880ff8080808080ffff0bff78ff8080808080ff02ffff03ffff07ff0580ffff01ff0bffff0102ffff02ff7effff04ff02ffff04ff09ff80808080ffff02ff7effff04ff02ffff04ff0dff8080808080ffff01ff0bffff0101ff058080ff0180ff018080";
const regMod = parseSExp(hexToBytes(REG_V4_HEX));
const inscMod = parseSExp(hexToBytes(INSC_V5_HEX));
if (hx(treeHash(regMod)) !== REG_MOD_HASH)
  throw new Error("registry puzzle hash mismatch");
if (hx(treeHash(inscMod)) !== INSC_MOD_HASH)
  throw new Error("inscription puzzle hash mismatch");

type RegistryRecord = {
  ticker: string;
  tickerId: string;
  lot: string;
  deployId: string;
  remaining: string;
  total: string;
  deployer: string;
  price: string;
  max: string;
  counts: [string, string][];
};
type RegistryProof =
  | { eve: true }
  | { grandparent: string; parentState: RegistryRecord[] };
type RegistryState = {
  launcherId: string;
  coinId: string;
  coin: { parent_coin_info: string; puzzle_hash: string; amount: number };
  state: RegistryRecord[];
  proof: RegistryProof;
};

function stateSExp(state: RegistryRecord[]): SExp {
  return toSExp(
    state.map((r) => [
      hexToBytes(r.tickerId),
      BigInt(r.lot),
      hexToBytes(r.deployId),
      BigInt(r.remaining),
      BigInt(r.total),
      hexToBytes(r.deployer),
      BigInt(r.price),
      BigInt(r.max),
      r.counts.map((c) => [hexToBytes(c[0]), BigInt(c[1])]),
    ]),
  );
}
function registryPuzzleHash(state: RegistryRecord[]): string {
  return hx(
    treeHash(
      curry(regMod, [
        hexToBytes(REG_MOD_HASH),
        hexToBytes(INSC_MOD_HASH),
        hexToBytes(REGISTRY_LAUNCHER_ID),
        stateSExp(state),
      ]),
    ),
  );
}
function inscriptionPuzzleHash(
  tickerId: string,
  lot: string,
  deployId: string,
  ownerPh: string,
): string {
  const lotAtom = sIntAtom(BigInt(lot));
  return hx(
    treeHash(
      curry(inscMod, [
        hexToBytes(INSC_MOD_HASH),
        hexToBytes(tickerId),
        "atom" in lotAtom ? lotAtom.atom : new Uint8Array(0),
        hexToBytes(deployId),
        hexToBytes(ownerPh),
      ]),
    ),
  );
}

type CoinsetCoin = {
  parent_coin_info: string;
  puzzle_hash: string;
  amount: number;
};
type CoinsetRecord = {
  coin: CoinsetCoin;
  confirmed_block_index: number;
  spent: boolean;
  spent_block_index: number;
  timestamp: number;
};
type IndexedCoin = CoinsetRecord & { coinId: string };
type IndexerStatus = {
  ok: boolean;
  peakHeight: number;
  indexedHeight: number;
  syncedAt: string | null;
  remainingLots: number | null;
};

let indexerCache: { at: number; status: IndexerStatus } | null = null;
let indexerInFlight: Promise<IndexerStatus> | null = null;
let registryCache: RegistryState | null = null;

async function coinsetPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${COINSET_API}${path}`, {
    method: "POST",
    headers: coinsetHeaders(),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Coinset ${path} ${res.status}`);
  return (await res.json()) as T;
}
const coinIdOf = (coin: CoinsetCoin): string => {
  const amt = sIntAtom(BigInt(coin.amount));
  const amtBytes = "atom" in amt ? amt.atom : new Uint8Array(0);
  const data = new Uint8Array(64 + amtBytes.length);
  data.set(hexToBytes(coin.parent_coin_info), 0);
  data.set(hexToBytes(coin.puzzle_hash), 32);
  data.set(amtBytes, 64);
  return hx(sha256(data));
};
const withIds = (records: CoinsetRecord[]): IndexedCoin[] =>
  records.map((r) => ({
    ...r,
    coin: {
      parent_coin_info: r.coin.parent_coin_info.toLowerCase(),
      puzzle_hash: r.coin.puzzle_hash.toLowerCase(),
      amount: r.coin.amount,
    },
    coinId: coinIdOf(r.coin),
  }));
async function coinChildren(parentCoinId: string): Promise<IndexedCoin[]> {
  const json = await coinsetPost<{ coin_records?: CoinsetRecord[] }>(
    "/get_coin_records_by_parent_ids",
    { parent_ids: [parentCoinId], include_spent_coins: true },
  );
  return withIds(json.coin_records ?? []);
}
async function blockTimestamp(height: number): Promise<number | undefined> {
  for (let h = height; h > height - 10 && h > 0; h--) {
    try {
      const json = await coinsetPost<{ block_record?: { timestamp?: number | null } }>(
        "/get_block_record_by_height", { height: h });
      const ts = json.block_record?.timestamp;
      if (typeof ts === "number" && ts > 0) return ts;
    } catch { return undefined; }
  }
  return undefined;
}
async function puzzleSolution(
  coinId: string,
  height: number,
): Promise<{ puzzleReveal: string; solution: string }> {
  const json = await coinsetPost<{
    coin_solution?: { puzzle_reveal?: string; solution?: string };
  }>("/get_puzzle_and_solution", { coin_id: coinId, height });
  if (!json.coin_solution?.solution)
    throw new Error(`Spend solution for ${coinId.slice(0, 10)} not found.`);
  return {
    puzzleReveal: json.coin_solution.puzzle_reveal ?? "",
    solution: json.coin_solution.solution,
  };
}

type ChainCoin = {
  record: IndexedCoin;
  ticker: string;
  amount: number;
  ownerPh: string | null;
  depth: number;
};
type ChainEvent = { height: number; kind: string; summary: string; detail: string; timestamp?: number };
type ChainTrade = {
  ticker: string;
  amount: number;
  priceMojos: number;
  sellerPh: string;
  buyerOwnerPh: string;
  makerCoinId: string;
  listedCoinId: string;
  descendantCoinId: string;
  createdHeight: number;
  filledHeight: number;
  timestamp: number;
};

async function syncIndexer(db: Db): Promise<IndexerStatus> {
  if (!REGISTRY_LAUNCHER_ID && indexerCache && Date.now() - indexerCache.at < 15_000)
    return indexerCache.status;
  if (!REGISTRY_LAUNCHER_ID) {
    // No registry configured: display nothing. Clear any rows
    // indexed from a previous registry so old tokens, lots,
    // offers and events never reappear from D1.
    registryCache = null;
    await batchWrite(db, [
      db.delete(schema.bids),
      db.delete(schema.offers),
      db.delete(schema.coins),
      db.delete(schema.tokens),
      db.delete(schema.pricePoints),
      db.delete(schema.events),
    ]);
    let peakHeight = 0;
    try {
      const stateJson = await coinsetPost<{
        blockchain_state?: { peak?: { height?: number } };
      }>("/get_blockchain_state", {});
      peakHeight = stateJson.blockchain_state?.peak?.height ?? 0;
    } catch {}
    const w = await getWallet(db);
    await db
      .update(schema.wallet)
      .set({ address: "", xchMojos: 0, height: peakHeight || w.height })
      .where(eq(schema.wallet.id, w.id));
    const status: IndexerStatus = {
      ok: true,
      peakHeight,
      indexedHeight: peakHeight,
      syncedAt: new Date().toISOString(),
      remainingLots: 0,
    };
    indexerCache = { at: Date.now(), status };
    return status;
  }
  if (indexerCache && Date.now() - indexerCache.at < 15_000)
    return indexerCache.status;
  if (indexerInFlight) return indexerInFlight;
  indexerInFlight = (async (): Promise<IndexerStatus> => {
    try {
      const stateJson = await coinsetPost<{
        blockchain_state?: { peak?: { height?: number } };
      }>("/get_blockchain_state", {});
      const peakHeight = stateJson.blockchain_state?.peak?.height;
      if (!peakHeight) throw new Error("Coinset peak height missing.");

      // Registry lineage walk from the launcher coin.
      const launcherChildren = await coinChildren(REGISTRY_LAUNCHER_ID);
      const genesis = launcherChildren.find((c) => c.coin.amount === 1);
      if (!genesis) throw new Error("Registry genesis coin not found.");
      let state: RegistryRecord[] = [];
      let current: IndexedCoin = genesis;
      let proof: RegistryProof = { eve: true };
      const deployHeights = new Map<string, number>();
      const events: ChainEvent[] = [];
      type Root = {
        record: IndexedCoin;
        ticker: string;
        ownerPh: string;
        deployId: string;
        lot: string;
        tickerId: string;
      };
      const roots: Root[] = [];
      for (let step = 0; step < 10000; step++) {
        if (current.coin.puzzle_hash !== registryPuzzleHash(state))
          throw new Error("Registry coin puzzle hash does not match state.");
        if (!current.spent) break;
        const height = current.spent_block_index;
        const { solution } = await puzzleSolution(current.coinId, height);
        const sol = sexpList(parseSExp(hexToBytes(solution)));
        const mode = sexpInt(sol[0]);
        const opArgs = sol[2] ? sexpList(sol[2]) : [];
        const children = await coinChildren(current.coinId);
        let newState: RegistryRecord[];
        if (mode === 0n) {
          const tickerBytes =
            opArgs[0] && "atom" in opArgs[0] ? opArgs[0].atom : new Uint8Array(0);
          const ticker = new TextDecoder().decode(tickerBytes);
          const lot = sexpInt(opArgs[2]);
          const supply = sexpInt(opArgs[3]);
          const deployer = sexpAtomHex(opArgs[4]);
          const price = sexpInt(opArgs[5]) ?? 0n;
          const max = sexpInt(opArgs[6]) ?? 0n;
          if (!ticker || lot === null || supply === null || !deployer)
            throw new Error("Deploy parameters not decoded.");
          const tickerId = hx(sha256(tickerBytes));
          const deployData = new Uint8Array(96);
          deployData.set(hexToBytes(tickerId), 0);
          deployData.set(hexToBytes(deployer), 32);
          deployData.set(hexToBytes(current.coinId), 64);
          const deployId = hx(sha256(deployData));
          const total = supply / lot;
          const record: RegistryRecord = {
            ticker,
            tickerId,
            lot: lot.toString(),
            deployId,
            remaining: total.toString(),
            total: total.toString(),
            deployer,
            price: price.toString(),
            max: max.toString(),
            counts: [],
          };
          newState = [...state, record];
          deployHeights.set(ticker, height);
          events.push({
            height,
            timestamp: children[0]?.timestamp,
            kind: "DEPLOY",
            summary: `${ticker} deployed by ${labelOfPh(deployer)}`,
            detail: `max supply ${Number(supply).toLocaleString("en-US")} · mint lot ${Number(lot).toLocaleString("en-US")} · ${Number(total).toLocaleString("en-US")} lots possible · mint price ${price === 0n ? "free" : `${xchMsg(Number(price) / MOJOS_PER_XCH)} XCH`} · max per wallet ${max === 0n ? "unlimited" : Number(max).toLocaleString("en-US")} · launcher ${REGISTRY_LAUNCHER_ID.slice(0, 10)}…`,
          });
        } else if (mode === 1n) {
          const tickerId = sexpAtomHex(opArgs[0]);
          const ownerPh = sexpAtomHex(opArgs[1]);
          const record = state.find((r) => r.tickerId === tickerId);
          if (!record || !ownerPh) throw new Error("Mint parameters not decoded.");
          const counts = record.counts.map(
            (c) => [c[0], c[1]] as [string, string],
          );
          if (BigInt(record.max) > 0n) {
            const mine = counts.find((c) => c[0] === ownerPh);
            if (mine) mine[1] = (BigInt(mine[1]) + 1n).toString();
            else counts.push([ownerPh, "1"]);
          }
          const updated: RegistryRecord = {
            ...record,
            remaining: (BigInt(record.remaining) - 1n).toString(),
            counts,
          };
          newState = state.map((r) =>
            r.tickerId === record.tickerId ? updated : r,
          );
          const inscPh = inscriptionPuzzleHash(
            record.tickerId,
            record.lot,
            record.deployId,
            ownerPh,
          );
          const root = children.find(
            (c) => c.coin.amount === 1 && c.coin.puzzle_hash === inscPh,
          );
          if (!root) throw new Error("Mint inscription coin not found.");
          roots.push({
            record: root,
            ticker: record.ticker,
            ownerPh,
            deployId: record.deployId,
            lot: record.lot,
            tickerId: record.tickerId,
          });
          events.push({
            height,
            timestamp: root.timestamp,
            kind: "MINT",
            summary: `${Number(record.lot).toLocaleString("en-US")} ${record.ticker} minted to ${labelOfPh(ownerPh)}`,
            detail: `coin ${root.coinId.slice(0, 18)}… · 1 mojo locked · spent_height ${root.spent ? root.spent_block_index.toLocaleString("en-US") : "null"}`,
          });
        } else {
          throw new Error(`Unknown registry mode ${String(mode)}.`);
        }
        const childPh = registryPuzzleHash(newState);
        const child = children.find(
          (c) => c.coin.amount === 1 && c.coin.puzzle_hash === childPh,
        );
        if (!child) throw new Error("Registry descendant coin not found.");
        proof = {
          grandparent: current.coin.parent_coin_info,
          parentState: state,
        };
        state = newState;
        current = child;
      }
      registryCache = {
        launcherId: REGISTRY_LAUNCHER_ID,
        coinId: current.coinId,
        coin: current.coin,
        state,
        proof,
      };

      // Inscription lineages: follow each minted lot, decoding the
      // descendant owner from the spend solution and verifying the
      // descendant puzzle hash before trusting it.
      const chainCoins: ChainCoin[] = [];
      const trades: ChainTrade[] = [];
      for (const root of roots) {
        let coin: IndexedCoin = root.record;
        let ownerPh: string | null = root.ownerPh;
        let depth = 0;
        let sellInfo: {
          priceMojos: number;
          sellerPh: string;
          makerCoinId: string;
          createdHeight: number;
        } | null = null;
        for (let step = 0; step < 1000; step++) {
          chainCoins.push({
            record: coin,
            ticker: root.ticker,
            amount: Number(root.lot),
            ownerPh,
            depth,
          });
          if (!coin.spent) break;
          const height = coin.spent_block_index;
          const children = (await coinChildren(coin.coinId)).filter(
            (c) => c.coin.amount === 1,
          );
          const { solution } = await puzzleSolution(coin.coinId, height);
          const sol = sexpList(parseSExp(hexToBytes(solution)));
          const mode = sexpInt(sol[0]);
          const ownerPuzzle = sol[1];
          const ownerSolution = sol[2];
          if (mode === 1n || children.length === 0) {
            events.push({
              height,
              timestamp: await blockTimestamp(height),
              kind: "BURN",
              summary: `${Number(root.lot).toLocaleString("en-US")} ${root.ticker} burned by ${labelOfPh(ownerPh)}`,
              detail: `coin ${coin.coinId.slice(0, 18)}… spent at ${height.toLocaleString("en-US")} · no descendant · lot destroyed, supply decreases`,
            });
            break;
          }
          const descendant = children[0]!;
          let nextOwner: string | null = null;
          let event: ChainEvent | null = null;
          const parts = ownerPuzzle ? curryParts(ownerPuzzle) : null;
          if (parts && parts.modHash === DELEGATE_MOD_HASH && ownerSolution) {
            const os = sexpList(ownerSolution);
            const action = sexpInt(os[0]);
            const recipient = sexpAtomHex(os[6]);
            const price = sexpInt(os[7]) ?? 0n;
            const sellerPh = sexpAtomHex(os[8]);
            nextOwner = recipient;
            if (action === 2n && sellerPh) {
              sellInfo = {
                priceMojos: Number(price),
                sellerPh,
                makerCoinId: coin.coinId,
                createdHeight: height,
              };
            } else if (action === 0n && recipient) {
              event = {
                height,
                timestamp: descendant.timestamp,
                kind: "TRANSFER",
                summary: `${Number(root.lot).toLocaleString("en-US")} ${root.ticker} → ${labelOfPh(recipient)}`,
                detail: `${labelOfPh(ownerPh)} sent · old coin spent at ${height.toLocaleString("en-US")} · descendant ${descendant.coinId.slice(0, 18)}… created unspent · same ticker, same amount`,
              };
            }
          } else if (
            ownerPuzzle &&
            hx(treeHash(ownerPuzzle)) === SETTLEMENT_PH &&
            ownerSolution
          ) {
            // Settlement owner: solution is [notarized payment],
            // payment = (nonce (ph amount memos) …).
            const payments = sexpList(ownerSolution);
            const firstPayment = payments[0] ? sexpList(payments[0]) : [];
            const payList = firstPayment.slice(1);
            const first = payList[0] ? sexpList(payList[0]) : [];
            nextOwner = sexpAtomHex(first[0]);
            if (sellInfo && nextOwner) {
              trades.push({
                ticker: root.ticker,
                amount: Number(root.lot),
                priceMojos: sellInfo.priceMojos,
                sellerPh: sellInfo.sellerPh,
                buyerOwnerPh: nextOwner,
                makerCoinId: sellInfo.makerCoinId,
                listedCoinId: coin.coinId,
                descendantCoinId: descendant.coinId,
                createdHeight: sellInfo.createdHeight,
                filledHeight: height,
                timestamp: descendant.timestamp,
              });
              event = {
                height,
                timestamp: descendant.timestamp,
                kind: "TRADE",
                summary: `${Number(root.lot).toLocaleString("en-US")} ${root.ticker} sold for ${xchMsg(sellInfo.priceMojos / MOJOS_PER_XCH)} XCH`,
                detail: `atomic settlement · seller ${labelOfPh(sellInfo.sellerPh)} → buyer ${labelOfPh(nextOwner)} · descendant coin ${descendant.coinId.slice(0, 18)}… unspent · XCH and inscription moved in one bundle`,
              };
              sellInfo = null;
            }
          } else if (ownerSolution) {
            // Standard owner puzzle: find CREATE_COIN amount 1 in
            // the solution condition lists.
            const findCreate = (sexp: SExp): string | null => {
              const items = sexpList(sexp);
              if (
                items.length >= 3 &&
                sexpInt(items[0]) === 51n &&
                sexpInt(items[2]) === 1n
              ) {
                const ph = sexpAtomHex(items[1]);
                if (ph) return ph;
              }
              for (const item of items) {
                if ("pair" in item) {
                  const found = findCreate(item);
                  if (found) return found;
                }
              }
              return null;
            };
            nextOwner = findCreate(ownerSolution);
            if (nextOwner) {
              event = {
                height,
                timestamp: descendant.timestamp,
                kind: "TRANSFER",
                summary: `${Number(root.lot).toLocaleString("en-US")} ${root.ticker} → ${labelOfPh(nextOwner)}`,
                detail: `${labelOfPh(ownerPh)} sent · old coin spent at ${height.toLocaleString("en-US")} · descendant ${descendant.coinId.slice(0, 18)}… created unspent · same ticker, same amount`,
              };
            }
          }
          if (
            nextOwner &&
            descendant.coin.puzzle_hash !==
              inscriptionPuzzleHash(root.tickerId, root.lot, root.deployId, nextOwner)
          ) {
            nextOwner = null;
            event = null;
          }
          if (event) events.push(event);
          coin = descendant;
          ownerPh = nextOwner;
          depth += 1;
        }
      }

      // Persist chain truth. Token names and stored sell offers are
      // user data and survive syncs; indexed rows are replaced.
      const w = await getWallet(db);
      if (w.height !== peakHeight)
        await db
          .update(schema.wallet)
          .set({ height: peakHeight })
          .where(eq(schema.wallet.id, w.id));

      const existingTokens = await db.select().from(schema.tokens);
      const nameByTicker = new Map(existingTokens.map((t) => [t.ticker, t.name]));
      const volumeByTicker = new Map<string, number>();
      for (const t of trades)
        volumeByTicker.set(
          t.ticker,
          (volumeByTicker.get(t.ticker) ?? 0) + t.priceMojos / MOJOS_PER_XCH,
        );
      const tokenWrites: any[] = [];
      for (const record of state) {
        const values = {
          ticker: record.ticker,
          name: nameByTicker.get(record.ticker) ?? record.ticker,
          maxSupply: Number(BigInt(record.total) * BigInt(record.lot)),
          mintLot: Number(record.lot),
          mintPriceMojos: Number(record.price),
          maxPerWallet: Number(record.max),
          mintedLots: Number(BigInt(record.total) - BigInt(record.remaining)),
          volumeXch: volumeByTicker.get(record.ticker) ?? 0,
          deployerAddress: addressOfPh(record.deployer),
          deployId: record.deployId,
          createdHeight: deployHeights.get(record.ticker) ?? peakHeight,
        };
        const existing = existingTokens.find((t) => t.ticker === record.ticker);
        if (existing) {
          if (rowChanged(existing, values))
            tokenWrites.push(
              db.update(schema.tokens).set(values).where(eq(schema.tokens.id, existing.id)),
            );
        } else tokenWrites.push(db.insert(schema.tokens).values(values));
      }
      const liveTickers = state.map((r) => r.ticker);
      if (liveTickers.length && existingTokens.some((t) => !liveTickers.includes(t.ticker)))
        tokenWrites.push(
          db.delete(schema.tokens).where(notInArray(schema.tokens.ticker, liveTickers)),
        );
      await batchWrite(db, tokenWrites);

      const coinWrites: any[] = [];
      const coinDbIdByCoinId = new Map<string, number>();
      const existingCoins = await db.select().from(schema.coins);
      const existingByCoinId = new Map(existingCoins.map((c) => [c.coinId, c]));
      for (const cc of chainCoins) {
        const values = {
          coinId: cc.record.coinId,
          ticker: cc.ticker,
          amount: cc.amount,
          ownerAddress: addressOfPh(cc.ownerPh),
          ownerLabel: labelOfPh(cc.ownerPh),
          ownerPh: cc.ownerPh,
          puzzleHash: cc.record.coin.puzzle_hash,
          parentCoinId: cc.record.coin.parent_coin_info,
          createdHeight: cc.record.confirmed_block_index,
          spentHeight: cc.record.spent ? cc.record.spent_block_index : null,
          lineageDepth: cc.depth,
        };
        const existing = existingByCoinId.get(values.coinId);
        if (existing) {
          if (rowChanged(existing, values))
            coinWrites.push(
              db.update(schema.coins).set(values).where(eq(schema.coins.id, existing.id)),
            );
          coinDbIdByCoinId.set(values.coinId, existing.id);
        } else {
          const [created] = await db
            .insert(schema.coins)
            .values(values)
            .returning();
          if (created) coinDbIdByCoinId.set(values.coinId, created.id);
        }
      }

      await batchWrite(db, coinWrites);

      // Offers: reconcile stored listings with chain, and record
      // chain-filled trades that have no stored listing.
      const offerRows = await db.select().from(schema.offers);
      const chainByCoinId = new Map(chainCoins.map((c) => [c.record.coinId, c]));
      const coinIdByDbId = new Map(
        [...coinDbIdByCoinId.entries()].map(([coinId, id]) => [id, coinId]),
      );
      const offerWrites: any[] = [];
      for (const offer of offerRows) {
        if (offer.status !== "open") continue;
        const makerCoinId = coinIdByDbId.get(offer.coinDbId);
        const maker = makerCoinId ? chainByCoinId.get(makerCoinId) : undefined;
        if (!maker || !maker.record.spent) continue;
        const trade = trades.find((t) => t.makerCoinId === makerCoinId);
        if (trade) {
          offerWrites.push(
            db.update(schema.offers).set({
              status: "filled",
              buyerAddress: addressOfPh(trade.buyerOwnerPh),
              buyerLabel: labelOfPh(trade.buyerOwnerPh),
              filledHeight: trade.filledHeight,
              statusAt: new Date(trade.timestamp * 1000),
            }).where(eq(schema.offers.id, offer.id)),
          );
        } else {
          offerWrites.push(
            db.update(schema.offers).set({
              status: "cancelled",
              cancelledHeight: maker.record.spent_block_index,
              statusAt: new Date(),
            }).where(eq(schema.offers.id, offer.id)),
          );
        }
      }
      for (const trade of trades) {
        const makerDbId = coinDbIdByCoinId.get(trade.makerCoinId);
        if (!makerDbId) continue;
        const hasRow = offerRows.some(
          (o) => o.coinDbId === makerDbId && o.status !== "cancelled",
        );
        if (hasRow) continue;
        offerWrites.push(db.insert(schema.offers).values({
          coinDbId: makerDbId,
          ticker: trade.ticker,
          amount: trade.amount,
          priceMojos: trade.priceMojos,
          sellerAddress: addressOfPh(trade.sellerPh),
          sellerLabel: labelOfPh(trade.sellerPh),
          status: "filled",
          buyerAddress: addressOfPh(trade.buyerOwnerPh),
          buyerLabel: labelOfPh(trade.buyerOwnerPh),
          createdHeight: trade.createdHeight,
          filledHeight: trade.filledHeight,
          statusAt: new Date(trade.timestamp * 1000),
        }));
      }
      await batchWrite(db, offerWrites);
      const liveCoinIds = chainCoins.map((c) => c.record.coinId);
      if (liveCoinIds.length) {
        const referenced = new Set(offerRows.map((o) => o.coinDbId));
        const staleIds = existingCoins
          .filter((c) => !liveCoinIds.includes(c.coinId) && !referenced.has(c.id))
          .map((c) => c.id);
        if (staleIds.length)
          await batchWrite(db, staleIds.map((id) =>
            db.delete(schema.coins).where(eq(schema.coins.id, id))));
      }

      // Price points from real trades only.
      const pointRows = await db.select().from(schema.pricePoints);
      const pointWrites: any[] = [];
      for (const trade of trades) {
        const priceXch = trade.priceMojos / MOJOS_PER_XCH;
        const existing = pointRows.find(
          (p) => p.ticker === trade.ticker && p.height === trade.filledHeight,
        );
        if (existing) {
          if (existing.priceXch !== priceXch)
            pointWrites.push(db.update(schema.pricePoints).set({ priceXch })
              .where(eq(schema.pricePoints.id, existing.id)));
        } else
          pointWrites.push(db.insert(schema.pricePoints).values({
            ticker: trade.ticker,
            priceXch,
            height: trade.filledHeight,
          }));
      }
      await batchWrite(db, pointWrites);

      // Indexed events replace prior indexed events; user-recorded
      // OFFER / XCH SEND rows stay.
      const indexedKinds = ["DEPLOY", "MINT", "TRANSFER", "BURN", "TRADE"];
      const existingEvents = await db.select().from(schema.events);
      const liveKeys = new Set(
        events.map((e) => `${e.kind}|${e.height}|${e.summary}`),
      );
      const eventWrites: any[] = [];
      for (const e of events) {
        const existing = existingEvents.find(
          (row) =>
            row.kind === e.kind &&
            row.height === e.height &&
            row.summary === e.summary,
        );
        if (existing) {
          const values = { detail: e.detail, createdAt: e.timestamp ? new Date(e.timestamp*1000) : undefined };
          if (rowChanged(existing, values))
            eventWrites.push(db.update(schema.events).set(values)
              .where(eq(schema.events.id, existing.id)));
        } else
          eventWrites.push(db.insert(schema.events).values({
            height: e.height, kind: e.kind, summary: e.summary, detail: e.detail,
            ...(e.timestamp ? { createdAt: new Date(e.timestamp*1000) } : {}),
          }));
      }
      for (const row of existingEvents) {
        if (
          indexedKinds.includes(row.kind) &&
          !liveKeys.has(`${row.kind}|${row.height}|${row.summary}`)
        )
          eventWrites.push(db.delete(schema.events).where(eq(schema.events.id, row.id)));
      }
      await batchWrite(db, eventWrites);

      const status: IndexerStatus = {
        ok: true,
        peakHeight,
        indexedHeight: peakHeight,
        syncedAt: new Date().toISOString(),
        remainingLots: state.reduce(
          (sum, r) => sum + Number(r.remaining),
          0,
        ),
      };
      indexerCache = { at: Date.now(), status };
      return status;
    } catch {
      const status: IndexerStatus = indexerCache
        ? { ...indexerCache.status, ok: false }
        : {
            ok: false,
            peakHeight: 0,
            indexedHeight: 0,
            syncedAt: null,
            remainingLots: null,
          };
      indexerCache = { at: Date.now(), status };
      return status;
    } finally {
      indexerInFlight = null;
    }
  })();
  return indexerInFlight;
}

export const Actions = {
  getBlockRecords: defineAction({
    description:
      "Returns real Chia block header hashes and timestamps for the given heights from Coinset, with nulls where a lookup fails.",
    request: z.object({
      heights: z.array(z.number().int().min(1)).max(100),
    }),
    response: z.object({
      records: z.array(
        z.object({
          height: z.number(),
          headerHash: z.string().nullable(),
          timestamp: z.number().nullable(),
        }),
      ),
    }),
    async handler(_ctx, args) {
      const records = await Promise.all(
        args.heights.map(async (height) => {
          const cached = blockRecordCache.get(height);
          if (cached) return { height, ...cached };
          let record: { headerHash: string | null; timestamp: number | null } = {
            headerHash: null,
            timestamp: null,
          };
          try {
            const res = await fetch(
              `${COINSET_API}/get_block_record_by_height`,
              {
                method: "POST",
                headers: coinsetHeaders(),
                body: JSON.stringify({ height }),
                signal: AbortSignal.timeout(10_000),
              },
            );
            if (res.ok) {
              const json = (await res.json()) as {
                block_record?: {
                  header_hash?: string;
                  timestamp?: number | null;
                  prev_transaction_block_height?: number;
                };
              };
              record = {
                headerHash:
                  typeof json.block_record?.header_hash === "string"
                    ? json.block_record.header_hash
                    : null,
                timestamp:
                  typeof json.block_record?.timestamp === "number"
                    ? json.block_record.timestamp
                    : null,
              };
              // Only transaction blocks carry a timestamp; for
              // the rest, explorers show the previous transaction
              // block's time, so fetch that one record too.
              const prevHeight =
                json.block_record?.prev_transaction_block_height;
              if (
                record.timestamp === null &&
                typeof prevHeight === "number" &&
                prevHeight > 0 &&
                prevHeight !== height
              ) {
                const prevCached = blockRecordCache.get(prevHeight);
                if (prevCached?.timestamp != null) {
                  record = { ...record, timestamp: prevCached.timestamp };
                } else {
                  const prevRes = await fetch(
                    `${COINSET_API}/get_block_record_by_height`,
                    {
                      method: "POST",
                      headers: coinsetHeaders(),
                      body: JSON.stringify({ height: prevHeight }),
                      signal: AbortSignal.timeout(10_000),
                    },
                  );
                  if (prevRes.ok) {
                    const prevJson = (await prevRes.json()) as {
                      block_record?: {
                        header_hash?: string;
                        timestamp?: number | null;
                      };
                    };
                    if (typeof prevJson.block_record?.timestamp === "number") {
                      record = {
                        ...record,
                        timestamp: prevJson.block_record.timestamp,
                      };
                      if (
                        typeof prevJson.block_record.header_hash === "string"
                      ) {
                        blockRecordCache.set(prevHeight, {
                          headerHash: prevJson.block_record.header_hash,
                          timestamp: prevJson.block_record.timestamp,
                        });
                      }
                    }
                  }
                }
              }
              if (record.headerHash && record.timestamp !== null) blockRecordCache.set(height, record);
            }
          } catch {
            // Keep nulls; the Explorer shows a dash for this block.
          }
          return { height, ...record };
        }),
      );
      return { records };
    },
  }),

  getChiaPrice: defineAction({
    description:
      "Returns the live Chia (XCH) price in USD with its 24h change, or nulls when the price source is unreachable.",
    request: z.object({}),
    response: z.object({
      usd: z.number().nullable(),
      change24h: z.number().nullable(),
      updatedAt: z.string().nullable(),
    }),
    async handler() {
      if (chiaPriceCache?.usd !== null && chiaPriceCache && Date.now() - chiaPriceCache.fetchedAt < 60_000) {
        const { usd, change24h, updatedAt } = chiaPriceCache;
        return { usd, change24h, updatedAt };
      }
      const parsePrice = (json: any) => {
        // CoinGecko shape.
        if (typeof json?.chia?.usd === "number") {
          return {
            usd: json.chia.usd,
            change24h: typeof json.chia.usd_24h_change === "number" ? json.chia.usd_24h_change : null,
            updatedAt: typeof json.chia.last_updated_at === "number" ? new Date(json.chia.last_updated_at * 1000).toISOString() : new Date().toISOString(),
          };
        }
        // Gate.io ticker shape (array, USDT pair).
        const row = Array.isArray(json) ? json[0] : null;
        const last = Number(row?.last);
        if (Number.isFinite(last) && last > 0) {
          const change = Number(row?.change_percentage);
          return {
            usd: last,
            change24h: Number.isFinite(change) ? change : null,
            updatedAt: new Date().toISOString(),
          };
        }
        // OKX ticker shape.
        const okx = json?.data?.[0];
        const okxLast = Number(okx?.last);
        if (Number.isFinite(okxLast) && okxLast > 0) {
          const open = Number(okx?.open24h);
          return {
            usd: okxLast,
            change24h: Number.isFinite(open) && open > 0 ? ((okxLast - open) / open) * 100 : null,
            updatedAt: new Date().toISOString(),
          };
        }
        return null;
      };
      for (const url of [CHIA_PRICE_API_URL, CHIA_PRICE_FALLBACK_API_URL]) {
        if (!url) continue;
        try {
          const res = await fetch(url, {
            signal: AbortSignal.timeout(10_000),
            headers: { accept: "application/json" },
          });
          if (!res.ok) continue;
          const parsed = parsePrice(await res.json().catch(() => null));
          if (!parsed) continue;
          chiaPriceCache = { ...parsed, fetchedAt: Date.now() };
          return parsed;
        } catch {
          // Try the fallback price source.
        }
      }
      if (chiaPriceCache?.usd !== null && chiaPriceCache) {
        const { usd, change24h, updatedAt } = chiaPriceCache;
        return { usd, change24h, updatedAt };
      }
      return { usd: null, change24h: null, updatedAt: null };
    },
  }),

  getFeeEstimate: defineAction({
    description:
      "Returns the live Chia fee estimate in mojos for a typical inscription bundle from Coinset, falling back to the last exact result or 0.00001 XCH when Coinset times out.",
    request: z.object({}),
    response: z.object({
      feeMojos: z.number(),
    }),
    async handler() {
      try {
        const res = await fetch(`${COINSET_API}/get_fee_estimate`, {
          method: "POST",
          headers: coinsetHeaders(),
          body: JSON.stringify({ cost: 20_000_000, target_times: [60] }),
          signal: AbortSignal.timeout(4_000),
        });
        if (!res.ok) throw new Error(`Coinset ${res.status}`);
        const json = (await res.json()) as { estimates?: unknown };
        const first = Array.isArray(json.estimates) ? json.estimates[0] : null;
        const raw = typeof first === "number" ? first : typeof first === "string" ? Number(first) : NaN;
        if (!Number.isFinite(raw) || raw < 0) throw new Error("Coinset fee estimate missing");
        // Exact Coinset result, no floor. Coinset returns integer
        // mojos; ceil only guards a fractional response.
        const feeMojos = Math.ceil(raw);
        feeEstimateCache = { feeMojos, fetchedAt: Date.now() };
        return { feeMojos };
      } catch {
        // Previous exact Coinset result first; with none yet, the
        // 0.00001 XCH fallback so Gas never shows "-" and actions
        // never stop waiting on a fee estimate.
        if (feeEstimateCache?.feeMojos != null)
          return { feeMojos: feeEstimateCache.feeMojos };
        return { feeMojos: FEE_FALLBACK_MOJOS };
      }
    },
  }),

  getState: defineAction({
    description:
      "Returns the XIA state: registry lineage state for building spends, tokens with market stats, inscription coins, offers, and recent explorer events.",
    request: z.object({}),
    response: z.object({
      height: z.number(),
      indexer: z.object({
        ok: z.boolean(),
        peakHeight: z.number(),
        indexedHeight: z.number(),
        syncedAt: z.string().nullable(),
        remainingLots: z.number().nullable(),
      }),
      wallet: z.object({
        address: z.string(),
        xchMojos: z.number(),
      }),
      registry: z
        .object({
          launcherId: z.string(),
          coinId: z.string(),
          coin: z.object({
            parent_coin_info: z.string(),
            puzzle_hash: z.string(),
            amount: z.number(),
          }),
          state: z.array(
            z.object({
              ticker: z.string(),
              tickerId: z.string(),
              lot: z.string(),
              deployId: z.string(),
              remaining: z.string(),
              total: z.string(),
              deployer: z.string(),
              price: z.string(),
              max: z.string(),
              counts: z.array(z.tuple([z.string(), z.string()])),
            }),
          ),
          proof: z.union([
            z.object({ eve: z.literal(true) }),
            z.object({
              grandparent: z.string(),
              parentState: z.array(
                z.object({
                  ticker: z.string(),
                  tickerId: z.string(),
                  lot: z.string(),
                  deployId: z.string(),
                  remaining: z.string(),
                  total: z.string(),
                  deployer: z.string(),
                  price: z.string(),
                  max: z.string(),
                  counts: z.array(z.tuple([z.string(), z.string()])),
                }),
              ),
            }),
          ]),
        })
        .nullable(),
      tokens: z.array(
        z.object({
          id: z.number(),
          ticker: z.string(),
          name: z.string(),
          maxSupply: z.number(),
          mintLot: z.number(),
          mintPriceMojos: z.number(),
          maxPerWallet: z.number(),
          mintedLots: z.number(),
          maxLots: z.number(),
          mintedUnits: z.number(),
          holders: z.number(),
          volumeXch: z.number(),
          lastPriceXch: z.number(),
          floorXch: z.number().nullable(),
          changePct: z.number(),
          deployerAddress: z.string(),
          deployId: z.string().nullable(),
          createdHeight: z.number(),
          priceHistory: z.array(z.number()),
        }),
      ),
      coins: z.array(
        z.object({
          id: z.number(),
          coinId: z.string(),
          ticker: z.string(),
          amount: z.number(),
          ownerAddress: z.string(),
          ownerLabel: z.string(),
          ownerPh: z.string().nullable(),
          isMine: z.boolean(),
          puzzleHash: z.string(),
          parentCoinId: z.string().nullable(),
          createdHeight: z.number(),
          spentHeight: z.number().nullable(),
          lineageDepth: z.number(),
        }),
      ),
      offers: z.array(
        z.object({
          id: z.number(),
          coinDbId: z.number(),
          coinId: z.string(),
          descendantCoinId: z.string().nullable(),
          offerString: z.string(),
          ticker: z.string(),
          amount: z.number(),
          priceXch: z.number(),
          priceMojos: z.number(),
          sellerAddress: z.string(),
          sellerLabel: z.string(),
          isMine: z.boolean(),
          buyerIsMine: z.boolean(),
          status: z.enum(["open", "filled", "cancelled"]),
          buyerLabel: z.string().nullable(),
          buyerAddress: z.string().nullable(),
          createdHeight: z.number(),
          filledHeight: z.number().nullable(),
          cancelledHeight: z.number().nullable(),
          historyAt: z.string(),
        }),
      ),
      bids: z.array(
        z.object({
          id: z.number(),
          ticker: z.string(),
          amount: z.number(),
          priceXch: z.number(),
          priceMojos: z.number(),
          buyerAddress: z.string(),
          buyerLabel: z.string(),
          status: z.enum(["open", "filled", "cancelled"]),
          sellerAddress: z.string().nullable(),
          sellerLabel: z.string().nullable(),
          coinDbId: z.number().nullable(),
          createdHeight: z.number(),
          filledHeight: z.number().nullable(),
          cancelledHeight: z.number().nullable(),
          historyAt: z.string(),
        }),
      ),
      events: z.array(
        z.object({
          id: z.number(),
          height: z.number(),
          kind: z.string(),
          summary: z.string(),
          detail: z.string(),
          date: z.string(),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const indexer = await syncIndexer(db);
      const w = await getWallet(db);
      // One db.batch round trip for all six reads.
      const [tokenRows, coinRows, offerRows, bidRows, pointRows, eventRows] =
        await db.batch([
          db.select().from(schema.tokens).orderBy(asc(schema.tokens.id)),
          db.select().from(schema.coins).orderBy(desc(schema.coins.id)),
          db.select().from(schema.offers).orderBy(desc(schema.offers.id)),
          db.select().from(schema.bids).orderBy(desc(schema.bids.id)),
          db.select().from(schema.pricePoints).orderBy(asc(schema.pricePoints.id)),
          db.select().from(schema.events).orderBy(desc(schema.events.id)).limit(500),
        ] as any);
      const coinIdByDbId = new Map(coinRows.map((c) => [c.id, c.coinId]));
      return {
        height: w.height,
        indexer: {
          ...indexer,
          indexedHeight: indexer.indexedHeight || w.height,
          peakHeight: indexer.peakHeight || w.height,
        },
        wallet: { address: w.address, xchMojos: w.xchMojos },
        registry: registryCache,
        tokens: tokenRows.map((t) => {
          const history = pointRows
            .filter((p) => p.ticker === t.ticker)
            .map((p) => p.priceXch);
          const last = history[history.length - 1] ?? 0;
          const ago = history[Math.max(0, history.length - 25)] ?? last;
          const openPrices = offerRows
            .filter((o) => o.ticker === t.ticker && o.status === "open")
            .map((o) => o.priceMojos / MOJOS_PER_XCH);
          const holders = new Set(
            coinRows
              .filter(
                (c) =>
                  c.ticker === t.ticker &&
                  c.spentHeight === null &&
                  c.ownerAddress !== "",
              )
              .map((c) => c.ownerAddress),
          ).size;
          return {
            id: t.id,
            ticker: t.ticker,
            name: t.name,
            maxSupply: t.maxSupply,
            mintLot: t.mintLot,
            mintPriceMojos: t.mintPriceMojos,
            maxPerWallet: t.maxPerWallet,
            mintedLots: t.mintedLots,
            maxLots: Math.floor(t.maxSupply / t.mintLot),
            mintedUnits: t.mintedLots * t.mintLot,
            holders,
            volumeXch: t.volumeXch,
            lastPriceXch: last,
            floorXch: openPrices.length ? Math.min(...openPrices) : null,
            changePct: ago > 0 ? ((last - ago) / ago) * 100 : 0,
            deployerAddress: t.deployerAddress ?? "",
            deployId: t.deployId,
            createdHeight: t.createdHeight,
            priceHistory: history,
          };
        }),
        coins: coinRows.map((c) => ({
          id: c.id,
          coinId: c.coinId,
          ticker: c.ticker,
          amount: c.amount,
          ownerAddress: c.ownerAddress,
          ownerLabel: c.ownerLabel,
          ownerPh: c.ownerPh,
          isMine: false,
          puzzleHash: c.puzzleHash,
          parentCoinId: c.parentCoinId,
          createdHeight: c.createdHeight,
          spentHeight: c.spentHeight,
          lineageDepth: c.lineageDepth,
        })),
        offers: offerRows.map((o) => {
          const listedCoinId = coinIdByDbId.get(o.coinDbId);
          const childCoin = listedCoinId
            ? coinRows.find((c) => c.parentCoinId === listedCoinId)
            : undefined;
          const descendantCoin = childCoin
            ? coinRows.find((c) => c.parentCoinId === childCoin.coinId)
            : undefined;
          return {
            id: o.id,
            coinDbId: o.coinDbId,
            coinId: listedCoinId ?? "0x…",
            descendantCoinId: descendantCoin?.coinId ?? childCoin?.coinId ?? null,
            offerString: o.status === "open" ? (o.offerString ?? "") : "",
            ticker: o.ticker,
            amount: o.amount,
            priceXch: o.priceMojos / MOJOS_PER_XCH,
            priceMojos: o.priceMojos,
            sellerAddress: o.sellerAddress,
            sellerLabel: o.sellerLabel,
            isMine: false,
            buyerIsMine: false,
            status: o.status,
            buyerLabel: o.buyerLabel,
            buyerAddress: o.buyerAddress,
            createdHeight: o.createdHeight,
            filledHeight: o.filledHeight,
            cancelledHeight: o.cancelledHeight,
            historyAt: (o.statusAt ?? o.createdAt).toISOString(),
          };
        }),
        // Bid offer strings and Cloud offer ids stay in D1 only;
        // the accept flow fetches one bid through its own action.
        bids: bidRows.map((b) => ({
          id: b.id,
          ticker: b.ticker,
          amount: b.amount,
          priceXch: b.priceMojos / MOJOS_PER_XCH,
          priceMojos: b.priceMojos,
          buyerAddress: b.buyerAddress,
          buyerLabel: b.buyerLabel,
          status: b.status,
          sellerAddress: b.sellerAddress,
          sellerLabel: b.sellerLabel,
          coinDbId: b.coinDbId,
          createdHeight: b.createdHeight,
          filledHeight: b.filledHeight,
          cancelledHeight: b.cancelledHeight,
          historyAt: (b.statusAt ?? b.createdAt).toISOString(),
        })),
        events: eventRows.map((e) => ({ id: e.id, height: e.height, kind: e.kind, summary: e.summary, detail: e.detail, date: e.createdAt.toISOString() })),
      };
    },
  }),

  // Record actions below run AFTER the real Cloud Vault bundle has
  // confirmed on chain (client-side). They only persist display
  // metadata / offer strings and refresh the indexer; they never
  // create chain state.
  deployToken: defineAction({
    description:
      "Records the display name for a ticker after its real registry deploy confirmed on chain, then refreshes the indexer.",
    request: z.object({
      ticker: z.string().trim().min(2).max(10),
      name: z.string().trim().min(2).max(40),
      maxSupply: z
        .number()
        .int()
        .min(1000, "Max supply must be at least 1,000.")
        .max(1_000_000_000_000),
      mintLot: z
        .number()
        .int()
        .min(100, "Mint lot must be at least 100.")
        .max(1_000_000_000),
      mintPrice: z
        .number()
        .min(0, "Mint price cannot be negative; 0 is free.")
        .max(1_000_000),
      maxPerWallet: z
        .number()
        .int()
        .min(0, "Max per wallet cannot be negative; 0 is unlimited.")
        .max(1_000_000_000),
      deployerAddress: addressField.optional(),
      height: z.number().int().min(0).optional(),
      txId: z.string().max(80).optional(),
    }),
    response: deployResponse,
    async handler(ctx, args): Promise<DeployResult> {
      const db = ctx.db<typeof schema>();
      const ticker = args.ticker.toUpperCase();
      indexerCache = null;
      await syncIndexer(db);
      const rows = await db
        .select()
        .from(schema.tokens)
        .where(eq(schema.tokens.ticker, ticker))
        .limit(1);
      if (rows[0]) {
        await db
          .update(schema.tokens)
          .set({ name: args.name })
          .where(eq(schema.tokens.id, rows[0].id));
      } else {
        // Indexer has not caught the deploy block yet; store the
        // name row now, chain values overwrite it on next sync.
        const w = await getWallet(db);
        await db.insert(schema.tokens).values({
          ticker,
          name: args.name,
          maxSupply: args.maxSupply,
          mintLot: args.mintLot,
          mintPriceMojos: Math.round(args.mintPrice * MOJOS_PER_XCH),
          maxPerWallet: args.maxPerWallet,
          mintedLots: 0,
          volumeXch: 0,
          deployerAddress: args.deployerAddress ?? "",
          createdHeight: args.height ?? w.height,
        });
      }
      ctx.invalidateQueries();
      const w = await getWallet(db);
      return {
        message: `DEPLOY CONFIRMED · ${ticker} · height ${(args.height ?? w.height).toLocaleString("en-US")}`,
        height: args.height ?? w.height,
        txId: args.txId ?? "",
      };
    },
  }),

  mintLot: defineAction({
    description:
      "Refreshes the indexer after a real bulk mint bundle confirmed on chain.",
    request: z.object({
      ticker: z.string().trim().min(2).max(10),
      quantity: z
        .number()
        .int()
        .min(1, "Quantity must be at least 1 lot.")
        .max(100, "Quantity max 100 lots per bundle."),
      height: z.number().int().min(0).optional(),
    }),
    response: txResponse,
    async handler(ctx, args): Promise<TxResult> {
      const db = ctx.db<typeof schema>();
      indexerCache = null;
      await syncIndexer(db);
      ctx.invalidateQueries();
      const w = await getWallet(db);
      return {
        message: `MINT CONFIRMED · ${args.quantity.toLocaleString("en-US")} lots · ${args.ticker.toUpperCase()}`,
        height: args.height ?? w.height,
      };
    },
  }),

  transferLot: defineAction({
    description:
      "Refreshes the indexer after a real delegate transfer bundle confirmed on chain.",
    request: z.object({
      coinDbId: z.number().int().positive(),
      toAddress: addressField,
      toLabel: z.string().trim().max(40).default(""),
      height: z.number().int().min(0).optional(),
    }),
    response: txResponse,
    async handler(ctx, args): Promise<TxResult> {
      const db = ctx.db<typeof schema>();
      const coin = await loadCoin(db, args.coinDbId);
      indexerCache = null;
      await syncIndexer(db);
      ctx.invalidateQueries();
      const w = await getWallet(db);
      return {
        message: `TRANSFER CONFIRMED · ${coin.amount.toLocaleString("en-US")} ${coin.ticker} · old coin spent, descendant unspent`,
        height: args.height ?? w.height,
      };
    },
  }),

  burnLot: defineAction({
    description:
      "Refreshes the indexer after a real delegate burn bundle confirmed on chain.",
    request: z.object({
      coinDbId: z.number().int().positive(),
      height: z.number().int().min(0).optional(),
    }),
    response: txResponse,
    async handler(ctx, args): Promise<TxResult> {
      const db = ctx.db<typeof schema>();
      const coin = await loadCoin(db, args.coinDbId);
      indexerCache = null;
      await syncIndexer(db);
      ctx.invalidateQueries();
      const w = await getWallet(db);
      return {
        message: `BURN CONFIRMED · ${coin.amount.toLocaleString("en-US")} ${coin.ticker} destroyed · no descendant`,
        height: args.height ?? w.height,
      };
    },
  }),

  listOffer: defineAction({
    description:
      "Stores a real signed Chia sell offer string in the order book after the seller approved it in Chia Cloud Vault.",
    request: z.object({
      coinDbId: z.number().int().positive(),
      priceXch: z.number().min(0.000000000001).max(10_000),
      offerString: z.string().trim().min(20).max(20000),
      sellerAddress: addressField,
      priceMojos: z.number().int().positive().max(10_000_000_000_000_000),
      height: z.number().int().min(0).optional(),
    }),
    response: txResponse,
    async handler(ctx, args): Promise<TxResult> {
      const db = ctx.db<typeof schema>();
      const coin = await loadCoin(db, args.coinDbId);
      if (coin.spentHeight !== null) throw new Error("That coin is already spent.");
      if (!args.offerString.startsWith("offer1"))
        throw new Error("Offer string must start with offer1.");
      const existing = await db
        .select()
        .from(schema.offers)
        .where(eq(schema.offers.coinDbId, coin.id));
      if (existing.some((o) => o.status === "open"))
        throw new Error("This lot already has an open offer.");
      const w = await getWallet(db);
      const height = args.height ?? w.height;
      await db.insert(schema.offers).values({
        coinDbId: coin.id,
        ticker: coin.ticker,
        amount: coin.amount,
        priceMojos: args.priceMojos,
        sellerAddress: args.sellerAddress,
        sellerLabel: shortAddress(args.sellerAddress),
        status: "open",
        offerString: args.offerString,
        createdHeight: height,
      });
      await logEvent(
        db,
        height,
        "OFFER",
        `${coin.amount.toLocaleString("en-US")} ${coin.ticker} listed at ${xchMsg(args.priceMojos / MOJOS_PER_XCH)} XCH`,
        `Seller ${shortAddress(args.sellerAddress)} · Offer is a partial spend bundle. Coin stays unspent until a buyer settles.`,
      );
      ctx.invalidateQueries();
      return {
        message: `OFFER LISTED · ${coin.amount.toLocaleString("en-US")} ${coin.ticker} @ ${xchMsg(args.priceMojos / MOJOS_PER_XCH)} XCH · coin still unspent`,
        height,
      };
    },
  }),

  cancelOffer: defineAction({
    description:
      "Marks a stored offer cancelled after the real on-chain cancel transfer confirmed.",
    request: z.object({
      offerId: z.number().int().positive(),
      height: z.number().int().min(0).optional(),
    }),
    response: txResponse,
    async handler(ctx, args): Promise<TxResult> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.offers)
        .where(eq(schema.offers.id, args.offerId))
        .limit(1);
      const offer = rows[0];
      if (!offer) throw new Error("Offer not found.");
      if (offer.status !== "open") throw new Error(`Offer is already ${offer.status}.`);
      indexerCache = null;
      await syncIndexer(db);
      const after = await db
        .select()
        .from(schema.offers)
        .where(eq(schema.offers.id, args.offerId))
        .limit(1);
      const w = await getWallet(db);
      const height = args.height ?? w.height;
      if (after[0]?.status === "open") {
        await db
          .update(schema.offers)
          .set({ status: "cancelled", cancelledHeight: height, statusAt: new Date() })
          .where(eq(schema.offers.id, offer.id));
        await logEvent(
          db,
          height,
          "OFFER",
          `${offer.amount.toLocaleString("en-US")} ${offer.ticker} offer cancelled`,
          `Seller ${offer.sellerLabel} · Inscription coin spent back to seller delegate owner; signed offer can never settle.`,
        );
      }
      ctx.invalidateQueries();
      return {
        message: `OFFER CANCELLED · ${offer.ticker} lot stays in wallet ${offer.sellerLabel}`,
        height,
      };
    },
  }),

  acceptOffer: defineAction({
    description:
      "Marks a stored offer filled after the real buy settlement bundle confirmed on chain.",
    request: z.object({
      offerId: z.number().int().positive(),
      buyerAddress: addressField.optional(),
      height: z.number().int().min(0).optional(),
    }),
    response: txResponse,
    async handler(ctx, args): Promise<TxResult> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.offers)
        .where(eq(schema.offers.id, args.offerId))
        .limit(1);
      const offer = rows[0];
      if (!offer) throw new Error("Offer not found.");
      indexerCache = null;
      await syncIndexer(db);
      const after = await db
        .select()
        .from(schema.offers)
        .where(eq(schema.offers.id, args.offerId))
        .limit(1);
      const w = await getWallet(db);
      const height = args.height ?? w.height;
      if (after[0]?.status === "open") {
        await db
          .update(schema.offers)
          .set({
            status: "filled",
            buyerAddress: args.buyerAddress ?? null,
            buyerLabel: args.buyerAddress
              ? shortAddress(args.buyerAddress)
              : null,
            filledHeight: height,
            statusAt: new Date(),
          })
          .where(eq(schema.offers.id, offer.id));
      }
      ctx.invalidateQueries();
      return {
        message: `OFFER SETTLED · paid ${xchMsg(offer.priceMojos / MOJOS_PER_XCH)} XCH · ${offer.amount.toLocaleString("en-US")} ${offer.ticker} descendant unspent`,
        height,
      };
    },
  }),


  placeBid: defineAction({
    description:
      "Stores a real signed Chia bid offer in the order book after the buyer approved it in Chia Cloud Vault. The bid offer string is never returned by state or the public API.",
    request: z.object({
      ticker: z.string().trim().min(2).max(10),
      amount: z.number().int().positive(),
      priceMojos: z.number().int().positive().max(10_000_000_000_000_000),
      buyerAddress: addressField,
      offerString: z.string().trim().min(20).max(20000),
      cloudOfferId: z.string().trim().max(200).optional(),
      height: z.number().int().min(0).optional(),
    }),
    response: txResponse.extend({ bidId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const ticker = args.ticker.toUpperCase();
      if (!args.offerString.startsWith("offer1"))
        throw new Error("Offer string must start with offer1.");
      const tokenRows = await db
        .select()
        .from(schema.tokens)
        .where(eq(schema.tokens.ticker, ticker))
        .limit(1);
      if (!tokenRows[0]) throw new Error("Token not found in the indexer.");
      if (tokenRows[0].mintLot !== args.amount)
        throw new Error("Bid amount must be one full lot.");
      const w = await getWallet(db);
      const height = args.height ?? w.height;
      const [bid] = await db
        .insert(schema.bids)
        .values({
          ticker,
          amount: args.amount,
          priceMojos: args.priceMojos,
          buyerAddress: args.buyerAddress,
          buyerLabel: shortAddress(args.buyerAddress),
          status: "open",
          offerString: args.offerString,
          cloudOfferId: args.cloudOfferId ?? null,
          createdHeight: height,
        })
        .returning();
      if (!bid) throw new Error("Bid could not be stored.");
      await logEvent(
        db,
        height,
        "BID",
        `${args.amount.toLocaleString("en-US")} ${ticker} bid at ${xchMsg(args.priceMojos / MOJOS_PER_XCH)} XCH`,
        `Buyer ${shortAddress(args.buyerAddress)} · Signed bid offer waits in the order book. Coin stays unspent until a seller accepts.`,
      );
      ctx.invalidateQueries();
      return {
        message: `BID PLACED · ${args.amount.toLocaleString("en-US")} ${ticker} @ ${xchMsg(args.priceMojos / MOJOS_PER_XCH)} XCH`,
        height,
        bidId: bid.id,
      };
    },
  }),

  cancelBid: defineAction({
    description:
      "Marks a stored bid cancelled after the buyer cancelled it on chain in Chia Cloud Vault.",
    request: z.object({
      bidId: z.number().int().positive(),
      buyerAddress: addressField,
      height: z.number().int().min(0).optional(),
    }),
    response: txResponse,
    async handler(ctx, args): Promise<TxResult> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.bids)
        .where(eq(schema.bids.id, args.bidId))
        .limit(1);
      const bid = rows[0];
      if (!bid) throw new Error("Bid not found.");
      if (bid.status !== "open") throw new Error(`Bid is already ${bid.status}.`);
      if (bid.buyerAddress !== args.buyerAddress)
        throw new Error("Only the bid maker can cancel this bid.");
      const w = await getWallet(db);
      const height = args.height ?? w.height;
      await db
        .update(schema.bids)
        .set({ status: "cancelled", cancelledHeight: height, statusAt: new Date() })
        .where(eq(schema.bids.id, bid.id));
      await logEvent(
        db,
        height,
        "CANCEL BID",
        `${bid.amount.toLocaleString("en-US")} ${bid.ticker} bid cancelled at ${xchMsg(bid.priceMojos / MOJOS_PER_XCH)} XCH`,
        `Buyer ${bid.buyerLabel} · Bid offer cancelled on chain in Chia Cloud Vault; signed bid can never settle.`,
      );
      ctx.invalidateQueries();
      return {
        message: `BID CANCELLED · ${bid.amount.toLocaleString("en-US")} ${bid.ticker} @ ${xchMsg(bid.priceMojos / MOJOS_PER_XCH)} XCH`,
        height,
      };
    },
  }),

  // The seller client needs the one bid offer it is accepting.
  // It is released only for an open bid to a seller who is not
  // the maker and who names a genuine indexed unspent lot of the
  // same ticker; it never appears in state or public API rows.
  fetchBidOffer: defineAction({
    description:
      "Returns one open bid offer to the accepting seller client after checking the named lot in the indexer.",
    request: z.object({
      bidId: z.number().int().positive(),
      coinDbId: z.number().int().positive(),
      sellerAddress: addressField,
    }),
    response: z.object({ offerString: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.bids)
        .where(eq(schema.bids.id, args.bidId))
        .limit(1);
      const bid = rows[0];
      if (!bid) throw new Error("Bid not found.");
      if (bid.status !== "open") throw new Error(`Bid is already ${bid.status}.`);
      if (bid.buyerAddress === args.sellerAddress)
        throw new Error("You cannot accept your own bid.");
      const coin = await loadCoin(db, args.coinDbId);
      if (coin.ticker !== bid.ticker || coin.amount !== bid.amount)
        throw new Error("That lot does not match this bid.");
      if (coin.spentHeight !== null) throw new Error("That coin is already spent.");
      if (!bid.offerString) throw new Error("Bid offer is missing.");
      return { offerString: bid.offerString };
    },
  }),


  fetchBidCancel: defineAction({
    description:
      "Returns the Cloud offer id of one open bid to its maker client for on-chain cancelOffer. The id alone cannot cancel anything without the maker wallet approval.",
    request: z.object({
      bidId: z.number().int().positive(),
      buyerAddress: addressField,
    }),
    response: z.object({ cloudOfferId: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.bids)
        .where(eq(schema.bids.id, args.bidId))
        .limit(1);
      const bid = rows[0];
      if (!bid) throw new Error("Bid not found.");
      if (bid.status !== "open") throw new Error(`Bid is already ${bid.status}.`);
      if (bid.buyerAddress !== args.buyerAddress)
        throw new Error("Only the bid maker can cancel this bid.");
      if (!bid.cloudOfferId)
        throw new Error(
          "This bid has no Cloud offer id stored, so it cannot be cancelled on chain from here.",
        );
      return { cloudOfferId: bid.cloudOfferId };
    },
  }),

  acceptBid: defineAction({
    description:
      "Marks a stored bid filled after the real accept-bid settlement bundle confirmed on chain, then refreshes the indexer.",
    request: z.object({
      bidId: z.number().int().positive(),
      coinDbId: z.number().int().positive(),
      sellerAddress: addressField,
      height: z.number().int().min(0).optional(),
    }),
    response: txResponse,
    async handler(ctx, args): Promise<TxResult> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.bids)
        .where(eq(schema.bids.id, args.bidId))
        .limit(1);
      const bid = rows[0];
      if (!bid) throw new Error("Bid not found.");
      const coin = await loadCoin(db, args.coinDbId);
      if (coin.ticker !== bid.ticker || coin.amount !== bid.amount)
        throw new Error("That lot does not match this bid.");
      const w = await getWallet(db);
      const height = args.height ?? w.height;
      if (bid.status === "open") {
        await db
          .update(schema.bids)
          .set({
            status: "filled",
            sellerAddress: args.sellerAddress,
            sellerLabel: shortAddress(args.sellerAddress),
            coinDbId: coin.id,
            filledHeight: height,
            statusAt: new Date(),
          })
          .where(eq(schema.bids.id, bid.id));
      }
      // The settlement itself is the indexer TRADE row; no extra
      // event here, so Explorer and Activity never duplicate it.
      indexerCache = null;
      await syncIndexer(db);
      ctx.invalidateQueries();
      return {
        message: `BID ACCEPTED · received ${xchMsg(bid.priceMojos / MOJOS_PER_XCH)} XCH · ${bid.amount.toLocaleString("en-US")} ${bid.ticker} descendant unspent`,
        height,
      };
    },
  }),

  sendXch: defineAction({
    description:
      "Records a real XCH send in Activity after Chia Cloud Vault submitted it; inscription coins are never touched by an XCH send.",
    request: z.object({
      toAddress: addressField,
      amountXch: z.number().min(0.000000000001).max(1_000_000).nullable(),
      sendAll: z.boolean(),
      fromAddress: addressField.optional(),
      amountMojos: z.number().int().positive().max(1_000_000_000_000_000_000).optional(),
      height: z.number().int().min(0).optional(),
    }),
    response: txResponse,
    async handler(ctx, args): Promise<TxResult> {
      const db = ctx.db<typeof schema>();
      const amountMojos =
        args.amountMojos ??
        Math.round((args.amountXch ?? 0) * MOJOS_PER_XCH);
      if (amountMojos <= 0) throw new Error("Nothing to send.");
      const w = await getWallet(db);
      const height = args.height ?? w.height;
      const fromLabel = args.fromAddress
        ? shortAddress(args.fromAddress)
        : "-";
      const summary = `${fmtXchMojos(amountMojos)} XCH sent`;
      const detail = `from ${fromLabel} · to ${args.toAddress.slice(0, 16)}… · inscription coins excluded, untouched, still unspent`;
      const existing = await db
        .select()
        .from(schema.events)
        .where(eq(schema.events.kind, "XCH SEND"));
      if (
        !existing.some(
          (e) => e.height === height && e.summary === summary && e.detail === detail,
        )
      )
        await logEvent(db, height, "XCH SEND", summary, detail);
      ctx.invalidateQueries();
      return {
        message: `XCH SENT · ${fmtXchMojos(amountMojos)} XCH · inscription lots untouched`,
        height,
      };
    },
  }),
} satisfies ActionsModule;

export type Actions = typeof Actions;
