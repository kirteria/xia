import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Actions } from "../worker/src/xia-actions";
import { api, type ApiResponse } from "./api";
import { DocsSection } from "./Docs";
import {
  FEE as CLOUD_FEE,
  setFeeMojos,
  addressToPh,
  cloudBurn,
  cloudAcceptBid,
  cloudBuy,
  cloudCancel,
  cloudCancelBid,
  cloudDeploy,
  cloudMint,
  cloudPlaceBid,
  cloudSell,
  cloudSendXch,
  cloudTransfer,
  coinRecord,
  discoverSingleton,
  finishOAuthFromUrl,
  loadVaults,
  makeVaultCtx,
  oauthClientId,
  phToAddress,
  revokeOAuth,
  startOAuth,
  storedOAuth,
  vaultBalanceMojos,
  type CloudAuth,
  type Lot,
  type RegistryState,
  type VaultCtx,
  type VaultSnap,
} from "./cloud";

// Input limits live in the Worker action schemas; the Pages
// build spreads no extra props into the deploy inputs.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const FIELDS: any = new Proxy({}, { get: () => FIELDS });

type State = ApiResponse<typeof api, "getState">;
type Token = State["tokens"][number];
type Coin = State["coins"][number];
type Offer = State["offers"][number];
type Bid = State["bids"][number] & { isMine: boolean };
type ChainEvent = State["events"][number];
type View =
  | "market"
  | "trade"
  | "mint"
  | "deploy"
  | "explorer"
  | "wallet"
  | "activity"
  | "docs";
// ------------------------------------------------------------- ROUTES
// Real URL routes, same in the artifact and on Cloudflare Pages:
//   /market  /market/{ticker}-{coinId}
//   /trade  /trade/select/{ticker}-{coinId} (Select Token popup)
//           /trade/token/{ticker}-{coinId}
//   /deploy  /mint  /mint/token/{ticker}-{coinId} (lime border)
//   /explorer  /explorer/token/{ticker}-{coinId} (inspector popup)
//   /wallet  /wallet/user/{address}
//   /activity  /activity/{address}
//   /docs  /oauth/callback
// {coinId} is the token deploy id, so two deploys of one ticker
// never mix. The artifact is served under a gateway prefix; the
// prefix before the route segment is kept, so pushState stays
// inside the space there and is the plain route on Pages.
type Route = {
  view: View; base: string; tokenSlug: string | null; ticker: string | null;
  tradeSelect: boolean; tradeHistory: boolean; explorerPopup: boolean; mintToken: boolean;
  explorerKind: "block" | "transactions" | "tokens" | "inspect" | null;
  block: number | null; queryType: string | null; queryStatus: string | null; queryDate: string | null;
  address: string | null; activityFilter: string; walletSlug: string | null; walletAction: string | null;
  activitySlug: string | null; oauthCallback: boolean; notFound: boolean;
};
const ROUTE_VIEWS: View[] = ["market","trade","mint","deploy","explorer","wallet","activity","docs"];
const slugTicker = (slug: string | null): string | null => {
  if (!slug) return null;
  const m = /^(.+)-(?:0x)?([0-9a-fA-F]{64})$/.exec(slug);
  return m?.[1] ?? slug;
};
const tokenSlug = (token: Token | undefined): string | null =>
  token?.deployId ? `${token.ticker}-${token.deployId.replace(/^0x/i, "")}` : null;
function parseRoute(pathname: string, search = ""): Route {
  const segments = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const params = new URLSearchParams(search);
  const bareSlug = search.replace(/^\?/, "").split("&").map(decodeURIComponent).find((x) => /^.+-(?:0x)?[0-9a-fA-F]{64}$/.test(x)) ?? null;
  const route: Route = { view:"market",base:"",tokenSlug:null,ticker:null,tradeSelect:false,tradeHistory:false,explorerPopup:false,mintToken:false,explorerKind:null,block:null,queryType:params.get("type"),queryStatus:params.get("status"),queryDate:params.get("date"),address:null,activityFilter:"all",walletSlug:null,walletAction:params.get("action"),activitySlug:null,oauthCallback:false,notFound:false };
  if (!segments.length) return route;
  if (segments[0]==="oauth" && segments[1]==="callback" && segments.length===2) { route.oauthCallback=true; return route; }
  if (!ROUTE_VIEWS.includes(segments[0] as View)) { route.notFound=true; return route; }
  route.view=segments[0] as View; const rest=segments.slice(1);
  const valid =
    (route.view==="market" && rest.length<=1) ||
    (route.view==="trade" && (rest.length===0 || (rest.length===1 && rest[0]==="select") || (rest.length===2 && ["select","token","history"].includes(rest[0])))) ||
    (route.view==="mint" && (rest.length===0 || (rest.length===2 && rest[0]==="token"))) ||
    (route.view==="explorer" && (rest.length===0 || (rest.length===2 && ["block","transactions","tokens","inspect","token"].includes(rest[0])))) ||
    (route.view==="wallet" && (rest.length===0 || (rest.length===2 && rest[0]==="user"))) ||
    (route.view==="activity" && (rest.length===0 || (rest.length===2 && rest[0]==="user"))) ||
    ((route.view==="deploy"||route.view==="docs") && rest.length===0);
  if (!valid) { route.notFound=true; return route; }
  if (route.view==="market" && rest[0]) route.tokenSlug=rest[0];
  if (route.view==="trade" && rest[0]==="select") { route.tradeSelect=true; route.tokenSlug=rest[1]??null; }
  if (route.view==="trade" && rest[0]==="token") route.tokenSlug=rest[1];
  if (route.view==="trade" && rest[0]==="history") { route.tradeHistory=true; route.tokenSlug=rest[1]; }
  if (route.view==="mint" && rest[0]==="token") { route.mintToken=true; route.tokenSlug=rest[1]; }
  if (route.view==="explorer" && rest[0]) {
    route.explorerKind=(rest[0]==="token"?"inspect":rest[0]) as Route["explorerKind"];
    if (rest[0]==="block") route.block=Number(rest[1])||null; else route.tokenSlug=rest[1];
    route.explorerPopup=route.explorerKind==="inspect";
    if (params.get("block")) route.block=Number(params.get("block"))||null;
  }
  if (route.view==="wallet" && rest[0]==="user") { route.address=rest[1]; route.walletSlug=bareSlug; }
  if (route.view==="activity" && rest[0]==="user") {
    const m=/^(all|mint|deploy|transfer|trade)-(xch1.+)$/.exec(rest[1]);
    if (!m) { route.notFound=true; return route; }
    route.activityFilter=m[1]; route.address=m[2]; route.activitySlug=bareSlug;
  }
  route.ticker=slugTicker(route.tokenSlug);
  return route;
}
const INITIAL_ROUTE: Route =
  typeof window === "undefined"
    ? parseRoute("/market")
    : parseRoute(window.location.pathname, window.location.search);

type DeployField =
  | "ticker"
  | "name"
  | "maxSupply"
  | "mintLot"
  | "mintPrice"
  | "maxPerWallet";
const MOJOS_PER_XCH = 1_000_000_000_000;

const fmtInt = (n: number) => n.toLocaleString("en-US");
const SUBSCRIPT_DIGITS = "₀₁₂₃₄₅₆₇₈₉";
const fmtTiny = (x: number) => {
  const plain = Math.abs(x)
    .toFixed(12)
    .replace(/0+$/, "")
    .replace(/\.$/, "");
  if (!(Math.abs(x) > 0 && Math.abs(x) < 0.00001)) return plain;
  const fraction = plain.split(".")[1] ?? "";
  const zeros = fraction.match(/^0*/)?.[0].length ?? 0;
  const rest = fraction.slice(zeros);
  const subscript = String(zeros)
    .split("")
    .map((digit) => SUBSCRIPT_DIGITS[Number(digit)])
    .join("");
  return `${x < 0 ? "-" : ""}0.0${subscript}${rest}`;
};
const fmtPrice = (x: number) =>
  x === 0
    ? "—"
    : Math.abs(x) < 0.00005
      ? fmtTiny(x)
      : x.toFixed(x >= 1 ? 3 : 4);
// Volume keeps enough precision that a real 0.001 XCH sale never
// rounds away to 0.00.
const fmtVolume = (x: number) =>
  Math.abs(x) > 0 && Math.abs(x) < 0.00005
    ? fmtTiny(x)
    : x > 0 && x < 0.01
      ? x.toFixed(4)
      : x.toFixed(2);
// Value column (Trade History, Explorer Latest Transactions,
// Activity): the XCH paid/listed on Buy and Sell rows, and on
// Mint rows the total mint price paid (quantity x mint price).
// A free mint reads "-", like every other type — Send XCH too,
// its XCH is already in Amount. A tiny paid value that would
// round to 0.0000 keeps its full mojo precision instead.
const fmtValue = (x: number | null) =>
  x === null ? "-" : `${fmtPrice(x)} XCH`;
// Mint row Value from the token's mint price: total paid for
// `quantity` lots, or null ("-") when the mint is free.
const mintValueXch = (mintPriceMojos: number, quantity = 1) =>
  mintPriceMojos > 0
    ? (mintPriceMojos * quantity) / MOJOS_PER_XCH
    : null;
// Full mojo precision: 1 XCH = 1,000,000,000,000 mojos, so balances
// always show 12 decimal places and 1 mojo reads 0.000000000001.
// Integer math only, so the last mojo digit is never rounded away.
const fmtXch = (mojos: number) => {
  const sign = mojos < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(mojos));
  const whole = Math.floor(abs / MOJOS_PER_XCH);
  const frac = abs % MOJOS_PER_XCH;
  return `${sign}${whole}.${String(frac).padStart(12, "0")}`;
};
// Mint price / total from mojos: full precision, trailing zeros
// trimmed (0.001 XCH, not 0.001000000000). 0 reads Free.
const fmtXchTrim = (mojos: number) =>
  fmtXch(mojos).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
const fmtXchTrimUi = (mojos: number) =>
  mojos !== 0 && Math.abs(mojos) < MOJOS_PER_XCH / 100000
    ? fmtTiny(mojos / MOJOS_PER_XCH)
    : fmtXchTrim(mojos);
const fmtMintPrice = (mojos: number) =>
  mojos === 0 ? "Free" : `${fmtXchTrimUi(mojos)} XCH`;
// Footer gas is the exact Coinset estimate: no floor and no
// rounding to 4 decimals. Before it loads (or on Coinset
// timeout) it shows the 0.00001 XCH fallback, never a dash.
const GAS_FALLBACK_MOJOS = 10_000_000;
const fmtGas = (mojos: number | null | undefined) =>
  fmtXchTrimUi(mojos ?? GAS_FALLBACK_MOJOS);
const trunc = (s: string, head = 14) =>
  s.length > head + 7 ? `${s.slice(0, head)}…${s.slice(-6)}` : s;
// Buyer and seller always show their short xch address,
// e.g. xch1f8…28duxm — never a name.
const shortAddress = (address: string) =>
  !address
    ? "-"
    : address.length > 13
      ? `${address.slice(0, 6)}…${address.slice(-6)}`
      : address;
const pct = (part: number, whole: number) =>
  whole > 0 ? Math.min(100, (part / whole) * 100) : 0;
// bech32m encode a 32-byte puzzle hash as its xch address, so
// the Inspector's Last Puzzle can link to that puzzle's
// Spacescan address page (same encoder as the server indexer).
const puzzleHashToAddress = (puzzleHashHex: string): string | null => {
  const hex = puzzleHashHex.replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null;
  const charset = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  const data = Uint8Array.from(
    (hex.match(/../g) ?? []).map((h) => parseInt(h, 16)),
  );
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
    for (let g = 0; g < 5; g++) {
      if ((top >> g) & 1) chk ^= generators[g] ?? 0;
    }
  }
  const polymod = (chk ^ 0x2bc830a3) >>> 0;
  const checksum = Array.from({ length: 6 }, (_, k) =>
    (polymod >> (5 * (5 - k))) & 31,
  );
  return `${hrp}1${[...words, ...checksum].map((w) => charset[w]).join("")}`;
};
// One Trade History row. Action is only BUY, SELL or CANCEL; status
// is Success once it lands in a block, Pending while it sits in the
// mempool (confirm in wallet / processing, so no block yet), and
// Failed when the wallet rejects it.
type TradeHistoryRow = {
  key: string;
  action: "BUY" | "SELL" | "CANCEL" | "BID" | "CANCEL BID";
  ticker: string;
  amount: number;
  valueXch: number | null;
  buyer: string;
  seller: string;
  block: number | null;
  status: "Success" | "Pending" | "Failed";
  at: number | null;
  coinId: string | null;
};

// Pending mempool rule (Master, implemented): every action button
// runs Confirm in Wallet -> Processing Mempool -> View on
// Explorer -> idle (Trade Buy/Sell: View on History, tapping
// scrolls/focuses the Trade History row). The moment
// Processing Mempool starts, one
// pending row is added to Explorer Latest Transactions AND
// Activity (Trade History too for buy/sell/cancel) with Status
// Pending blinking slowly. The button only changes to View on
// Explorer after that row is showing in both lists and ~2s of
// mempool have passed; tapping it opens Explorer Latest
// Transactions focused on the row, and with no tap it returns to
// idle after 4s. The user can freely move tabs or refresh while
// processing: flows and pending rows persist in localStorage and
// the button state is restored from their timestamps. When the
// action resolves, the row becomes Success (the confirmed
// derived row replaces the pending one, no blink) or Failed,
// with the existing Rejected label after the View window.
type PendingKind =
  | "deploy"
  | "mint"
  | "buy"
  | "sell"
  | "cancel"
  | "bid"
  | "cancelBid"
  | "acceptBid"
  | "transfer"
  | "burn"
  | "send";
type PendingTx = {
  id: string;
  kind: PendingKind;
  // Explorer Latest Transactions type, e.g. DEPLOY, TRANSFER.
  explorerType: string;
  // Activity type, e.g. Deploy, List, Send XCH.
  activityAction: string;
  ticker: string;
  amount: number;
  amountText: string;
  // Value column in Explorer / Activity (XCH on Buy/Sell and
  // paid Mint rows; free mint and everything else "-").
  valueXch: number | null;
  activityValueXch: number | null;
  address: string;
  fullAddress: string | null;
  buyer: string;
  seller: string;
  at: number;
  status: "Pending" | "Success" | "Failed";
  block: number | null;
  // Set once the row has committed to the lists both Explorer
  // and Activity render from; the View button waits for this.
  shownAt: number | null;
  // Wallet Send XCH pending rows show in Activity only, never
  // Explorer or Trade History.
  explorerVisible?: boolean;
};
type FlowStage =
  | "deploying"
  | "confirm"
  | "mempool"
  | "view"
  | "rejected"
  | "done";
type PendingFlow = {
  // Button key: deploy, mint:TICKER, buy, sell, cancel:offerId,
  // transfer:coinId, burn:coinId, send.
  key: string;
  kind: PendingKind;
  stage: FlowStage;
  confirmAt: number;
  mempoolAt: number;
  viewUntil: number | null;
  rejectedUntil: number | null;
  // Action result, stored when it lands but only applied to the
  // row/button after the View window, so Pending stays visible
  // while the user checks Explorer and Activity.
  result: "unknown" | "success" | "failed";
  resultHeight: number | null;
  resultTxId: string | null;
  // Pending row payload, created when mempool starts.
  pending: Omit<PendingTx, "status" | "shownAt" | "block">;
  // Form snapshot so a refresh keeps the button's context.
  form: Record<string, string>;
};
const PENDING_TXS_KEY = "xia.pendingTxs.v1";
const PENDING_FLOWS_KEY = "xia.pendingFlows.v1";
const DEPLOY_STATUS_KEY = "xia.deployStatus.v1";
const readStored = <T,>(key: string, fallback: T): T => {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};
const writeStored = (key: string, value: unknown) => {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full/blocked: the in-memory state still works.
  }
};

// A stat value that refreshes in the background: when the value
// changes, it smooth-blinks lime first and the new number swaps
// in at the blink peak, then fades back. No tap or tab switch
// triggers it — the background poll drives it.
function BlinkValue({ value }: { value: string }) {
  const [shown, setShown] = useState(value);
  const [blinkKey, setBlinkKey] = useState(0);
  const shownRef = useRef(value);
  useEffect(() => {
    if (value === shownRef.current) return;
    setBlinkKey((k) => k + 1);
    const swap = setTimeout(() => {
      shownRef.current = value;
      setShown(value);
    }, 450);
    return () => clearTimeout(swap);
  }, [value]);
  return (
    <span
      key={blinkKey}
      className={blinkKey > 0 ? "xia-value-blink -mx-1 px-1" : "-mx-1 px-1"}
    >
      {shown}
    </span>
  );
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const fmtDateTime = (d: Date) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
// History dates are the stored timestamp of the fill/cancel (or
// listing), shown in the viewer's local time.

// Wallet activity from the explorer events, e.g. action "Mint" with
// label "Mint XIA at block 5,842,193". Events are newest first; only
// events that belong to the connected wallet count — other wallets'
// mints, listings and trades never show in Activity.
const walletActivity = (
  event: ChainEvent,
  walletAddress: string,
): { action: string; label: string } | null => {
  const own = shortAddress(walletAddress);
  const atBlock = `at block ${fmtInt(event.height)}`;
  const ticker = event.summary.match(/^[\d,]+ ([A-Z0-9]+)\b/)?.[1];
  if (event.kind === "MINT" && ticker && event.summary.endsWith(`minted to ${own}`)) {
    return { action: "Mint", label: `Mint ${ticker} ${atBlock}` };
  }
  if (event.kind === "DEPLOY" && event.summary.endsWith(`deployed by ${own}`)) {
    return {
      action: "Deploy",
      label: `Deploy ${event.summary.split(" ")[0] ?? ""} ${atBlock}`,
    };
  }
  if (
    event.kind === "OFFER" &&
    ticker &&
    event.summary.includes("offer cancelled") &&
    event.detail.startsWith(`Seller ${own} ·`)
  ) {
    return { action: "Cancel", label: `Cancel ${ticker} Offer ${atBlock}` };
  }
  if (
    event.kind === "OFFER" &&
    ticker &&
    event.detail.startsWith(`Seller ${own} ·`)
  ) {
    return { action: "List", label: `List ${ticker} Offer ${atBlock}` };
  }
  if (event.kind === "TRADE" && ticker && event.detail.includes(`buyer ${own}`)) {
    return { action: "Buy", label: `Buy ${ticker} ${atBlock}` };
  }
  if (event.kind === "TRADE" && ticker && event.detail.includes(`seller ${own} `)) {
    return { action: "Sell", label: `Sell ${ticker} ${atBlock}` };
  }
  if (
    event.kind === "TRANSFER" &&
    ticker &&
    event.detail.startsWith(`${own} sent`)
  ) {
    return { action: "Transfer", label: `Transfer ${ticker} ${atBlock}` };
  }
  if (event.kind === "TRANSFER" && ticker && event.summary.endsWith(`→ ${own}`)) {
    return { action: "Receive", label: `Receive ${ticker} ${atBlock}` };
  }
  if (
    event.kind === "BURN" &&
    ticker &&
    event.summary.endsWith(`burned by ${own}`)
  ) {
    return { action: "Burn", label: `Burn ${ticker} ${atBlock}` };
  }
  if (
    event.kind === "BID" &&
    ticker &&
    event.detail.startsWith(`Buyer ${own} ·`)
  ) {
    return { action: "Bid", label: `Bid ${ticker} ${atBlock}` };
  }
  if (
    event.kind === "CANCEL BID" &&
    ticker &&
    event.detail.startsWith(`Buyer ${own} ·`)
  ) {
    return { action: "Cancel Bid", label: `Cancel Bid ${ticker} ${atBlock}` };
  }
  if (event.kind === "XCH SEND" && event.detail.startsWith(`from ${own} ·`)) {
    return { action: "Send XCH", label: `Send XCH ${atBlock}` };
  }
  return null;
};

const walletActivityLabel = (
  event: ChainEvent,
  walletAddress: string,
): string | null => walletActivity(event, walletAddress)?.label ?? null;

const lastWalletActivity = (events: ChainEvent[], walletAddress: string): string => {
  for (const event of events) {
    const label = walletActivityLabel(event, walletAddress);
    if (label) return label;
  }
  return "No activity yet";
};

const inputCls =
  "w-full border border-[#2b3d5a] bg-[#101c2d] px-3 py-2 font-mono text-sm text-[#e8eef5] outline-none placeholder:text-[#6b7f9c] focus:border-[#d9e96f] disabled:opacity-60";
const labelCls = "mb-1 block font-mono text-[11px] text-[#93a5bd]";
const ghostBtn =
  "border border-[#3a4f6e] bg-transparent px-3 py-2 font-mono text-sm font-bold text-[#e8eef5] disabled:cursor-not-allowed disabled:opacity-40";
const limeBtn =
  "border border-[#d9e96f] bg-transparent px-3 py-2 font-mono text-sm font-bold text-[#d9e96f] disabled:cursor-not-allowed disabled:opacity-40";
// Dim text-only button, no box: the All button in Wallet and
// Last/Floor in Trade. Clicking never shows an active/focus box —
// just the text, brightening on hover.
const dimTextBtn =
  "bg-transparent font-mono text-xs font-bold text-[#d9e96f]/60 outline-none transition-colors [-webkit-tap-highlight-color:transparent] hover:text-[#d9e96f] focus:outline-none focus-visible:outline-none active:outline-none disabled:cursor-not-allowed disabled:opacity-40";

function Panel({
  title,
  right,
  children,
  className = "",
  bodyClassName = "",
}: {
  title: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`border border-[#2b3d5a] bg-[#0a121f] ${className}`}>
      <div className="flex items-center justify-between gap-3 border-b border-[#2b3d5a] px-3 py-2">
        <h2 className="font-mono text-[11px] font-bold text-[#d9e96f]">{title}</h2>
        {right}
      </div>
      <div className={`p-3 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

function Stat({ label, value, tone = "" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="border border-[#2b3d5a] bg-[#0a121f] px-3 py-2">
      <div className="font-mono text-[11px] text-[#93a5bd]">{label}</div>
      <div className={`truncate font-mono text-base font-bold ${tone || "text-[#e8eef5]"}`}>{value}</div>
    </div>
  );
}

function Change({ value }: { value: number }) {
  const up = value >= 0;
  return (
    <span className="font-mono text-xs font-bold text-[#d9e96f]">
      {up ? "▲" : "▼"} {Math.abs(value).toFixed(2)}%
    </span>
  );
}

function ProgressBar({ value }: { value: number }) {
  return (
    <div className="h-1.5 w-full bg-[#263650]" role="presentation">
      <div className="h-full bg-[#d9e96f]" style={{ width: `${value}%` }} />
    </div>
  );
}

function Chart({ token }: { token: Token | null }) {
  const points = token?.priceHistory ?? [];
  const traded = points.length > 0;
  const min = traded ? Math.min(...points) : 0;
  const max = traded ? Math.max(...points) : 0;
  const last = traded && token ? token.lastPriceXch : 0;
  // The Low / Last / High row under the chart box always stays:
  // Low over the left, Last in the center, High over the right.
  // A token with no trades yet shows 0 for all three; with no
  // token at all the whole chart still shows, values "-".
  const stats = (
    <div className="mt-1 grid grid-cols-[1fr_auto_1fr] font-mono text-[11px] whitespace-nowrap text-[#93a5bd]">
      <span className="text-left">
        Low {traded ? fmtPrice(min) : token ? "0" : "-"} XCH
      </span>
      <span className="text-center">
        Last{" "}
        <span className="font-bold text-[#e8eef5]">
          {traded ? fmtPrice(last) : token ? "0" : "-"} XCH
        </span>{" "}
        / Lot
      </span>
      <span className="text-right">
        High {traded ? fmtPrice(max) : token ? "0" : "-"} XCH
      </span>
    </div>
  );
  if (!traded) {
    return (
      <div className="xia-chart">
        <div className="xia-chart-svg relative flex items-center justify-center border border-dashed border-[#3a4f6e] font-mono text-xs text-[#93a5bd]">
          {/* Grid lines stay even with no data, so the chart box
              reads as a chart and keeps exactly the same size. */}
          <svg
            viewBox="0 0 320 120"
            className="absolute inset-0 h-full w-full"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {[24, 54, 84].map((y) => (
              <line key={y} x1="0" x2="320" y1={y} y2={y} stroke="#2b3d5a" strokeWidth="1" />
            ))}
          </svg>
          <span className="relative">{token ? "No trades yet" : "-"}</span>
        </div>
        {stats}
      </div>
    );
  }
  const drawPoints = points.length === 1 ? [points[0] ?? 0, points[0] ?? 0] : points;
  const span = max - min || max * 0.1 || 1;
  const coords = drawPoints.map((p, i) => {
    const x = (i / (drawPoints.length - 1)) * 320;
    const y = 108 - ((p - min) / span) * 96;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const color = "#d9e96f";
  return (
    <div className="xia-chart">
      <svg
        viewBox="0 0 320 120"
        className="xia-chart-svg w-full"
        preserveAspectRatio="none"
        role="img"
        aria-label={`${token?.ticker ?? "-"} price chart, last price ${fmtPrice(last)} XCH per lot`}
      >
        {[24, 54, 84].map((y) => (
          <line key={y} x1="0" x2="320" y1={y} y2={y} stroke="#2b3d5a" strokeWidth="1" />
        ))}
        <polygon points={`0,120 ${coords.join(" ")} 320,120`} fill={color} opacity="0.12" />
        <polyline
          points={coords.join(" ")}
          fill="none"
          stroke={color}
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {stats}
    </div>
  );
}

// Deployed but nobody minted yet: no inscription coin exists, so
// the inspector shows the same list with template values —
// Coin ID is the token deploy id (the API coin_id), Ticker /
// Amount is the mint lot, Last Owner is
// the deployer, Last Puzzle is the deterministic template hash
// for that ticker / lot / deployer, Parent Coin null (mint),
// Created Height is the block deployed, Spent Height null,
// Lineage Depth 0, and the badge still reads Unspent.
const templatePuzzleHash = (seed: string) => {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h = (h >>> 0) || 1;
  let out = "";
  while (out.length < 64) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    out += (h >>> 0).toString(16).padStart(8, "0");
  }
  return `0x${out.slice(0, 64)}`;
};
const unmintedCoin = (token: Token, creatorAddress: string): Coin => ({
  id: 0,
  coinId: token.deployId ?? "null",
  ticker: token.ticker,
  amount: token.mintLot,
  ownerAddress: creatorAddress,
  ownerLabel: shortAddress(creatorAddress),
  ownerPh: null,
  // Display only: owner reads as the deployer address passed in,
  // never swapped for the connected wallet.
  isMine: false,
  puzzleHash: templatePuzzleHash(
    `puzzle:template:${token.ticker}:${token.mintLot}:${creatorAddress}`,
  ),
  parentCoinId: null,
  createdHeight: token.createdHeight,
  spentHeight: null,
  lineageDepth: 0,
});

// Display-only skeleton for the full empty state (no token
// deployed yet): Market and Trade keep their whole layout —
// chart, details, pair bar, order book, Buy/Sell, Trade History —
// with "-" values and disabled actions, so every box stays the
// same size as with data. Never stored, never sent to an action.
const EMPTY_TOKEN: Token = {
  id: 0,
  ticker: "-",
  name: "-",
  maxSupply: 0,
  mintLot: 0,
  mintPriceMojos: 0,
  maxPerWallet: 0,
  mintedLots: 0,
  maxLots: 0,
  mintedUnits: 0,
  holders: 0,
  volumeXch: 0,
  lastPriceXch: 0,
  floorXch: null,
  changePct: 0,
  deployerAddress: "-",
  deployId: null,
  createdHeight: 0,
  priceHistory: [],
};

// Address click -> public XIA wallet. No arrow icon.
function AddressLink({address,label,onOpen,className=""}:{address:string;label:string;onOpen?:(a:string)=>void;className?:string}) {
  if (!address.startsWith("xch1")) return <span className={className}>{label}</span>;
  return (
    <a href={`/wallet/user/${address}`} aria-label={`Address ${label} public wallet`}
      className={`no-underline outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#d9e96f] ${className}`}
      onClick={onOpen ? (e)=>{e.preventDefault();onOpen(address);} : undefined}>{label}</a>
  );
}

function Inspector({
  coin,
  token,
  tokenName,
  showNote = true,
  walletAddress,
}: {
  coin: Coin | undefined;
  token?: Token;
  tokenName?: string;
  showNote?: boolean;
  walletAddress?: string;
}) {
  // Coin ID copy, same style as the Trade tab Offer copy: the
  // icon stays a copy icon and only turns full lime when the
  // copy actually landed, then back to dim.
  const [coinCopied, setCoinCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );
  if (!coin) {
    return <p className="xia-empty-state font-mono text-sm text-[#93a5bd]">No inscription coin selected.</p>;
  }
  const unspent = coin.spentHeight === null;
  // Last Owner always shows the real xch address value: the
  // latest holder of this coin (the deployer on the unminted
  // template, where no coin exists yet). Deployer stays fixed.
  const ownerAddress = coin.isMine ? walletAddress || coin.ownerAddress : coin.ownerAddress;
  // Clickable values go to Spacescan, plain text color, never
  // lime and never underlined. The unminted template shows the
  // token deploy id as Coin ID (copyable), but it is not a coin
  // yet, so Coin ID / Last Puzzle stay plain text, no Spacescan.
  const realCoin = /^0x[0-9a-fA-F]{64}$/.test(coin.coinId);
  const isTemplate = coin.id === 0;
  const puzzleAddress =
    realCoin && !isTemplate ? puzzleHashToAddress(coin.puzzleHash) : null;
  const linkCls =
    "text-[#e8eef5] no-underline outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#d9e96f]";
  const spacescanLink = (href: string, label: string, ariaLabel: string) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={ariaLabel}
      className={linkCls}
    >
      {label}
    </a>
  );
  const copyCoinId = async () => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(coin.coinId);
      copied = true;
    } catch {
      const area = document.createElement("textarea");
      area.value = coin.coinId;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
      area.remove();
    }
    if (!copied) return;
    setCoinCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCoinCopied(false);
      copyTimerRef.current = null;
    }, 2000);
  };
  // 14 rows in the same fixed popup box: Block Deployed sits
  // right under Coin ID, and Mint Price / Max Per Wallet sit
  // before Minted / Supply. The rows stretch to fill the box
  // (theme.css), so the two extra rows only tighten the
  // spacing — the box never grows.
  const rows: [string, ReactNode][] = [
    [
      "Coin ID",
      <span key="coin-id" className="flex items-center justify-end gap-1">
        {realCoin && !isTemplate ? (
          spacescanLink(
            `https://www.spacescan.io/coin/${coin.coinId}`,
            trunc(coin.coinId, 22),
            `Coin ${trunc(coin.coinId, 22)} on Spacescan`,
          )
        ) : (
          <span>{trunc(coin.coinId, 22)}</span>
        )}
        <button
          type="button"
          disabled={!realCoin}
          className={`flex h-6 min-h-0 w-6 shrink-0 items-center justify-center bg-transparent outline-none transition-colors [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:outline-none active:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
            coinCopied ? "text-[#d9e96f]" : "text-[#93a5bd]"
          }`}
          aria-label={coinCopied ? "Coin ID copied" : "Copy coin ID"}
          title={coinCopied ? "Copied" : "Copy"}
          aria-live="polite"
          onClick={() => void copyCoinId()}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="9" y="9" width="12" height="12" rx="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </svg>
        </button>
      </span>,
    ],
    [
      "Block Deployed",
      token && token.createdHeight > 0
        ? spacescanLink(
            `https://www.spacescan.io/block/${token.createdHeight}`,
            fmtInt(token.createdHeight),
            `Block deployed ${fmtInt(token.createdHeight)} on Spacescan`,
          )
        : "—",
    ],
    ["Ticker / Amount", `${fmtInt(coin.amount)} ${coin.ticker}`],
    ["Coin Value", "1 mojo"],
    ["Deployer", token ? <AddressLink address={token.deployerAddress} label={trunc(token.deployerAddress,22)} /> : "—"],
    [
      "Last Owner",
<AddressLink address={ownerAddress} label={trunc(ownerAddress,22)} />,
    ],
    [
      "Last Puzzle",
      puzzleAddress
        ? spacescanLink(
            `https://www.spacescan.io/address/${puzzleAddress}`,
            trunc(coin.puzzleHash, 22),
            `Last puzzle ${trunc(coin.puzzleHash, 22)} on Spacescan`,
          )
        : trunc(coin.puzzleHash, 22),
    ],
    ["Parent Coin", coin.parentCoinId ? trunc(coin.parentCoinId, 22) : "null (mint)"],
    [
      "Created Height",
      coin.createdHeight > 0
        ? spacescanLink(
            `https://www.spacescan.io/block/${coin.createdHeight}`,
            fmtInt(coin.createdHeight),
            `Created height ${fmtInt(coin.createdHeight)} on Spacescan`,
          )
        : fmtInt(coin.createdHeight),
    ],
    [
      "Spent Height",
      unspent ? (
        <span className="font-bold text-[#d9e96f]">null</span>
      ) : (
        <span className="font-bold text-[#d9e96f]">{fmtInt(coin.spentHeight ?? 0)}</span>
      ),
    ],
    ["Lineage Depth", String(coin.lineageDepth)],
    ["Mint Price", token ? fmtMintPrice(token.mintPriceMojos) : "—"],
    [
      "Max Per Wallet",
      token
        ? token.maxPerWallet === 0
          ? "Unlimited"
          : `${fmtInt(token.maxPerWallet)} lots`
        : "—",
    ],
    [
      "Minted / Supply",
      token ? `${fmtInt(token.mintedUnits)} / ${fmtInt(token.maxSupply)}` : "—",
    ],
  ];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex items-center justify-between gap-3">
        <span className="min-w-0 truncate font-mono text-xl font-bold text-[#e8eef5]">
          {tokenName ?? coin.ticker}
        </span>
        <span
          className="shrink-0 border border-[#d9e96f] px-2 py-0.5 font-mono text-[11px] font-bold text-[#d9e96f]"
        >
          {unspent ? "Unspent" : "Spent"}
        </span>
      </div>
      <dl className="xia-inspector-rows font-mono text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between gap-3 border-b border-[#1d2c44]">
            <dt className="shrink-0 text-[#93a5bd]">{k}</dt>
            <dd className="break-all text-right text-[#e8eef5]">{v}</dd>
          </div>
        ))}
      </dl>
      {unspent && showNote && (
        <p className="mt-2 font-mono text-[11px] leading-relaxed text-[#93a5bd]">
          Live inscription. It can only move into one descendant with the same ticker and amount.
        </p>
      )}
    </div>
  );
}

// Market's compact inscription card: token name + Unspent badge,
// coin_id and amount / ticker only. The full inspector list lives
// in Explorer; "More details" -> Explorer opens the Explorer tab
// auto-focused on this token in Latest Tokens.
function InscriptionDetails({
  coin,
  tokenName,
  onExplorer,
}: {
  coin: Coin | undefined;
  tokenName?: string;
  onExplorer: (ticker: string) => void;
}) {
  // No coin (no token deployed yet): the same card at the same
  // size, every value "-", Explorer dim and unclickable — the
  // details box never shrinks to a lone line of text.
  const unspent = coin?.spentHeight === null;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <span className="min-w-0 truncate font-mono text-base font-bold text-[#e8eef5]">
          {coin ? (tokenName ?? coin.ticker) : "-"}
        </span>
        <span className="shrink-0 border border-[#d9e96f] px-2 py-0.5 font-mono text-[11px] font-bold text-[#d9e96f]">
          {coin ? (unspent ? "Unspent" : "Spent") : "-"}
        </span>
      </div>
      <dl className="font-mono text-xs">
        <div className="flex items-baseline justify-between gap-3 border-b border-[#1d2c44] py-1.5">
          <dt className="shrink-0 text-[#93a5bd]">coin_id</dt>
          <dd className="break-all text-right text-[#e8eef5]">
            {coin ? trunc(coin.coinId, 22) : "-"}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3 border-b border-[#1d2c44] py-1.5">
          <dt className="shrink-0 text-[#93a5bd]">Amount / ticker</dt>
          <dd className="break-all text-right text-[#e8eef5]">
            {coin ? `${fmtInt(coin.amount)} ${coin.ticker}` : "-"}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3 border-b border-[#1d2c44] py-1.5">
          <dt className="shrink-0 text-[#93a5bd]">More details</dt>
          <dd className="text-right">
            {coin ? (
              <button
                type="button"
                aria-label={`View ${coin.ticker} in Explorer Latest Tokens`}
                onClick={() => onExplorer(coin.ticker)}
                className="-my-1.5 min-h-0 px-1 py-1.5 font-mono text-xs font-bold text-[#d9e96f] outline-none [-webkit-tap-highlight-color:transparent]"
              >
                Explorer
              </button>
            ) : (
              <span className="-my-1.5 block px-1 py-1.5 font-mono text-xs font-bold text-[#93a5bd]">
                Explorer
              </span>
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}

const LOADING_SUBS = [
  "Indexing inscription coins",
  "Loading wallet data",
  "Checking unspent lots",
  "Syncing market offers",
];

// Header logo and loading/status logo are deliberately separate
// components with duplicated markup: editing the header logo must
// never change loading / NOT FOUND / LOAD FAILED, and vice versa.
// Both currently use the same alignment: brace glyphs sit
// ~0.075em lower than cap letters in mono fonts (measured ink
// centers), so the braces shift up and the X shifts back down —
// X stays on the XIA title baseline/center, braces center on X.
function HeaderBrand() {
  // The header sits inside .xia-shell, where the global
  // no-overlap rule gives every span overflow:hidden. Brace
  // glyphs are taller than the leading-none line box, so they
  // were clipped top and bottom in the header while loading
  // (outside .xia-shell) rendered fine. overflow-visible on
  // these header spans makes the header logo match loading.
  return (
    <div className="flex items-center gap-2">
      <span className="inline-block -translate-y-[0.075em] overflow-visible font-mono text-3xl font-bold leading-none text-[#d9e96f]">
        {"{"}
        <span className="inline-block translate-y-[0.075em] overflow-visible">X</span>
        {"}"}
      </span>
      <span className="overflow-visible font-mono text-3xl font-bold leading-none text-[#e8eef5]">XIA</span>
    </div>
  );
}

// Exact copy of the static NOT FOUND logo in public/404.html
// (.brand / .logo / .logo .x / .title): same font stack, 36px,
// weight 700, line-height 1, gap 8px, and the same transforms.
// In 404.html .logo is an inline span, so its translateY does
// not apply and the braces stay on the title baseline while
// only the inner X (inline-block) shifts down .075em. Keep this
// markup identical to 404.html; do not "fix" it with Tailwind
// translate utilities, which made Loading render differently.
function LoadingBrand() {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        fontFamily:
          'ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono","Courier New",monospace',
        fontSize: 36,
        fontWeight: 700,
        lineHeight: 1,
      }}
    >
      <span style={{ color: "#d9e96f", transform: "translateY(-.075em)" }}>
        {"{"}
        <span style={{ display: "inline-block", transform: "translateY(.075em)" }}>X</span>
        {"}"}
      </span>
      <span style={{ color: "#e8eef5" }}>XIA</span>
    </div>
  );
}

// One shared shell for Loading, Failed, and 404: the large
// {X} XIA brand, the message slot, and the action slot always
// keep the exact same size and position. The button is centered
// over the loading-bar slot without changing the block height,
// so the logo/title never move between these screens.
function StatusScreen({
  message,
  action,
  status,
}: {
  message: ReactNode;
  action: ReactNode;
  status?: string;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-[#000000] text-[#e8eef5]">
      <main className="flex flex-1 flex-col items-center justify-center px-6 pb-safe pt-safe text-center">
        <div className="xia-splash-in flex flex-col items-center">
          {/* Full one line centered as a whole:
              {X} XIA | STATUS */}
          {/* Loading (no status) renders the logo unscaled,
              exactly like static 404.html. Only the wider
              status line scales down to fit small screens. */}
          <h1
            className={`flex origin-center items-center justify-center ${
              status ? "scale-[min(1,calc((100vw-1.5rem)/372px))]" : ""
            }`}
          >
            <LoadingBrand />
            {status ? (
              <span className="ml-3 flex items-center gap-3 whitespace-nowrap">
                <span aria-hidden="true" className="font-mono text-[21.6px] font-bold leading-none text-[#34445e]">|</span>
                <span className="font-mono text-[21.6px] font-bold leading-none text-[#d9e96f]">{status}</span>
              </span>
            ) : null}
          </h1>
          <div
            className="mt-10 flex h-5 items-center justify-center"
            role="status"
            aria-live="polite"
          >
            {message}
          </div>
          <div className="relative mt-4 h-1.5 w-[min(20rem,80vw)]">
            {action}
          </div>
        </div>
      </main>
    </div>
  );
}

const statusMessageCls = "font-mono text-sm text-[#d9e96f]";
const statusBtnCls = `${limeBtn} absolute left-1/2 top-1/2 flex h-9 w-32 -translate-x-1/2 -translate-y-1/2 items-center justify-center px-0 py-0`;

function SplashScreen({ progress }: { progress: number }) {
  // The label follows the bar forward only — it never cycles back
  // to the first step, and the bar never resets to a short line.
  const subIndex = Math.min(
    LOADING_SUBS.length - 1,
    Math.floor(progress / (100 / LOADING_SUBS.length)),
  );
  const sub = LOADING_SUBS[subIndex] ?? LOADING_SUBS[0];
  return (
    <StatusScreen
      message={
        <p key={sub} className={`xia-sub-in ${statusMessageCls}`}>
          {sub}
          <span aria-hidden="true" className="animate-pulse">
            …
          </span>
        </p>
      }
      action={
        <div
          className="h-full w-full overflow-hidden rounded-full bg-[#263650]"
          role="progressbar"
          aria-label="Loading XIA"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress)}
        >
          <div
            className="h-full rounded-full bg-[#d9e96f] transition-[width] duration-100 ease-linear motion-reduce:transition-none"
            style={{ width: `${progress}%` }}
          />
        </div>
      }
    />
  );
}

export function App() {
  const queryClient = useQueryClient();
  const state = useQuery({
    queryKey: ["state"],
    queryFn: () => api.getState({}),
    refetchInterval: 10_000,
  });

  // First-loading splash: the bar fills ONCE, smooth left to right,
  // and never resets or repeats. While data is still loading it
  // eases toward 90% and slows down there — it can only reach
  // 100% when the data is actually ready. Full bar = loading done:
  // it holds full for a beat, then the app enters. A minimum
  // 3s fill keeps it readable even when data arrives fast; a slow
  // load just stretches the same single fill, never a second loop.
  const [splashProgress, setSplashProgress] = useState(0);
  const [splashDone, setSplashDone] = useState(false);
  const showSplash = !state.error && !splashDone;
  const splashStartRef = useRef<number | null>(null);
  const splashReadyAtRef = useRef<number | null>(null);
  const splashProgressAtReadyRef = useRef(0);
  const splashProgressRef = useRef(0);
  const statePending = state.isPending;
  useEffect(() => {
    if (!showSplash) return;
    const MIN_FILL_MS = 3000;
    const FINISH_MS = 600;
    const FULL_HOLD_MS = 300;
    if (splashStartRef.current === null) {
      splashStartRef.current = performance.now();
    }
    const tick = () => {
      const now = performance.now();
      const start = splashStartRef.current ?? now;
      const elapsed = now - start;
      let next: number;
      if (statePending) {
        // Still loading: approach 90% asymptotically, never full,
        // never backwards.
        next = 90 * (1 - Math.exp(-elapsed / 1600));
      } else {
        if (splashReadyAtRef.current === null) {
          splashReadyAtRef.current = now;
          splashProgressAtReadyRef.current = splashProgressRef.current;
        }
        const readyAt = splashReadyAtRef.current;
        const finishAt = Math.max(start + MIN_FILL_MS, readyAt + FINISH_MS);
        if (now >= finishAt + FULL_HOLD_MS) {
          splashProgressRef.current = 100;
          setSplashProgress(100);
          setSplashDone(true);
          return;
        }
        const t = Math.min(1, Math.max(0, (now - readyAt) / (finishAt - readyAt)));
        next =
          splashProgressAtReadyRef.current +
          (100 - splashProgressAtReadyRef.current) * t;
      }
      // Monotonic: the line only ever grows.
      next = Math.min(100, Math.max(splashProgressRef.current, next));
      splashProgressRef.current = next;
      setSplashProgress(next);
    };
    tick();
    const interval = setInterval(tick, 50);
    return () => clearInterval(interval);
  }, [showSplash, statePending]);

  const [view, setView] = useState<View>(INITIAL_ROUTE.view);
  const [notFound, setNotFound] = useState(INITIAL_ROUTE.notFound);
  // Route params carried in the URL: the token slug a deep link
  // named (until its token loads and the slug is recomputed from
  // chain data) and the wallet/activity address a deep link named.
  const [routeSlug, setRouteSlug] = useState<string | null>(
    INITIAL_ROUTE.tokenSlug,
  );
  const [routeAddress, setRouteAddress] = useState<string | null>(
    INITIAL_ROUTE.address,
  );
  // Wallet route address: /wallet/user/{address}. Derive it
  // from the pathname too, so a
  // direct load can never fall back to the locked screen.
  // Own wallet = the connected vault address only. Plain
  // /wallet while disconnected is the locked Wallet tab.
  // /wallet/user/{connected} is the own wallet (Send XCH
  // shown, Wallet tab selected); any other
  // /wallet/user/{address} is a public visit: read-only,
  // no Send, Wallet tab not selected.
  const pathnameRoute =
    typeof window === "undefined"
      ? INITIAL_ROUTE
      : parseRoute(window.location.pathname, window.location.search);
  const publicRouteAddress =
    routeAddress ??
    (view === "wallet" && pathnameRoute.view === "wallet"
      ? pathnameRoute.address
      : null);
  // Header top-right wallet button: Connect Wallet ⇄ Disconnect.
  // The box is locked to one size in both states, so the header
  // never shifts when the label changes. There is no saved wallet
  // connection: every load starts disconnected, and Wallet and
  // Activity stay in their locked state until Connect Wallet is
  // tapped. Disconnecting locks them again. Other tabs and the
  // indexer are unaffected.
  // Real Chia Cloud Vault connection, OAuth only. Clicking
  // Connect Wallet goes straight to the Chia Cloud authorize
  // page (PKCE) — no wallet-select popup, no key form. Until an
  const [cloudAuth, setCloudAuth] = useState<CloudAuth | null>(null);
  const [vaults, setVaults] = useState<VaultSnap[]>([]);
  const [vaultCtx, setVaultCtx] = useState<VaultCtx | null>(null);
  const [vaultBalance, setVaultBalance] = useState(0);
  const [connectBusy, setConnectBusy] = useState(false);
  const walletConnected = vaultCtx !== null;
  const ownWalletAddress = vaultCtx?.address ?? null;
  const isOwnWallet =
    view === "wallet" &&
    (publicRouteAddress === null ||
      publicRouteAddress === ownWalletAddress);
  const refreshBalance = async (ctx: VaultCtx) => {
    try {
      setVaultBalance(await vaultBalanceMojos(ctx.ph));
    } catch {
      // Keep last known balance; next poll retries.
    }
  };
  const adoptVault = async (auth: CloudAuth, snap: VaultSnap) => {
    const ctx = await discoverSingleton(auth, makeVaultCtx(snap));
    setVaultCtx(ctx);
    await refreshBalance(ctx);
    return ctx;
  };
  const connectWithAuth = async (auth: CloudAuth) => {
    setConnectBusy(true);
    try {
      const list = await loadVaults(auth);
      setVaults(list);
      const first = list.find((v) => v.addressIndex === 0) ?? list[0];
      if (!first) throw new Error("No vault found for this account.");
      if (first.addressIndex !== 0)
        throw new Error(
          "Only non-default vault addresses found — spending needs a separate vault wallet (default address).",
        );
      await adoptVault(auth, first);
      setCloudAuth(auth);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      throw e;
    } finally {
      setConnectBusy(false);
    }
  };
  const onConnectClick = () => {
    if (walletConnected) {
      if (cloudAuth) void revokeOAuth(cloudAuth);
      setVaultCtx(null);
      setCloudAuth(null);
      setVaults([]);
      setVaultBalance(0);
      return;
    }
    if (!oauthClientId()) return;
    const popup = window.open(
      "about:blank",
      "xia-chia-cloud-oauth",
      "popup,width=520,height=760",
    );
    if (!popup) {
      setError("Allow popups for XIA, then tap Connect Wallet again.");
      return;
    }
    setConnectBusy(true);
    void startOAuth()
      .then((url) => {
        popup.location.href = url;
        popup.focus();
      })
      .catch((e: unknown) => {
        popup.close();
        setConnectBusy(false);
        setError(e instanceof Error ? e.message : String(e));
      });
  };
  // OAuth callback (/oauth/callback?code=…&state=…) on load, or
  // reconnect this tab session's stored OAuth tokens. Also drop
  // any leftover test credential from the old connect form.
  useEffect(() => {
    try {
      window.localStorage.removeItem("xia.cloudApiKey.v1");
    } catch {
      /* ignore */
    }
    const onOAuthMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; auth?: CloudAuth; error?: string };
      if (data?.type !== "xia-oauth") return;
      setConnectBusy(false);
      if (data.auth) void connectWithAuth(data.auth).catch(() => undefined);
      else if (data.error) setError(data.error);
    };
    window.addEventListener("message", onOAuthMessage);
    void finishOAuthFromUrl()
      .then((auth) => {
        if (auth && window.opener && !window.opener.closed) {
          window.opener.postMessage({ type: "xia-oauth", auth }, window.location.origin);
          window.close();
          return undefined;
        }
        if (auth) return connectWithAuth(auth);
        const stored = oauthClientId() ? storedOAuth() : null;
        if (stored) return connectWithAuth(stored);
        return undefined;
      })
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e);
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(
            { type: "xia-oauth", error: message },
            window.location.origin,
          );
          window.close();
          return;
        }
        setError(message);
      });
    return () => window.removeEventListener("message", onOAuthMessage);
    // Once on load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Balance poll while connected.
  useEffect(() => {
    if (!vaultCtx) return;
    const timer = window.setInterval(() => void refreshBalance(vaultCtx), 20_000);
    return () => window.clearInterval(timer);
    // refreshBalance reads setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultCtx]);
  // Live XCH price for the Explorer stat, refreshed every minute
  // in the background on every tab, so it is already current when
  // Explorer opens and blinks lime when the price changes.
  const chiaPrice = useQuery({
    queryKey: ["chia-price"],
    queryFn: () => api.getChiaPrice({}),
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
  // Footer gas estimate (Coinset fee estimate through the server
  // action), refreshed every minute on every tab.
  const feeEstimate = useQuery({
    queryKey: ["fee-estimate"],
    queryFn: () => api.getFeeEstimate({}),
    staleTime: 15_000,
    refetchInterval: 15_000,
  });
  useEffect(() => { setFeeMojos(feeEstimate.data?.feeMojos); }, [feeEstimate.data?.feeMojos]);
  // Footer Indexing... pulse: a new block or a gas fee change
  // flips the footer to Indexing... with a blinking dot for a
  // short beat, then it settles back to Indexed (a pending
  // action keeps it there the whole time — see footer below).
  // Only the dot blinks; the text stays steady.
  const [indexingPulse, setIndexingPulse] = useState(false);
  const indexingPulseTimerRef = useRef<number | null>(null);
  const pulseIndexing = () => {
    setIndexingPulse(true);
    if (indexingPulseTimerRef.current !== null) {
      window.clearTimeout(indexingPulseTimerRef.current);
    }
    indexingPulseTimerRef.current = window.setTimeout(() => {
      indexingPulseTimerRef.current = null;
      setIndexingPulse(false);
    }, 2000);
  };
  // Gas fee change pulses Indexing...; the first estimate seen
  // is not a change, and a missing estimate never pulses.
  const prevFeeRef = useRef<number | null>(null);
  useEffect(() => {
    const fee = feeEstimate.data?.feeMojos;
    if (typeof fee !== "number") return;
    const prev = prevFeeRef.current;
    prevFeeRef.current = fee;
    if (prev === null || fee === prev) return;
    pulseIndexing();
    // pulseIndexing reads setters/refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feeEstimate.data?.feeMojos]);
  // Real header hash + timestamp for the Explorer blocks, from
  // Coinset through the server action, refreshed in the
  // background on every tab as the peak moves. Heights are the
  // latest 50 real Chia blocks, continuous from the peak — not
  // only blocks with inscriptions — plus the older XIA activity
  // heights, so transaction dates keep their real block times.
  const explorerBlockHeights = (() => {
    const d = state.data;
    if (!d || d.height <= 0) return [] as number[];
    const heights = new Set<number>(
      Array.from({ length: 50 }, (_, i) => d.height - i).filter(
        (h) => h > 0,
      ),
    );
    for (const coin of d.coins) {
      heights.add(coin.createdHeight);
      if (coin.spentHeight !== null) heights.add(coin.spentHeight);
    }
    for (const offer of d.offers) {
      heights.add(offer.createdHeight);
      if (offer.filledHeight !== null) heights.add(offer.filledHeight);
      if (offer.cancelledHeight !== null) heights.add(offer.cancelledHeight);
    }
    for (const token of d.tokens) heights.add(token.createdHeight);
    for (const event of d.events) heights.add(event.height);
    return [...heights]
      .filter((h) => h > 0)
      .sort((a, b) => b - a)
      .slice(0, 100);
  })();
  const blockRecords = useQuery({
    queryKey: ["block-records", explorerBlockHeights.join(",")],
    queryFn: () => api.getBlockRecords({ heights: explorerBlockHeights }),
    enabled: explorerBlockHeights.length > 0,
    staleTime: 0,
    refetchInterval: 10_000,
  });
  // Latest Block section: when the peak moves, only the new top
  // row animates in (growing open, pushing the rows below down);
  // no value in the section blinks. The first height seen is not
  // animated — it was already there.
  const peakHeight = state.data?.height ?? 0;
  const prevPeakRef = useRef(0);
  const [newBlockHeight, setNewBlockHeight] = useState(0);
  useEffect(() => {
    if (peakHeight <= 0) return;
    const prev = prevPeakRef.current;
    prevPeakRef.current = peakHeight;
    if (prev === 0 || peakHeight <= prev) return;
    // A new block appeared: footer shows blinking Indexing...
    pulseIndexing();
    setNewBlockHeight(peakHeight);
    const timer = setTimeout(() => setNewBlockHeight(0), 700);
    return () => clearTimeout(timer);
  }, [peakHeight]);
  const [marketSearch, setMarketSearch] = useState("");
  const [selectedTicker, setSelectedTicker] = useState(INITIAL_ROUTE.ticker ?? "");
  const [selectedCoinId, setSelectedCoinId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  // Deploy form
  const [deployTicker, setDeployTicker] = useState("");
  const [deployName, setDeployName] = useState("");
  const [deployMaxSupply, setDeployMaxSupply] = useState("");
  const [deployLot, setDeployLot] = useState("");
  // Registry v4 deploy params: mint price in XCH (0 = free) and
  // max lots per wallet (0 = unlimited). Both start empty = 0.
  const [deployMintPrice, setDeployMintPrice] = useState("");
  const [deployMaxPerWallet, setDeployMaxPerWallet] = useState("");
  // Empty/invalid deploy boxes shake a little; the button stays "Deploy Ticker".
  const [deployShake, setDeployShake] = useState<DeployField[]>([]);
  const clearDeployShake = (field: DeployField) =>
    setDeployShake((prev) => prev.filter((f) => f !== field));
  const deployShakeCls = (field: DeployField) =>
    deployShake.includes(field) ? " xia-shake" : "";
  // Deploy status lives inside the deploy button, never in the top banner.
  const [deployPhase, setDeployPhase] = useState<
    "idle" | "deploying" | "confirm" | "mempool" | "view" | "rejected"
  >("idle");
  // Mint status lives inside the clicked mint button, same as deploy:
  // Mint TICKER → Confirm in Wallet... → Minting in Mempool... →
  // View on Explorer → back to Mint TICKER (Minting Rejected
  // after the View window if it fails).
  const [mintFlow, setMintFlow] = useState<{
    ticker: string;
    phase: "confirm" | "mempool" | "view" | "rejected";
  } | null>(null);
  // Bulk mint quantity per ticker, in lots (same bundle). Each
  // Mint card keeps its own input; empty/invalid shows the
  // validation line under it and the Mint button stays disabled.
  const [mintQty, setMintQty] = useState<Record<string, string>>({});
  const mintQtyText = (ticker: string) => mintQty[ticker] ?? "1";
  // Quantity check shared by the Mint card display and submit:
  // whole lots 1-100, never over the lots left or the token's
  // max per wallet (0 = unlimited).
  const mintQtyCheck = (token: Token) => {
    const text = mintQtyText(token.ticker).trim();
    const entered = /^\d+$/.test(text) ? Number(text) : NaN;
    const lotsLeft = Math.max(0, token.maxLots - token.mintedLots);
    const record = state.data?.registry?.state.find(
      (r) => r.ticker === token.ticker,
    );
    const already = Number(
      record?.counts.find((c) => c[0] === vaultCtx?.delegatePh)?.[1] ?? 0,
    );
    const remainingMax =
      token.maxPerWallet > 0
        ? Math.max(0, token.maxPerWallet - already)
        : 100;
    const maxQuantity = Math.min(100, lotsLeft, remainingMax);
    let error = "";
    let displayError = "";
    if (!Number.isInteger(entered) || entered < 1) {
      error = "Quantity 1–100 whole lots.";
      displayError = error;
    } else if (maxQuantity < 1) {
      // Cap reached: disable minting without a subtext line.
      error = "Quantity unavailable.";
    }
    const quantity =
      Number.isInteger(entered) && entered >= 1
        ? Math.min(entered, maxQuantity)
        : 0;
    return { quantity, lotsLeft, maxQuantity, error, displayError };
  };
  // Mint JSON preview fields: quantity from that ticker's Mint
  // card input, mint price from the deploy form, total = qty x
  // price (trimmed, full mojo precision).
  const mintJsonFields = (tickerText: string, priceText: string) => {
    const qtyText = mintQtyText(tickerText.trim().toUpperCase()).trim();
    const quantity = /^\d+$/.test(qtyText) ? Number(qtyText) : 1;
    const mintPrice = priceText.trim() || "0";
    const price = Number(mintPrice);
    const totalMojos = Number.isFinite(price)
      ? Math.round(price * MOJOS_PER_XCH) * quantity
      : 0;
    return {
      quantity: String(quantity),
      mintPrice,
      total: fmtXchTrim(totalMojos),
    };
  };
  // Market's Mint (ticker) button does not mint there: it opens
  // the Mint tab auto-focused on that token — its card is framed
  // lime (.xia-mint-focused), scrolled to center, and its Mint
  // button takes DOM focus. Cleared when a nav tab is tapped, so
  // coming back to Mint later does not refocus the old token.
  const [mintFocusTicker, setMintFocusTicker] = useState<string | null>(
    INITIAL_ROUTE.mintToken ? INITIAL_ROUTE.ticker : null,
  );
  const mintBtnRefs = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    if (view !== "mint" || !mintFocusTicker) return;
    const el = mintBtnRefs.current.get(mintFocusTicker);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
  }, [view, mintFocusTicker]);
  // Mint card's top-right Explorer text opens the Explorer tab
  // auto-focused on that token in Latest Tokens — its row is
  // framed lime (.xia-explorer-focused), scrolled to center, and
  // takes DOM focus. Cleared when a nav tab is tapped, so coming
  // back to Explorer later does not refocus the old token.
  const [explorerFocusTicker, setExplorerFocusTicker] = useState<string | null>(
    INITIAL_ROUTE.explorerKind === "tokens" ? INITIAL_ROUTE.ticker : null,
  );
  const explorerTokenRefs = useRef(new Map<string, HTMLDivElement>());
  useEffect(() => {
    if (view !== "explorer" || !explorerFocusTicker) return;
    const el = explorerTokenRefs.current.get(explorerFocusTicker);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
  }, [view, explorerFocusTicker]);
  // Status JSON in the Json box: status, block, explorer only.
  // Persisted so a refresh during Processing Mempool keeps it.
  const [deployStatus, setDeployStatus] = useState<{
    status: string;
    block: number | null;
    tx: string | null;
  }>(() =>
    readStored(DEPLOY_STATUS_KEY, {
      status: "Waiting",
      block: null,
      tx: null,
    }),
  );
  useEffect(() => {
    writeStored(DEPLOY_STATUS_KEY, deployStatus);
  }, [deployStatus]);
  const jsonBoxRef = useRef<HTMLDivElement>(null);
  // Bring the status JSON into view inside the scrollable Json box.
  useEffect(() => {
    if (!deployStatus.status.endsWith("Successful") && deployStatus.status !== "Deploy Rejected") {
      return;
    }
    const el = jsonBoxRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [deployStatus.status]);
  // Wallet forms
  // Transfer and Burn flip the lot's own card over — Transfer to
  // its address form, Burn to its confirm face. Buying and
  // selling live only in Trade — the wallet card's Trade button goes
  // there instead of duplicating Create Offer here.
  // `open` false keeps the form on the card back while it flips back.
  const [walletAction, setWalletAction] = useState<{
    coinId: number;
    open: boolean;
    kind: "transfer" | "burn";
  } | null>(null);
  const closeWalletAction = (coinId: number) =>
    setWalletAction((prev) =>
      prev && prev.coinId === coinId ? { ...prev, open: false } : prev,
    );
  const [transferTo, setTransferTo] = useState("");
  const [sendTo, setSendTo] = useState("");
  const [sendAmount, setSendAmount] = useState("1.0");
  const [sendAllSelected, setSendAllSelected] = useState(false);
  // Wallet status lives inside each button, never in the top banner.
  // Empty/invalid boxes shake a little; the button keeps its idle label.
  const [sendPhase, setSendPhase] = useState<
    "idle" | "confirm" | "sending" | "view" | "rejected"
  >("idle");
  const [sendShake, setSendShake] = useState<("address" | "amount")[]>([]);
  const [transferPhase, setTransferPhase] = useState<
    "idle" | "confirm" | "processing" | "view" | "rejected"
  >("idle");
  const [transferShake, setTransferShake] = useState(false);
  const [burnPhase, setBurnPhase] = useState<
    "idle" | "confirm" | "burning" | "view" | "rejected"
  >("idle");
  const [lotSearch, setLotSearch] = useState("");
  const [walletLotTab, setWalletLotTab] = useState<"owned" | "deployed">("owned");

  // Trade: pair selector centered popup, the order selected into the
  // Buy box, and the lot/price in the Sell box. Sell price null means
  // untouched, so it follows the floor; status lives in each button.
  const [tradeMenuOpen, setTradeMenuOpen] = useState(INITIAL_ROUTE.tradeSelect);
  const [tradeTokenSearch, setTradeTokenSearch] = useState("");
  // Sell lot popup (Select Lot), same centered popup as Select Token
  // but with no search bar.
  const [tradeLotMenuOpen, setTradeLotMenuOpen] = useState(false);
  // Buy Instant Select Lot popup and Sell Bids Select Bid popup,
  // same centered popup as Sell Select Lot.
  const [tradeBuyLotMenuOpen, setTradeBuyLotMenuOpen] = useState(false);
  const [tradeBidMenuOpen, setTradeBidMenuOpen] = useState(false);
  const [tradeBuyMode, setTradeBuyMode] = useState<"instant" | "bids">("instant");
  const [tradeSellMode, setTradeSellMode] = useState<"instant" | "bids">("instant");
  const [tradeBidPrice, setTradeBidPrice] = useState("");
  const [tradeBidShake, setTradeBidShake] = useState(false);
  const [tradeSelectedBidId, setTradeSelectedBidId] = useState<number | null>(null);
  // Buy box Offer copy: the copy icon stays a copy icon and only
  // turns full lime for the offer just copied, then back to dim.
  const [tradeCopiedOfferId, setTradeCopiedOfferId] = useState<number | null>(null);
  const tradeCopyTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (tradeCopyTimerRef.current !== null) {
        window.clearTimeout(tradeCopyTimerRef.current);
      }
    },
    [],
  );
  // Token / lot popups: Escape closes them and the page behind stays
  // still while their own card list scrolls.
  useEffect(() => {
    if (!tradeMenuOpen && !tradeLotMenuOpen && !tradeBuyLotMenuOpen && !tradeBidMenuOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setTradeMenuOpen(false);
        setTradeLotMenuOpen(false);
        setTradeBuyLotMenuOpen(false);
        setTradeBidMenuOpen(false);
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [tradeMenuOpen, tradeLotMenuOpen, tradeBuyLotMenuOpen, tradeBidMenuOpen]);
  const [tradeBuyOfferId, setTradeBuyOfferId] = useState<number | null>(null);
  // Order book price levels expanded to show each offer at that
  // price, keyed by `${ticker}:${price}`. Only levels with more
  // than one offer can expand; a single offer has no arrow.
  const [tradeExpandedPrices, setTradeExpandedPrices] = useState<string[]>([]);
  const [tradeSellCoinId, setTradeSellCoinId] = useState<number | null>(null);
  const [tradeSellPrice, setTradeSellPrice] = useState<string | null>(null);
  const [tradeSellShake, setTradeSellShake] = useState(false);
  const [tradeBuyPhase, setTradeBuyPhase] = useState<
    "idle" | "confirm" | "processing" | "view" | "rejected"
  >("idle");
  const [tradeSellPhase, setTradeSellPhase] = useState<
    "idle" | "confirm" | "processing" | "view" | "rejected"
  >("idle");
  // Offer being cancelled: its X icon spins from the tap (confirm
  // in wallet, processing) until the row is gone on success, or
  // back to the idle X if rejected. No checkmark state.
  const [tradeCancelId, setTradeCancelId] = useState<number | null>(null);
  const [tradeBidPhase, setTradeBidPhase] = useState<
    "idle" | "confirm" | "processing" | "view" | "rejected"
  >("idle");
  const [tradeAcceptPhase, setTradeAcceptPhase] = useState<
    "idle" | "confirm" | "processing" | "view" | "rejected"
  >("idle");
  // Bid being cancelled: its X spins like a listed offer X.
  const [tradeCancelBidId, setTradeCancelBidId] = useState<number | null>(null);
  const [tradeBuyError, setTradeBuyError] = useState("");
  const [tradeSellError, setTradeSellError] = useState("");

  // Explorer + activity. A Latest Tokens ticker opens its
  // inscription inspector in a centered popup.
  const [explorerSearch, setExplorerSearch] = useState("");
  const [explorerTokenPopupTicker, setExplorerTokenPopupTicker] =
    useState<string | null>(
      INITIAL_ROUTE.explorerPopup ? INITIAL_ROUTE.ticker : null,
    );
  // Pending row focused in Explorer Latest Transactions after
  // tapping a button's View on Explorer state.
  const [explorerFocusTxId, setExplorerFocusTxId] = useState<string | null>(null);
  const explorerTxRefs = useRef(new Map<string, HTMLDivElement>());
  // Pending row focused in Trade History after tapping a Trade
  // Buy/Sell button's View on History state.
  const [tradeFocusTxId, setTradeFocusTxId] = useState<string | null>(null);
  const tradeHistoryRefs = useRef(new Map<string, HTMLDivElement>());
  // Pending row focused in Activity after tapping Wallet Send's
  // View on Activity state.
  const [activityFocusTxId, setActivityFocusTxId] = useState<string | null>(null);
  const activityTxRefs = useRef(new Map<string, HTMLDivElement>());
  const [activityFilter, setActivityFilter] = useState<string>(INITIAL_ROUTE.activityFilter);
  type RowSel={key:string;slug:string|null;type:string|null;status:string|null;date:string|null;block?:number|null};
  const initialSel=(kind:string):RowSel|null=>INITIAL_ROUTE.tokenSlug||INITIAL_ROUTE.block?{key:`${kind}:${INITIAL_ROUTE.tokenSlug??INITIAL_ROUTE.block}:${INITIAL_ROUTE.queryType??""}:${INITIAL_ROUTE.queryStatus??""}:${INITIAL_ROUTE.queryDate??""}`,slug:INITIAL_ROUTE.tokenSlug,type:INITIAL_ROUTE.queryType,status:INITIAL_ROUTE.queryStatus,date:INITIAL_ROUTE.queryDate,block:INITIAL_ROUTE.block}:null;
  const [tradeHistorySel,setTradeHistorySel]=useState<RowSel|null>(INITIAL_ROUTE.tradeHistory?initialSel("history"):null);
  const [explorerSel,setExplorerSel]=useState<(RowSel&{kind:string})|null>(INITIAL_ROUTE.explorerKind?{...(initialSel(INITIAL_ROUTE.explorerKind)??{key:INITIAL_ROUTE.explorerKind,slug:null,type:null,status:null,date:null}),kind:INITIAL_ROUTE.explorerKind}:null);
  const [activitySel,setActivitySel]=useState<RowSel|null>(INITIAL_ROUTE.activitySlug||INITIAL_ROUTE.queryType?{key:`activity:${INITIAL_ROUTE.activitySlug}:${INITIAL_ROUTE.queryType??""}`,slug:INITIAL_ROUTE.activitySlug,type:INITIAL_ROUTE.queryType,status:INITIAL_ROUTE.queryStatus,date:INITIAL_ROUTE.queryDate}:null);
  const [walletSel,setWalletSel]=useState<{slug:string;action:string|null}|null>(INITIAL_ROUTE.walletSlug?{slug:INITIAL_ROUTE.walletSlug,action:INITIAL_ROUTE.walletAction}:null);
  useEffect(()=>{if(view!=="wallet"||!walletSel?.action||walletAction?.open)return;const coin=(state.data?.coins??[]).find(c=>`${c.ticker}-${c.coinId.replace(/^0x/i,"")}`===walletSel.slug);if(coin&&(walletSel.action==="transfer"||walletSel.action==="burn"))setWalletAction({coinId:coin.id,open:true,kind:walletSel.action});},[view,walletSel,state.data]);

  // Explorer inspector popup: Escape closes it and the page behind
  // stays still while the popup content scrolls inside itself.
  useEffect(() => {
    if (!explorerTokenPopupTicker) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {setExplorerTokenPopupTicker(null);setExplorerSel(null);setExplorerFocusTicker(null);}
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [explorerTokenPopupTicker]);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });

  // ------------------------------------------------- PENDING MEMPOOL
  // One engine for every action button. Flows and pending rows
  // persist in localStorage, so moving tabs or refreshing during
  // Processing Mempool keeps the button state and the Pending
  // row in Explorer + Activity. See PendingTx above for the rule.
  const [pendingFlows, setPendingFlows] = useState<PendingFlow[]>(() =>
    readStored<PendingFlow[]>(PENDING_FLOWS_KEY, []).filter(
      (f) => f.stage !== "done",
    ),
  );
  const [pendingTxs, setPendingTxs] = useState<PendingTx[]>(() => {
    const flows = readStored<PendingFlow[]>(PENDING_FLOWS_KEY, []);
    return readStored<PendingTx[]>(PENDING_TXS_KEY, [])
      .map((row) =>
        row.status === "Pending" &&
        !flows.some((f) => f.pending.id === row.id) &&
        Date.now() - row.at > 6_000
          ? { ...row, status: "Failed" as const }
          : row,
      )
      .slice(0, 50);
  });
  useEffect(() => {
    writeStored(PENDING_FLOWS_KEY, pendingFlows);
  }, [pendingFlows]);
  useEffect(() => {
    writeStored(PENDING_TXS_KEY, pendingTxs);
  }, [pendingTxs]);
  // Live action runners by button key. Not persisted: after a
  // refresh the result is unknown and the row resolves Failed
  // once the View window ends, never a fake Success.
  const flowRunnersRef = useRef(
    new Map<
      string,
      (
        popup: Window | null,
      ) => Promise<{ height: number; txId?: string | null }>
    >(),
  );
  const flowPopupsRef = useRef(new Map<string, Window | null>());
  const flowStartedRef = useRef(new Set<string>());
  const pendingFlowsRef = useRef<PendingFlow[]>([]);
  const [engineTick, setEngineTick] = useState(0);
  const stageSeenRef = useRef(new Map<string, number>());
  useEffect(() => {
    pendingFlowsRef.current = pendingFlows;
  }, [pendingFlows]);
  const flowFor = (key: string) => pendingFlows.find((f) => f.key === key);

  // Mark a pending row shown once it has committed to the state
  // both Explorer Latest Transactions and Activity render from.
  // The button waits for this before View on Explorer, so the
  // row is always in both lists first — never timer-only.
  useEffect(() => {
    const unshown = pendingTxs.filter((row) => row.shownAt === null);
    if (unshown.length === 0) return;
    let raf2 = 0;
    const mark = () =>
      setPendingTxs((prev) =>
        prev.map((row) =>
          row.shownAt === null ? { ...row, shownAt: Date.now() } : row,
        ),
      );
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(mark);
    });
    const fallback = window.setTimeout(mark, 600);
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      window.clearTimeout(fallback);
    };
  }, [pendingTxs]);

  // Button phases and the deploy Status JSON follow the flows,
  // including flows restored after a refresh.
  useEffect(() => {
    const stageOf = (kind: PendingKind) =>
      pendingFlows.find((f) => f.kind === kind)?.stage;
    const deploy = pendingFlows.find((f) => f.kind === "deploy");
    setDeployPhase(
      deploy
        ? deploy.stage === "done"
          ? "idle"
          : deploy.stage
        : "idle",
    );
    if (deploy && deploy.stage !== "done" && deploy.stage !== "rejected") {
      const status =
        deploy.stage === "deploying"
          ? "Deploying Ticker"
          : deploy.stage === "confirm"
            ? "Confirm in Wallet"
            : "Processing Mempool";
      setDeployStatus((prev) =>
        prev.status === status && prev.block === null
          ? prev
          : { status, block: null, tx: null },
      );
    }
    const mint = pendingFlows.find((f) => f.kind === "mint");
    setMintFlow(
      mint && mint.stage !== "done"
        ? {
            ticker: mint.pending.ticker,
            phase:
              mint.stage === "deploying" ? "confirm" : mint.stage,
          }
        : null,
    );
    const walletPhase = (kind: PendingKind) => {
      const stage = stageOf(kind);
      return !stage || stage === "done"
        ? ("idle" as const)
        : stage === "deploying"
          ? ("confirm" as const)
          : stage === "mempool"
            ? ("processing" as const)
            : stage;
    };
    setTransferPhase(walletPhase("transfer"));
    setBurnPhase(
      (() => {
        const stage = stageOf("burn");
        return !stage || stage === "done"
          ? "idle"
          : stage === "mempool"
            ? "burning"
            : stage === "deploying"
              ? "confirm"
              : stage;
      })(),
    );
    setSendPhase(
      (() => {
        const stage = stageOf("send");
        return !stage || stage === "done"
          ? "idle"
          : stage === "mempool"
            ? "sending"
            : stage === "deploying"
              ? "confirm"
              : stage;
      })(),
    );
    setTradeBuyPhase(walletPhase("buy"));
    setTradeSellPhase(walletPhase("sell"));
    const cancel = pendingFlows.find((f) => f.kind === "cancel");
    setTradeCancelId(
      cancel && cancel.stage !== "done"
        ? Number(cancel.form.offerId ?? 0) || null
        : null,
    );
    setTradeBidPhase(walletPhase("bid"));
    setTradeAcceptPhase(walletPhase("acceptBid"));
    const cancelBid = pendingFlows.find((f) => f.kind === "cancelBid");
    setTradeCancelBidId(
      cancelBid && cancelBid.stage !== "done"
        ? Number(cancelBid.form.bidId ?? 0) || null
        : null,
    );
  }, [pendingFlows]);

  // Restore form context for flows that survived a refresh, once.
  const restoredFormsRef = useRef(false);
  useEffect(() => {
    if (restoredFormsRef.current) return;
    restoredFormsRef.current = true;
    for (const flow of pendingFlows) {
      const form = flow.form;
      if (flow.kind === "deploy") {
        if (form.ticker) setDeployTicker(form.ticker);
        if (form.name) setDeployName(form.name);
        if (form.maxSupply) setDeployMaxSupply(form.maxSupply);
        if (form.mintLot) setDeployLot(form.mintLot);
        if (form.mintPrice) setDeployMintPrice(form.mintPrice);
        if (form.maxPerWallet) setDeployMaxPerWallet(form.maxPerWallet);
      } else if (flow.kind === "transfer" && form.coinId) {
        setTransferTo(form.toAddress ?? "");
        setWalletAction({
          coinId: Number(form.coinId),
          open: true,
          kind: "transfer",
        });
      } else if (flow.kind === "burn" && form.coinId) {
        setWalletAction({
          coinId: Number(form.coinId),
          open: true,
          kind: "burn",
        });
      } else if (flow.kind === "send") {
        setSendTo(form.toAddress ?? "");
        if (form.amount) setSendAmount(form.amount);
        setSendAllSelected(form.sendAll === "1");
      } else if (flow.kind === "buy" && form.offerId) {
        setTradeBuyOfferId(Number(form.offerId));
      } else if (flow.kind === "sell") {
        if (form.coinId) setTradeSellCoinId(Number(form.coinId));
        if (form.price) setTradeSellPrice(form.price);
      } else if (flow.kind === "bid") {
        setTradeBuyMode("bids");
        if (form.price) setTradeBidPrice(form.price);
      } else if (flow.kind === "acceptBid") {
        setTradeSellMode("bids");
        if (form.bidId) setTradeSelectedBidId(Number(form.bidId));
        if (form.coinId) setTradeSellCoinId(Number(form.coinId));
      }
    }
    // Only the flows present on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearFlowForm = (flow: PendingFlow) => {
    if (flow.kind === "deploy") {
      setDeployTicker("");
      setDeployName("");
      setDeployMaxSupply("");
      setDeployLot("");
      setDeployMintPrice("");
      setDeployMaxPerWallet("");
    } else if (flow.kind === "buy") {
      setTradeBuyOfferId(null);
    } else if (flow.kind === "sell") {
      setTradeLotMenuOpen(false);
      setTradeSellCoinId(null);
      setTradeSellPrice(null);
    } else if (flow.kind === "bid") {
      setTradeBidPrice("");
    } else if (flow.kind === "acceptBid") {
      setTradeBidMenuOpen(false);
      setTradeSelectedBidId(null);
    } else if (flow.kind === "transfer") {
      setWalletSel(null);
      setTransferTo("");
      if (flow.form.coinId) closeWalletAction(Number(flow.form.coinId));
    } else if (flow.kind === "burn") {
      setWalletSel(null);
      if (flow.form.coinId) closeWalletAction(Number(flow.form.coinId));
    } else if (flow.kind === "send") {
      setSendTo("");
      setSendAmount("");
      setSendAllSelected(false);
    }
  };

  // Apply a known result to the pending row. Success: refresh
  // first so the confirmed derived row (Success, no blink)
  // replaces the pending one in Explorer + Activity. Failed:
  // the row stays with Status Failed.
  const applyResolution = async (
    flow: PendingFlow,
    result: "success" | "failed",
    height: number | null,
    txId: string | null,
  ) => {
    if (result === "success") {
      await invalidate();
      setPendingTxs((prev) =>
        prev.filter((row) => row.id !== flow.pending.id),
      );
      if (flow.kind === "deploy") {
        setSelectedTicker(flow.pending.ticker);
        setDeployStatus({
          status: `Deploy ${flow.pending.ticker} Successful`,
          block: height,
          tx: txId,
        });
      }
      clearFlowForm(flow);
    } else {
      setPendingTxs((prev) =>
        prev.map((row) =>
          row.id === flow.pending.id
            ? { ...row, status: "Failed" as const }
            : row,
        ),
      );
      if (flow.kind === "deploy") {
        setDeployStatus({ status: "Deploy Rejected", block: null, tx: null });
      }
    }
  };

  const startFlow = (
    flow: PendingFlow,
    run: (
      popup: Window | null,
    ) => Promise<{ height: number; txId?: string | null }>,
  ): boolean => {
    if (pendingFlows.some((f) => f.key === flow.key)) return false;
    // Pre-open the Vault approval tab synchronously inside the
    // tap; the runner navigates it to the signature request.
    // Opening it later (after async work) gets popup-blocked.
    const popup = window.open("", "_blank");
    flowPopupsRef.current.set(flow.key, popup);
    flowRunnersRef.current.set(flow.key, run);
    setPendingFlows((prev) => [...prev, flow]);
    return true;
  };

  const newPendingId = () =>
    `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  // View on Explorer tap: Explorer Latest Transactions, search
  // cleared, the pending row focused and framed lime.
  const openPendingExplorer = (pendingId: string) => {
    const row=pendingTxs.find(r=>r.id===pendingId);
    if(row) setExplorerSel({key:pendingId,kind:"transactions",slug:slugForTicker(row.ticker),type:row.explorerType.toLowerCase().replace(" ","-"),status:row.status.toLowerCase(),date:new Date(row.at).toISOString().slice(0,10),block:row.block});
    setExplorerSearch("");
    setExplorerFocusTicker(null);
    setExplorerTokenPopupTicker(null);
    setExplorerFocusTxId(pendingId);
    setView("explorer");
  };
  useEffect(() => {
    if (view !== "explorer" || !explorerFocusTxId) return;
    const el = explorerTxRefs.current.get(explorerFocusTxId);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
  }, [view, explorerFocusTxId, pendingTxs]);
  // Trade Buy/Sell View on History tap: stay in Trade, scroll
  // the pending row in Trade History into view and frame it.
  const openPendingHistory = (pendingId: string) => {
    const row=pendingTxs.find(r=>r.id===pendingId);
    if(row) setTradeHistorySel({key:pendingId,slug:slugForTicker(row.ticker),type:(row.kind==="acceptBid"?"sell":row.kind==="cancelBid"?"cancel-bid":row.kind),status:row.status.toLowerCase(),date:new Date(row.at).toISOString().slice(0,10)});
    setTradeFocusTxId(pendingId);
    setView("trade");
  };
  useEffect(() => {
    if (view !== "trade" || !tradeFocusTxId) return;
    const el = tradeHistoryRefs.current.get(tradeFocusTxId);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
  }, [view, tradeFocusTxId, pendingTxs]);
  // Wallet Send View on Activity tap: Activity tab, filter
  // reset to All, the pending row focused and framed lime.
  const openPendingActivity = (pendingId: string) => {
    const row=pendingTxs.find(r=>r.id===pendingId);
    if(row) setActivitySel({key:pendingId,slug:slugForTicker(row.ticker),type:row.activityAction.toLowerCase().replace(" ","-"),status:row.status.toLowerCase(),date:new Date(row.at).toISOString().slice(0,10)});
    setActivityFilter("all");
    setActivityFocusTxId(pendingId);
    setView("activity");
  };
  useEffect(() => {
    if (view !== "activity" || !activityFocusTxId || !walletConnected)
      return;
    const el = activityTxRefs.current.get(activityFocusTxId);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
  }, [view, activityFocusTxId, pendingTxs, walletConnected]);

  // Flow engine tick: confirm -> mempool (pending row appears,
  // action runs) -> view (only after the row shows in both
  // lists and ~2s of mempool) -> resolve after the 4s View
  // window -> rejected label -> idle.
  useEffect(() => {
    if (pendingFlows.length === 0) return;
    const tick = () => {
      const now = Date.now();
      const perf = performance.now();
      // Stage durations are fixed; a stage is due when its wall
      // time passes or its real elapsed time in this session
      // reaches the duration, whichever comes first. The wall
      // timestamps persist for refresh restore.
      const due = (flow: PendingFlow, wallAt: number, durationMs: number) => {
        const seenKey = `${flow.pending.id}:${flow.stage}`;
        if (!stageSeenRef.current.has(seenKey)) {
          stageSeenRef.current.set(seenKey, perf);
        }
        const elapsed = perf - (stageSeenRef.current.get(seenKey) ?? perf);
        return now >= wallAt || elapsed >= durationMs;
      };
      for (const flow of pendingFlows) {
        if (flow.stage === "deploying" && due(flow, flow.confirmAt, 700)) {
          setPendingFlows((prev) =>
            prev.map((f) =>
              f.key === flow.key ? { ...f, stage: "confirm" as const } : f,
            ),
          );
        } else if (flow.stage === "confirm" && due(flow, flow.mempoolAt, 1_000)) {
          setPendingTxs((prev) =>
            prev.some((row) => row.id === flow.pending.id)
              ? prev
              : [
                  {
                    ...flow.pending,
                    status: "Pending" as const,
                    block: null,
                    shownAt: null,
                  },
                  ...prev,
                ].slice(0, 50),
          );
          setPendingFlows((prev) =>
            prev.map((f) =>
              f.key === flow.key ? { ...f, stage: "mempool" as const } : f,
            ),
          );
          const run = flowRunnersRef.current.get(flow.key);
          if (run && !flowStartedRef.current.has(flow.pending.id)) {
            flowStartedRef.current.add(flow.pending.id);
            void run(flowPopupsRef.current.get(flow.key) ?? null)
              .then((res) => ({ result: "success" as const, ...res }))
              .catch((e: unknown) => {
                setError(e instanceof Error ? e.message : String(e));
                return {
                  result: "failed" as const,
                  height: null,
                  txId: null,
                };
              })
              .then((outcome) => {
                const stillFlowing = pendingFlowsRef.current.some(
                  (f) =>
                    f.pending.id === flow.pending.id && f.stage !== "done",
                );
                setPendingFlows((prev) =>
                  prev.map((f) =>
                    f.pending.id === flow.pending.id
                      ? {
                          ...f,
                          result: outcome.result,
                          resultHeight: outcome.height,
                          resultTxId: outcome.txId ?? null,
                        }
                      : f,
                  ),
                );
                // Result landed after the View window already
                // ended (slow action): apply it to the row now.
                if (!stillFlowing) {
                  void applyResolution(
                    flow,
                    outcome.result,
                    outcome.height,
                    outcome.txId ?? null,
                  );
                }
              });
          }
        } else if (flow.stage === "mempool") {
          const row = pendingTxs.find((r) => r.id === flow.pending.id);
          if (
            row &&
            row.shownAt !== null &&
            due(flow, flow.mempoolAt + 2_000, 2_000)
          ) {
            setPendingFlows((prev) =>
              prev.map((f) =>
                f.key === flow.key
                  ? { ...f, stage: "view" as const, viewUntil: now + ((f.kind==="transfer"||f.kind==="burn")?2_000:4_000) }
                  : f,
              ),
            );
          }
        } else if (
          flow.stage === "view" &&
          flow.viewUntil !== null &&
          due(flow, flow.viewUntil, (flow.kind==="transfer"||flow.kind==="burn")?2_000:4_000)
        ) {
          const runnerLive =
            flowStartedRef.current.has(flow.pending.id) &&
            flow.result === "unknown";
          if (runnerLive) {
            // Still processing: button back to idle, row stays
            // Pending until the result lands.
            setPendingFlows((prev) =>
              prev.filter((f) => f.key !== flow.key),
            );
            flowRunnersRef.current.delete(flow.key);
          } else {
            const result =
              flow.result === "success" ? "success" : "failed";
            void applyResolution(
              flow,
              result,
              flow.resultHeight,
              flow.resultTxId,
            );
            if (
              result === "failed" &&
              flow.kind !== "cancel" &&
              flow.kind !== "cancelBid"
            ) {
              setPendingFlows((prev) =>
                prev.map((f) =>
                  f.key === flow.key
                    ? {
                        ...f,
                        stage: "rejected" as const,
                        rejectedUntil: now + 2_000,
                      }
                    : f,
                ),
              );
            } else {
              setPendingFlows((prev) =>
                prev.filter((f) => f.key !== flow.key),
              );
              flowRunnersRef.current.delete(flow.key);
            }
          }
        } else if (
          flow.stage === "rejected" &&
          flow.rejectedUntil !== null &&
          due(flow, flow.rejectedUntil, 2_000)
        ) {
          setPendingFlows((prev) =>
            prev.filter((f) => f.key !== flow.key),
          );
          flowRunnersRef.current.delete(flow.key);
        }
      }
    };
    tick();
    const timer = window.setTimeout(
      () => setEngineTick((t) => t + 1),
      150,
    );
    return () => window.clearTimeout(timer);
    // applyResolution reads current setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingFlows, pendingTxs, engineTick]);

  // URL follows the screen: tab, selected token, Select Token /
  // inspector popup, mint focus and wallet address map to the
  // routes above. Deep links set the same state on load and on
  // Back/Forward (popstate), so the URL and the screen never
  // disagree. /oauth/callback is left alone until the code
  // exchange restores the return path.
  const routeTokens = state.data?.tokens ?? [];
  const slugForTicker = (ticker: string | null): string | null => {
    if (!ticker) return null;
    const token = routeTokens.find((t) => t.ticker === ticker);
    return tokenSlug(token) ?? (slugTicker(routeSlug) === ticker ? routeSlug : null);
  };
  const q=(o:Record<string,string|null|undefined>)=>{const x=Object.entries(o).filter(([,v])=>v).map(([k,v])=>`${k}=${encodeURIComponent(v!)}`).join("&");return x?`?${x}`:"";};
  const desiredRoute = (() => {
    switch (view) {
      case "market": { const slug=slugForTicker(selectedTicker||null); return slug?`/market/${slug}`:"/market"; }
      case "trade": {
        const slug=slugForTicker(selectedTicker||null);
        if (tradeMenuOpen) return slug?`/trade/select/${slug}`:"/trade/select";
        if (tradeHistorySel?.slug) return `/trade/history/${tradeHistorySel.slug}${q({type:tradeHistorySel.type,status:tradeHistorySel.status,date:tradeHistorySel.date})}`;
        return slug?`/trade/token/${slug}`:"/trade";
      }
      case "mint": { const slug=slugForTicker(mintFocusTicker); return slug?`/mint/token/${slug}`:"/mint"; }
      case "explorer": {
        if (!explorerSel) return "/explorer";
        if (explorerSel.kind==="block") return explorerSel.block?`/explorer/block/${explorerSel.block}`:"/explorer";
        if (!explorerSel.slug) return "/explorer";
        if (explorerSel.kind==="inspect") return `/explorer/inspect/${explorerSel.slug}${q({block:explorerSel.block?String(explorerSel.block):null,status:explorerSel.status})}`;
        return `/explorer/${explorerSel.kind}/${explorerSel.slug}${q({type:explorerSel.type,status:explorerSel.status,date:explorerSel.date})}`;
      }
      case "wallet": return publicRouteAddress?`/wallet/user/${publicRouteAddress}${walletSel?`?${walletSel.slug}${walletSel.action?`&action=${walletSel.action}`:""}`:""}`:"/wallet";
      case "activity": {
        const address=routeAddress??vaultCtx?.address;
        if (!address) return "/activity";
        const base=`/activity/user/${activityFilter}-${address}`;
        return activitySel?`${base}?type=${encodeURIComponent(activitySel.type??"")}${activitySel.slug?`&${activitySel.slug}`:""}&status=${encodeURIComponent(activitySel.status??"")}&date=${encodeURIComponent(activitySel.date??"")}`:base;
      }
      default: return `/${view}`;
    }
  })();
  useEffect(() => {
    const current=parseRoute(window.location.pathname,window.location.search);
    if (current.oauthCallback||current.notFound) return;
    const target=`${current.base}${desiredRoute}`;
    if (`${window.location.pathname}${window.location.search}`===target) return;
    const atRoot=!ROUTE_VIEWS.some((v)=>window.location.pathname.split("/").includes(v));
    if (atRoot) window.history.replaceState(null,"",target); else window.history.pushState(null,"",target);
  },[desiredRoute]);
  useEffect(() => {
    const onPop=()=>{
      const route=parseRoute(window.location.pathname,window.location.search);
      if (route.oauthCallback) return;
      setNotFound(route.notFound);setView(route.view);setRouteSlug(route.tokenSlug);setRouteAddress(route.address);
      setSelectedTicker(route.ticker??"");setTradeMenuOpen(route.tradeSelect);
      setExplorerTokenPopupTicker(route.explorerPopup?route.ticker:null);
      setMintFocusTicker(route.mintToken?route.ticker:null);
      setExplorerFocusTicker(route.explorerKind==="tokens"?route.ticker:null);
      setExplorerFocusTxId(null);setTradeFocusTxId(null);setActivityFocusTxId(null);
      setActivityFilter(route.activityFilter);
      setTradeHistorySel(route.tradeHistory?{key:`history:${route.tokenSlug}:${route.queryType}`,slug:route.tokenSlug,type:route.queryType,status:route.queryStatus,date:route.queryDate}:null);
      setExplorerSel(route.explorerKind?{key:`${route.explorerKind}:${route.tokenSlug??route.block}:${route.queryType}`,kind:route.explorerKind,slug:route.tokenSlug,type:route.queryType,status:route.queryStatus,date:route.queryDate,block:route.block}:null);
      setActivitySel(route.activitySlug||route.queryType?{key:`activity:${route.activitySlug}:${route.queryType}`,slug:route.activitySlug,type:route.queryType,status:route.queryStatus,date:route.queryDate}:null);
      setWalletSel(route.walletSlug?{slug:route.walletSlug,action:route.walletAction}:null);
    };
    window.addEventListener("popstate",onPop);return()=>window.removeEventListener("popstate",onPop);
  },[]);

  if (notFound) {
    return (
      <StatusScreen
        status="NOT FOUND"
        message={null}
        action={
          <a href="/market" className={statusBtnCls}>
            Go to Market
          </a>
        }
      />
    );
  }
  if (showSplash) {
    return <SplashScreen progress={splashProgress} />;
  }
  if (state.error || !state.data) {
    return (
      <StatusScreen
        status="LOAD FAILED"
        message={null}
        action={
          <button
            type="button"
            className={statusBtnCls}
            onClick={() => state.refetch()}
          >
            Try Again
          </button>
        }
      />
    );
  }

  const rawData = state.data;
  // Connected-vault view of chain data: wallet is the selected
  // vault, lots owned by its delegate puzzle are mine and show
  // the vault address (never the delegate address), offers and
  // events likewise. Disconnected: plain indexer data.
  const data: State & { bids: Bid[] } = (() => {
    if (!vaultCtx?.delegatePh)
      return {
        ...rawData,
        bids: (rawData.bids ?? []).map((b) => ({ ...b, isMine: false })),
      };
    const delegateAddress = phToAddress(vaultCtx.delegatePh);
    const delegateShort = shortAddress(delegateAddress);
    const vaultShort = shortAddress(vaultCtx.address);
    const swap = (text: string) =>
      text
        .split(delegateAddress)
        .join(vaultCtx.address)
        .split(delegateShort)
        .join(vaultShort);
    return {
      ...rawData,
      wallet: { address: vaultCtx.address, xchMojos: vaultBalance },
      coins: rawData.coins.map((c) => ({
        ...c,
        isMine:
          c.ownerPh === vaultCtx.delegatePh ||
          c.ownerAddress === vaultCtx.address,
        ownerAddress:
          c.ownerAddress === delegateAddress ? vaultCtx.address : c.ownerAddress,
        ownerLabel:
          c.ownerAddress === delegateAddress ? vaultShort : c.ownerLabel,
      })),
      offers: rawData.offers.map((o) => ({
        ...o,
        isMine: o.sellerAddress === vaultCtx.address,
        buyerIsMine:
          o.buyerAddress === delegateAddress ||
          o.buyerAddress === vaultCtx.address,
        buyerAddress:
          o.buyerAddress === delegateAddress ? vaultCtx.address : o.buyerAddress,
        buyerLabel:
          o.buyerAddress === delegateAddress ? vaultShort : o.buyerLabel,
      })),
      bids: (rawData.bids ?? []).map((b) => ({
        ...b,
        isMine: b.buyerAddress === vaultCtx.address,
      })),
      events: rawData.events.map((e) => ({
        ...e,
        summary: swap(e.summary),
        detail: swap(e.detail),
      })),
    };
  })();
  const requireWallet = () => {
    if (!cloudAuth || !vaultCtx)
      throw new Error("Connect wallet first.");
    return { auth: cloudAuth, ctx: vaultCtx };
  };
  const freshRegistry = async (): Promise<RegistryState> => {
    const fresh = await queryClient.fetchQuery({
      queryKey: ["state"],
      queryFn: () => api.getState({}),
      staleTime: 0,
    });
    if (!fresh.registry)
      throw new Error(
        "Registry state not indexed yet — wait for Indexed, then retry.",
      );
    return fresh.registry as RegistryState;
  };
  const lotOf = (coin: Coin): Lot => {
    const record = data.registry?.state.find((r) => r.ticker === coin.ticker);
    if (!record)
      throw new Error(`${coin.ticker} not in registry state — refresh.`);
    return {
      coinId: coin.coinId,
      coin: {
        parent_coin_info: coin.parentCoinId ?? "",
        puzzle_hash: coin.puzzleHash,
        amount: 1,
      },
      ticker: coin.ticker,
      tickerId: record.tickerId,
      lot: record.lot,
      deployId: record.deployId,
      ownerPh: coin.ownerPh ?? "",
    };
  };
  const requireUnspent = async (coin: Coin) => {
    const rec = await coinRecord(coin.coinId);
    if (!rec) throw new Error(`Coin ${coin.coinId.slice(0, 10)}… not found on Coinset.`);
    if (rec.spent)
      throw new Error(
        `Coin already spent at block ${fmtInt(rec.spent_block_index)} — refresh.`,
      );
  };
  // Exact XCH text -> mojos, never float rounding.
  const parseXchMojos = (text: string): bigint => {
    const t = text.trim();
    if (!/^\d+(\.\d{1,12})?$/.test(t))
      throw new Error(`Amount "${text}" is not a valid XCH amount.`);
    const [whole = "0", frac = ""] = t.split(".");
    return BigInt(whole) * 1_000_000_000_000n + BigInt(frac.padEnd(12, "0"));
  };
  const myLots = data.coins.filter((c) => c.isMine && c.spentHeight === null);
  const walletLots = myLots;
  const lotQuery = lotSearch.trim().toLowerCase();
  const filteredLots = lotQuery
    ? walletLots.filter(
        (c) =>
          c.ticker.toLowerCase().includes(lotQuery) ||
          c.coinId.toLowerCase().includes(lotQuery) ||
          String(c.amount).includes(lotQuery.replace(/,/g, "")) ||
          String(c.createdHeight).includes(lotQuery.replace(/,/g, "")),
      )
    : walletLots;
  const openOffers = data.offers.filter((o) => o.status === "open");
  const unspentCoins = data.coins.filter((c) => c.spentHeight === null);
  const selectedToken =
    data.tokens.find((t) => t.ticker === selectedTicker);
  // Selected token with no inscription coin yet (nobody minted)
  // shows the template inspector list, never another token's coin.
  const inspectorCoin =
    data.coins.find((c) => c.id === selectedCoinId) ??
    myLots.find((c) => c.ticker === selectedToken?.ticker) ??
    unspentCoins.find((c) => c.ticker === selectedToken?.ticker) ??
    data.coins.find((c) => c.ticker === selectedToken?.ticker) ??
    (selectedToken ? unmintedCoin(selectedToken, selectedToken.deployerAddress) : undefined);
  const myOffers = data.offers.filter((o) => o.isMine);
  const lastActivity = lastWalletActivity(data.events, data.wallet.address);

  const pickToken = (token: Token) => {
    setSelectedTicker(token.ticker);
    const preferred =
      myLots.find((c) => c.ticker === token.ticker) ??
      unspentCoins.find((c) => c.ticker === token.ticker);
    setSelectedCoinId(preferred?.id ?? null);
  };

  // Explorer Latest Tokens floor click opens Trade already set to
  // that token, with the same clean selection state as picking it
  // in Trade's Select Token popup.
  const openTradeToken = (token: Token) => {
    pickToken(token);
    setTradeMenuOpen(false);
    setTradeLotMenuOpen(false);
    setTradeTokenSearch("");
    setTradeBuyOfferId(null);
    setTradeExpandedPrices([]);
    setTradeSellCoinId(null);
    setTradeSellPrice(null);
    setTradeSellShake(false);
    setTradeBuyError("");
    setTradeSellError("");
    setExplorerTokenPopupTicker(null);
    setView("trade");
  };
  // Auto-focus is selection: every jump to Explorer Latest
  // Tokens also selects that token, so the lime row and the
  // /explorer/tokens/{ticker}-{coinId} URL always agree.
  const openExplorerToken = (token: Token) => {
    setExplorerSearch("");
    setExplorerTokenPopupTicker(null);
    setExplorerFocusTxId(null);
    setExplorerFocusTicker(token.ticker);
    setExplorerSel({key:`tokens-${token.id}`,kind:"tokens",slug:tokenSlug(token),type:null,status:null,date:null,block:token.createdHeight});
    setView("explorer");
  };
  const openCoinInspector = (coin: Coin) => {
    setSelectedCoinId(coin.id);
    setSelectedTicker(coin.ticker);
    setView("market");
  };

  const openAddress = (address: string) => {
    setRouteAddress(address);
    setExplorerTokenPopupTicker(null);
    setTradeMenuOpen(false);
    setView("wallet");
  };
  const navItems: { id: View; label: string }[] = [
    { id: "market", label: "Market" },
    { id: "trade", label: "Trade" },
    { id: "mint", label: "Mint" },
    { id: "deploy", label: "Deploy" },
    { id: "explorer", label: "Explorer" },
    { id: "wallet", label: "Wallet" },
    { id: "activity", label: "Activity" },
    { id: "docs", label: "Docs" },
  ];

  // Pending mempool rule (implemented, all action buttons):
  // Confirm in Wallet -> Processing Mempool (pending row in
  // Explorer + Activity, Status Pending slow blink) -> only
  // after that row shows in both lists and ~2s, View on
  // Explorer -> tap opens Explorer Latest Transactions focused
  // on the row, no tap returns to idle after 4s. Free to move
  // tabs or refresh while processing; state persists.
  //
  // Deploy runs its whole status sequence inside the button:
  // Deploy Ticker -> Deploying Ticker... -> Confirm in Wallet...
  // -> Processing Mempool... -> View on Explorer -> idle
  // (Deploy Rejected after the View window if it fails).
  const submitDeploy = (e: FormEvent) => {
    e.preventDefault();
    if (deployPhase === "view") {
      const flow = flowFor("deploy");
      if (flow) openPendingExplorer(flow.pending.id);
      return;
    }
    if (deployPhase !== "idle" || !walletConnected) return;
    setNotice("");
    setError("");
    const maxSupply = Number(deployMaxSupply);
    const mintLot = Number(deployLot);
    // Empty mint price / max per wallet read as 0: free mint,
    // unlimited lots per wallet. A filled box must be a plain
    // non-negative number — price to mojo precision (12
    // decimals), max per wallet whole lots only.
    const mintPriceText = deployMintPrice.trim();
    const maxPerWalletText = deployMaxPerWallet.trim();
    const mintPrice = mintPriceText === "" ? 0 : Number(mintPriceText);
    const maxPerWallet =
      maxPerWalletText === "" ? 0 : Number(maxPerWalletText);
    const maxValid = Number.isInteger(maxSupply) && maxSupply >= 1000;
    const invalidFields: DeployField[] = [];
    if (deployTicker.trim().length < 2) invalidFields.push("ticker");
    if (deployName.trim().length < 2) invalidFields.push("name");
    if (!maxValid) invalidFields.push("maxSupply");
    if (
      !Number.isInteger(mintLot) ||
      mintLot < 100 ||
      (maxValid && mintLot > maxSupply)
    ) {
      invalidFields.push("mintLot");
    }
    if (
      mintPriceText !== "" &&
      !/^\d+(\.\d{1,12})?$/.test(mintPriceText)
    ) {
      invalidFields.push("mintPrice");
    }
    if (maxPerWalletText !== "" && !/^\d+$/.test(maxPerWalletText)) {
      invalidFields.push("maxPerWallet");
    }
    if (!/^[A-Z][A-Z0-9]{1,9}$/.test(deployTicker.trim().toUpperCase()))
      invalidFields.push("ticker");
    if (maxValid && Number.isInteger(mintLot) && mintLot >= 100) {
      if (maxSupply % mintLot !== 0) invalidFields.push("maxSupply", "mintLot");
      if (maxPerWallet > maxSupply / mintLot) invalidFields.push("maxPerWallet");
    }
    if (data.tokens.some((t) => t.ticker === deployTicker.trim().toUpperCase()))
      invalidFields.push("ticker");
    if (invalidFields.length > 0) {
      // No fill: no "Deploy Rejected" — button keeps "Deploy Ticker",
      // each box that still needs filling shakes a little.
      setDeployShake(invalidFields);
      return;
    }
    const ticker = deployTicker.trim().toUpperCase();
    const name = deployName.trim();
    const now = Date.now();
    startFlow(
      {
        key: "deploy",
        kind: "deploy",
        stage: "deploying",
        confirmAt: now + 700,
        mempoolAt: now + 1_700,
        viewUntil: null,
        rejectedUntil: null,
        result: "unknown",
        resultHeight: null,
        resultTxId: null,
        pending: {
          id: newPendingId(),
          kind: "deploy",
          explorerType: "DEPLOY",
          activityAction: "Deploy",
          ticker,
          amount: maxSupply,
          amountText: fmtInt(maxSupply),
          valueXch: null,
          activityValueXch: null,
          address: shortAddress(data.wallet.address),
          fullAddress: data.wallet.address || null,
          buyer: "—",
          seller: shortAddress(data.wallet.address),
          at: now + 1_700,
        },
        form: {
          ticker,
          name,
          maxSupply: String(maxSupply),
          mintLot: String(mintLot),
          mintPrice: String(mintPrice),
          maxPerWallet: String(maxPerWallet),
        },
      },
      async (popup) => {
        const { auth, ctx } = requireWallet();
        const registry = await freshRegistry();
        const res = await cloudDeploy(
          auth,
          ctx,
          registry,
          {
            ticker,
            lot: BigInt(mintLot),
            supply: BigInt(maxSupply),
            price: parseXchMojos(mintPriceText || "0"),
            max: BigInt(maxPerWallet),
          },
          popup,
        );
        const result = await api.deployToken({
          ticker,
          name,
          maxSupply,
          mintLot,
          mintPrice,
          maxPerWallet,
          deployerAddress: ctx.address,
          height: res.height,
          txId: res.targetCoinId ?? "",
        });
        void refreshBalance(ctx);
        return { height: result.height, txId: res.targetCoinId };
      },
    );
  };

  // Mint runs the same pending sequence inside the clicked
  // button: Mint TICKER -> Confirm in Wallet... -> Minting in
  // Mempool... (pending row in Explorer + Activity) -> View on
  // Explorer -> idle (Minting Rejected after the View window
  // if it fails). Nothing shows in the top banner.
  const submitMint = (ticker: string) => {
    if (mintFlow?.ticker === ticker && mintFlow.phase === "view") {
      const flow = flowFor(`mint:${ticker}`);
      if (flow) openPendingExplorer(flow.pending.id);
      return;
    }
    if (mintFlow || !walletConnected) return;
    const token = data.tokens.find((t) => t.ticker === ticker);
    if (!token) return;
    // Bulk mint: quantity lots in one bundle, total price is
    // quantity x the token's mint price per lot.
    const { quantity, error: qtyError } = mintQtyCheck(token);
    if (qtyError) return;
    setNotice("");
    setError("");
    const now = Date.now();
    startFlow(
      {
        key: `mint:${ticker}`,
        kind: "mint",
        stage: "confirm",
        confirmAt: now,
        mempoolAt: now + 1_000,
        viewUntil: null,
        rejectedUntil: null,
        result: "unknown",
        resultHeight: null,
        resultTxId: null,
        pending: {
          id: newPendingId(),
          kind: "mint",
          explorerType: "MINT",
          activityAction: "Mint",
          ticker,
          amount: token.mintLot * quantity,
          amountText: fmtInt(token.mintLot * quantity),
          valueXch: mintValueXch(token.mintPriceMojos, quantity),
          activityValueXch: mintValueXch(token.mintPriceMojos, quantity),
          address: shortAddress(data.wallet.address),
          fullAddress: data.wallet.address || null,
          buyer: "—",
          seller: shortAddress(data.wallet.address),
          at: now + 1_000,
        },
        form: {
          ticker,
          quantity: String(quantity),
          mintPrice: fmtXchTrim(token.mintPriceMojos),
          total: fmtXchTrim(token.mintPriceMojos * quantity),
        },
      },
      async (popup) => {
        const { auth, ctx } = requireWallet();
        const registry = await freshRegistry();
        const res = await cloudMint(auth, ctx, registry, ticker, quantity, popup);
        const result = await api.mintLot({
          ticker,
          quantity,
          height: res.height,
        });
        void refreshBalance(ctx);
        return { height: result.height, txId: res.targetCoinId };
      },
    );
  };

  const mintBtnLabel = (ticker: string, soldOut: boolean) => {
    // 100% minted: "Minted Out", button disabled in Market and Mint.
    // A mint flow still running on this ticker shows its own status
    // first (Minting in Mempool..., then View on Explorer), then
    // settles on Minted Out.
    if (mintFlow?.ticker !== ticker) return soldOut ? "Minted Out" : `Mint ${ticker}`;
    return mintFlow.phase === "confirm"
      ? "Confirm in Wallet..."
      : mintFlow.phase === "mempool"
        ? "Minting in Mempool..."
        : mintFlow.phase === "view"
          ? "View on Explorer"
          : "Minting Rejected";
  };

  // Every status stays theme lime — successful and rejected alike,
  // never green or red. The label carries the result.
  const mintBtnCls = (ticker: string, soldOut: boolean) =>
    `w-full border border-[#d9e96f] bg-[#d9e96f] px-4 py-2 font-mono text-sm font-bold text-[#34445e] disabled:cursor-not-allowed${
      (soldOut && mintFlow?.ticker !== ticker) ||
      (!walletConnected && mintFlow?.phase !== "view") ||
      (mintFlow && mintFlow.ticker !== ticker)
        ? " disabled:opacity-40"
        : ""
    }`;

  // Deploy box shows just status, block and explorer — no tx.
  // The tx only builds the Spacescan link behind "View on Spacescan".
  const explorerUrl = deployStatus.tx
    ? `https://www.spacescan.io/tx/${deployStatus.tx}`
    : null;

  // ------------------------------------------------------------- MARKET
  const renderMarket = () => {
    const marketQuery = marketSearch.trim().toLowerCase();
    const marketTokens = marketQuery
      ? data.tokens.filter(
          (t) =>
            t.ticker.toLowerCase().includes(marketQuery) ||
            t.name.toLowerCase().includes(marketQuery),
        )
      : data.tokens;
    return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-12">
        <Panel
          title="Token Market · Price per Lot"
          className="flex min-h-0 flex-col lg:col-span-7"
          bodyClassName="flex min-h-0 flex-1 flex-col"
          right={<span className="font-mono text-[11px] text-[#93a5bd]">{marketTokens.length} / {data.tokens.length} Tickers</span>}
        >
          <input
            aria-label="Search token market by ticker or name"
            className={`${inputCls} mb-2`}
            placeholder="Search ticker / name"
            value={marketSearch}
            onChange={(e) => setMarketSearch(e.target.value)}
          />
          {data.tokens.length === 0 ? (
            <div className="xia-market-list xia-empty-state flex-col">
              <p className="font-mono text-sm text-[#93a5bd]">No tokens yet.</p>
              <button type="button" className={`${limeBtn} mt-3`} onClick={() => setView("deploy")}>
                Deploy First Ticker
              </button>
            </div>
          ) : marketTokens.length === 0 ? (
            <div className="xia-market-list xia-empty-state">
              <p className="font-mono text-sm text-[#93a5bd]">
                No tokens match this search.
              </p>
            </div>
          ) : (
          // Token list fills the screen height, then scrolls inside
          // itself (mobile and desktop) — it never grows the page.
          // Height lives in .xia-market-list (theme.css).
          <div className="xia-market-list pr-1">
            {/* Desktop column header: same grid as the rows, sticky inside
                the scroll list so header and values always line up.
                Order: Tick, Minted, Floor, Block. Hidden on mobile. */}
            <div className="xia-token-grid xia-token-head sticky top-0 z-[1] border-b border-[#2b3d5a] bg-[#0a121f] px-2 py-2 font-mono text-[11px] text-[#93a5bd]">
              <span>Ticker</span>
              <span>Minted</span>
              <span className="text-right">Floor XCH</span>
              <span className="whitespace-nowrap text-right">Block Deployed</span>
            </div>
            {marketTokens.map((token) => {
              const active = token.ticker === selectedToken?.ticker;
              const mintedPct = pct(token.mintedLots, token.maxLots);
              return (
                <button
                  key={token.id}
                  type="button"
                  aria-label={`Select ${token.ticker}`}
                  onClick={() => { if(active){setSelectedTicker("");setSelectedCoinId(null);} else pickToken(token); }}
                  className={`block w-full border-b border-[#1d2c44] px-2 py-2.5 text-left ${
                    active ? "border-transparent shadow-[inset_0_0_0_1px_#d9e96f]" : ""
                  }`}
                >
                  {/* Desktop order: Tick, Minted, Floor, Block. Minted and
                      Block are hidden on mobile, so mobile still shows
                      Tick + Floor on this row, unchanged. */}
                  <span className="xia-token-grid">
                    <span className={`min-w-0 truncate font-mono text-base font-bold ${active ? "text-[#d9e96f]" : "text-[#e8eef5]"}`}>
                      {token.ticker}
                    </span>
                    <span className="hidden min-w-0 md:block">
                      <span className="mb-1 block truncate whitespace-nowrap font-mono text-[11px] text-[#93a5bd]">
                        {fmtInt(token.mintedLots)} / {fmtInt(token.maxLots)} lots
                      </span>
                      <ProgressBar value={mintedPct} />
                    </span>
                    <span className="whitespace-nowrap text-right font-mono text-sm font-bold text-[#e8eef5]">
                      {token.floorXch === null ? "—" : fmtPrice(token.floorXch)}
                    </span>
                    <span className="hidden whitespace-nowrap text-right font-mono text-sm text-[#e8eef5] md:block">
                      {fmtInt(token.createdHeight)}
                    </span>
                  </span>
                  <span className="mt-2 block md:hidden">
                    <span className="mb-1 flex flex-wrap justify-between gap-x-3 gap-y-0.5 font-mono text-[11px] text-[#93a5bd]">
                      <span className="whitespace-nowrap">
                        Minted {fmtInt(token.mintedUnits)} / {fmtInt(token.maxSupply)}
                      </span>
                      <span className="whitespace-nowrap">Block Deployed {fmtInt(token.createdHeight)}</span>
                    </span>
                    <ProgressBar value={mintedPct} />
                  </span>
                </button>
              );
            })}
          </div>
          )}
        </Panel>

        {/* Desktop: chart + details column is exactly screen-height
            and never scrolls — the chart flexes to fill whatever
            height is left above Inscription Details, so the right
            section fits the full screen with no scroll at all.
            Mobile stacks naturally. Sizing lives in theme.css
            (.xia-market-side / .xia-market-chart-panel). */}
        <div className="xia-market-side flex min-h-0 flex-col gap-3 lg:col-span-5">
          {!selectedToken ? (
            // Full empty state: the chart panel keeps its whole
            // layout at the same size — "-" title, chart grid,
            // "-" stats, disabled Mint/Trade — never a small
            // lone "No tokens yet." box.
            <Panel
              title="- · -"
              right={<span className="font-mono text-xs font-bold text-[#93a5bd]">-</span>}
              className="xia-market-chart-panel"
              bodyClassName="xia-market-chart-body"
            >
              <Chart token={null} />
              <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-xs">
                {["Floor", "Holders", "Volume", "Mint Lot", "Lots Minted", "Max Supply"].map(
                  (k) => (
                    <div key={k} className="border border-[#1d2c44] px-2 py-1.5">
                      <div className="text-[11px] text-[#93a5bd]">{k}</div>
                      <div className="font-bold text-[#e8eef5]">-</div>
                    </div>
                  ),
                )}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className={mintBtnCls("-", true)}
                  aria-label="Mint, no tokens yet"
                  disabled
                >
                  Mint -
                </button>
                <button
                  type="button"
                  className={`${ghostBtn} w-full py-2 text-sm font-bold`}
                  aria-label="Trade, no tokens yet"
                  disabled
                >
                  Trade
                </button>
              </div>
            </Panel>
          ) : (
            <Panel
              title={`${selectedToken.ticker} · ${selectedToken.name}`}
              right={<Change value={selectedToken.changePct} />}
              className="xia-market-chart-panel"
              bodyClassName="xia-market-chart-body"
            >
              <Chart token={selectedToken} />
              <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-xs">
                {[
                  ["Floor", selectedToken.floorXch === null ? "—" : `${fmtPrice(selectedToken.floorXch)} XCH`],
                  ["Holders", String(selectedToken.holders)],
                  ["Volume", `${fmtVolume(selectedToken.volumeXch)} XCH`],
                  ["Mint Lot", fmtInt(selectedToken.mintLot)],
                  ["Lots Minted", `${fmtInt(selectedToken.mintedLots)} / ${fmtInt(selectedToken.maxLots)}`],
                  ["Max Supply", fmtInt(selectedToken.maxSupply)],
                ].map(([k, v]) => (
                  <div key={k} className="border border-[#1d2c44] px-2 py-1.5">
                    <div className="text-[11px] text-[#93a5bd]">{k}</div>
                    <div className="font-bold text-[#e8eef5]">{v}</div>
                  </div>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {/* Mint (ticker) does not mint in Market: it goes
                    to the Mint tab auto-focused on this token. */}
                <button
                  type="button"
                  className={mintBtnCls(
                    selectedToken.ticker,
                    selectedToken.mintedLots >= selectedToken.maxLots,
                  )}
                  aria-label={selectedToken.mintedLots >= selectedToken.maxLots ? `${selectedToken.ticker} minted out` : `Mint ${selectedToken.ticker}`}
                  disabled={selectedToken.mintedLots >= selectedToken.maxLots}
                  onClick={() => {
                    setMintFocusTicker(selectedToken.ticker);
                    setView("mint");
                  }}
                >
                  {selectedToken.mintedLots >= selectedToken.maxLots
                    ? "Minted Out"
                    : `Mint ${selectedToken.ticker}`}
                </button>
                <button
                  type="button"
                  className={`${ghostBtn} w-full py-2 text-sm font-bold`}
                  aria-label={`Trade ${selectedToken.ticker}`}
                  onClick={() => setView("trade")}
                >
                  Trade
                </button>
              </div>
            </Panel>
          )}
          <Panel title="Inscription Details">
            <InscriptionDetails
              coin={inspectorCoin}
              tokenName={data.tokens.find((t) => t.ticker === inspectorCoin?.ticker)?.name}
              onExplorer={(ticker) => {
                const token = data.tokens.find((t) => t.ticker === ticker);
                if (token) openExplorerToken(token);
              }}
            />
          </Panel>
        </div>
      </div>
    </div>
    );
  };

  // ------------------------------------------------------------- DEPLOY
  const renderDeploy = () => (
    <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-12">
      <Panel
        title="Deploy Ticker"
        className="flex min-h-0 flex-col lg:col-span-7"
        bodyClassName="flex min-h-0 flex-1 flex-col"
      >
        <form onSubmit={submitDeploy} noValidate className="flex min-h-0 flex-1 flex-col justify-between gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor="deploy-ticker">Ticker</label>
              <input
                {...FIELDS.deployToken.ticker}
                id="deploy-ticker"
                disabled={deployPhase !== "idle"}
                aria-label="Ticker"
                aria-invalid={deployShake.includes("ticker")}
                className={`${inputCls} uppercase${deployShakeCls("ticker")}`}
                placeholder="Ticker"
                value={deployTicker}
                onAnimationEnd={() => clearDeployShake("ticker")}
                onChange={(e) => setDeployTicker(e.target.value.toUpperCase())}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="deploy-name">Name</label>
              <input
                {...FIELDS.deployToken.name}
                id="deploy-name"
                disabled={deployPhase !== "idle"}
                aria-label="Token name"
                aria-invalid={deployShake.includes("name")}
                className={`${inputCls}${deployShakeCls("name")}`}
                placeholder="Token name"
                value={deployName}
                onAnimationEnd={() => clearDeployShake("name")}
                onChange={(e) => setDeployName(e.target.value)}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="deploy-max">Max Supply (Units)</label>
              <input
                {...FIELDS.deployToken.maxSupply}
                id="deploy-max"
                disabled={deployPhase !== "idle"}
                aria-label="Max supply"
                aria-invalid={deployShake.includes("maxSupply")}
                className={`${inputCls}${deployShakeCls("maxSupply")}`}
                inputMode="numeric"
                placeholder="Min 1,000"
                value={deployMaxSupply}
                onAnimationEnd={() => clearDeployShake("maxSupply")}
                onChange={(e) => setDeployMaxSupply(e.target.value)}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="deploy-lot">Mint Lot (Units per Coin)</label>
              <input
                {...FIELDS.deployToken.mintLot}
                id="deploy-lot"
                disabled={deployPhase !== "idle"}
                aria-label="Mint lot size"
                aria-invalid={deployShake.includes("mintLot")}
                className={`${inputCls}${deployShakeCls("mintLot")}`}
                inputMode="numeric"
                placeholder="Min 100"
                value={deployLot}
                onAnimationEnd={() => clearDeployShake("mintLot")}
                onChange={(e) => setDeployLot(e.target.value)}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="deploy-mint-price">Mint Price (XCH)</label>
              <input
                {...FIELDS.deployToken.mintPrice}
                id="deploy-mint-price"
                disabled={deployPhase !== "idle"}
                aria-label="Mint price in XCH"
                aria-invalid={deployShake.includes("mintPrice")}
                className={`${inputCls}${deployShakeCls("mintPrice")}`}
                inputMode="decimal"
                placeholder="0 = Free"
                value={deployMintPrice}
                onAnimationEnd={() => clearDeployShake("mintPrice")}
                onChange={(e) => setDeployMintPrice(e.target.value)}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="deploy-max-per-wallet">Max Per Wallet (Lots)</label>
              <input
                {...FIELDS.deployToken.maxPerWallet}
                id="deploy-max-per-wallet"
                disabled={deployPhase !== "idle"}
                aria-label="Max lots per wallet"
                aria-invalid={deployShake.includes("maxPerWallet")}
                className={`${inputCls}${deployShakeCls("maxPerWallet")}`}
                inputMode="numeric"
                placeholder="0 = Unlimited"
                value={deployMaxPerWallet}
                onAnimationEnd={() => clearDeployShake("maxPerWallet")}
                onChange={(e) => setDeployMaxPerWallet(e.target.value)}
              />
            </div>
          </div>
          <button
            type="submit"
            aria-live="polite"
            disabled={
              deployPhase !== "view" &&
              (deployPhase !== "idle" || !walletConnected)
            }
            className={`mt-auto w-full border border-[#d9e96f] bg-[#d9e96f] px-4 py-2 font-mono text-sm font-bold text-[#34445e] disabled:cursor-not-allowed${
              walletConnected || deployPhase === "view"
                ? ""
                : " disabled:opacity-40"
            }`}
          >
            {deployPhase === "deploying"
              ? "Deploying Ticker..."
              : deployPhase === "confirm"
                ? "Confirm in Wallet..."
                : deployPhase === "mempool"
                  ? "Processing Mempool..."
                  : deployPhase === "view"
                    ? "View on Explorer"
                    : deployPhase === "rejected"
                      ? "Deploy Rejected"
                      : "Deploy Ticker"}
          </button>
        </form>
      </Panel>
      {/* Mobile: stacked under Deploy (up/down). Desktop: beside it
          (left/right) via lg:grid-cols-12 + col spans above. Title
          uses the same Panel header as Deploy Ticker — no tabs. */}
      <Panel
        title="JSON"
        className="flex min-h-0 flex-col lg:col-span-5"
        bodyClassName="flex min-h-0 flex-1 flex-col"
      >
        <div ref={jsonBoxRef} className="xia-json-box flex flex-col bg-[#000000] px-3 py-3">
          <div className="flex w-full flex-col gap-4 text-left font-mono text-xs leading-[1.65] text-[#c9dd8a]">
                {/* Full JSON box: deploy (with p xia), transfer,
                    mint and burn (no p), then underneath the
                    status JSON. Values follow the deploy form
                    as it is typed. */}
                <div>
                  <p className="mb-1 font-bold text-[#d9e96f]">Deploy</p>
                  <pre className="whitespace-pre-wrap break-all">
                    {JSON.stringify(
                      {
                        p: "xia",
                        op: "deploy",
                        tick: deployTicker.trim() || "TICKER",
                        name: deployName.trim() || "Token Name",
                        max: deployMaxSupply.trim() || "21000000",
                        lim: deployLot.trim() || "1000",
                        mintPrice: deployMintPrice.trim() || "0",
                        maxPerWallet: deployMaxPerWallet.trim() || "0",
                      },
                      null,
                      2,
                    )}
                  </pre>
                </div>
                <div>
                  <p className="mb-1 font-bold text-[#d9e96f]">Transfer</p>
                  <pre className="whitespace-pre-wrap break-all">
                    {JSON.stringify(
                      {
                        op: "transfer",
                        tick: deployTicker.trim() || "TICKER",
                        amt: deployLot.trim() || "1000",
                      },
                      null,
                      2,
                    )}
                  </pre>
                </div>
                <div>
                  <p className="mb-1 font-bold text-[#d9e96f]">Mint</p>
                  <pre className="whitespace-pre-wrap break-all">
                    {JSON.stringify(
                      {
                        op: "mint",
                        tick: deployTicker.trim() || "TICKER",
                        amt: deployLot.trim() || "1000",
                        ...mintJsonFields(deployTicker, deployMintPrice),
                      },
                      null,
                      2,
                    )}
                  </pre>
                </div>
                <div>
                  <p className="mb-1 font-bold text-[#d9e96f]">Burn</p>
                  <pre className="whitespace-pre-wrap break-all">
                    {JSON.stringify(
                      {
                        op: "burn",
                        tick: deployTicker.trim() || "TICKER",
                        amt: deployLot.trim() || "1000",
                      },
                      null,
                      2,
                    )}
                  </pre>
                </div>
                {/* Status JSON underneath: just status, block,
                    explorer — nothing tx. The explorer value is
                    plain "View on Spacescan" text, not underlined;
                    clicking it opens Spacescan. */}
                <div>
                  <p className="mb-1 font-bold text-[#d9e96f]">Status</p>
                <pre className="whitespace-pre-wrap break-all">
                  {"{\n"}
                  {'  "status": "'}
                  <span
                    className={
                      deployStatus.status.endsWith("Successful") ||
                      deployStatus.status === "Deploy Rejected"
                        ? "font-bold text-[#d9e96f]"
                        : undefined
                    }
                  >
                    {deployStatus.status}
                  </span>
                  {'",\n'}
                  {`  "block": ${deployStatus.block === null ? "null" : deployStatus.block},\n`}
                  {'  "explorer": '}
                  {explorerUrl ? (
                    <>
                      {'"'}
                      <a
                        href={explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="View on Spacescan"
                        className="text-[#d9e96f] no-underline"
                      >
                        View on Spacescan
                      </a>
                      {'"'}
                    </>
                  ) : (
                    "null"
                  )}
                  {"\n}"}
                </pre>
                </div>
          </div>
        </div>
      </Panel>
    </div>
  );

  // ------------------------------------------------------------- MINT
  const renderMint = () => (
    <div className="flex min-h-0 flex-1 flex-col">
      {data.tokens.length === 0 ? (
        <Panel
          title="Mint"
          className="flex flex-1 flex-col"
          bodyClassName="flex min-h-0 flex-1"
        >
          <div className="xia-empty-state flex-col py-6">
            <p className="font-mono text-sm text-[#93a5bd]">No tokens yet.</p>
            <button type="button" className={`${limeBtn} mt-3`} onClick={() => setView("deploy")}>
              Deploy First Ticker
            </button>
          </div>
        </Panel>
      ) : (
      <div className="grid min-h-0 flex-1 auto-rows-[minmax(23rem,auto)] content-start gap-3 overflow-y-auto pr-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 min-[2200px]:grid-cols-5">
        {data.tokens.map((token) => {
          const soldOut = token.mintedLots >= token.maxLots;
          const mintedPct = pct(token.mintedLots, token.maxLots);
          const { quantity, lotsLeft, maxQuantity, error: qtyError, displayError: qtyDisplayError } = mintQtyCheck(token);
          const totalPriceMojos = token.mintPriceMojos * quantity;
          const qtyInputId = `mint-qty-${token.ticker}`;
          return (
            <div key={token.id} onClick={(e)=>{if((e.target as HTMLElement).closest("button,input,a,select"))return;setMintFocusTicker(mintFocusTicker===token.ticker?null:token.ticker);}} className="flex [&>section]:w-full">
            <Panel
              title={token.name}
              right={
                <button
                  type="button"
                  aria-label={`View ${token.ticker} in Explorer Latest Tokens`}
                  onClick={() => openExplorerToken(token)}
                  className="-my-2 min-h-0 shrink-0 px-1 py-2 font-mono text-[11px] text-[#93a5bd] outline-none [-webkit-tap-highlight-color:transparent] hover:text-[#e8eef5]"
                >
                  Explorer
                </button>
              }
              className={`flex flex-col${mintFocusTicker === token.ticker ? " xia-mint-focused" : ""}`}
              bodyClassName="flex flex-1 flex-col"
            >
              <div className="font-mono">
                <span className="text-base font-bold text-[#e8eef5]">
                  {fmtInt(token.mintLot)} <span className="text-sm text-[#d9e96f]">{token.ticker}</span>
                </span>
              </div>
              <div className="mb-3 mt-3">
                <div className="mb-1 flex justify-between font-mono text-[11px] text-[#93a5bd]">
                  <span>
                    {fmtInt(token.mintedUnits)} / {fmtInt(token.maxSupply)} Minted
                  </span>
                  <span>
                    {fmtInt(lotsLeft)} Lots Left · {mintedPct.toFixed(0)}%
                  </span>
                </div>
                <ProgressBar value={mintedPct} />
              </div>
              {/* Bulk mint: how many lots to buy in one bundle,
                  the mint price per lot from deploy, and the
                  total. Max per wallet / lots left validate the
                  quantity right under the input. */}
              <div className="mb-3">
                <label className={labelCls} htmlFor={qtyInputId}>
                  Quantity (Lots)
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    aria-label={`Decrease ${token.ticker} mint quantity`}
                    className={`${ghostBtn} shrink-0 px-3`}
                    disabled={soldOut || mintFlow?.ticker === token.ticker || quantity <= 1}
                    onClick={() =>
                      setMintQty((prev) => ({
                        ...prev,
                        [token.ticker]: String(Math.max(1, quantity - 1)),
                      }))
                    }
                  >
                    −
                  </button>
                  <input
                    {...FIELDS.mintLot.quantity}
                    id={qtyInputId}
                    disabled={soldOut || mintFlow?.ticker === token.ticker}
                    aria-label={`Quantity of ${token.ticker} lots to mint`}
                    aria-invalid={qtyError !== ""}
                    className={`${inputCls} text-center`}
                    inputMode="numeric"
                    placeholder="1"
                    value={mintQtyText(token.ticker)}
                    onChange={(e) => {
                      const value = e.target.value;
                      const entered = /^\d+$/.test(value.trim())
                        ? Number(value.trim())
                        : NaN;
                      const next =
                        Number.isInteger(entered) && maxQuantity >= 1
                          ? String(Math.min(entered, maxQuantity))
                          : value;
                      setMintQty((prev) => ({ ...prev, [token.ticker]: next }));
                    }}
                  />
                  <button
                    type="button"
                    aria-label={`Increase ${token.ticker} mint quantity`}
                    className={`${ghostBtn} shrink-0 px-3`}
                    disabled={soldOut || mintFlow?.ticker === token.ticker || maxQuantity < 1 || quantity >= maxQuantity}
                    onClick={() =>
                      setMintQty((prev) => ({
                        ...prev,
                        [token.ticker]: String(Math.min(maxQuantity, quantity + 1)),
                      }))
                    }
                  >
                    +
                  </button>
                </div>
                {qtyDisplayError && !soldOut && (
                  <p className="mt-1 font-mono text-[11px] font-bold text-[#d9e96f]" aria-live="polite">
                    {qtyDisplayError}
                  </p>
                )}
                <dl className="mt-2 font-mono text-xs">
                  {[
                    ["Mint Price", `${fmtMintPrice(token.mintPriceMojos)} / lot`],
                    [
                      "Total",
                      token.mintPriceMojos === 0
                        ? "Free"
                        : `${fmtXchTrimUi(totalPriceMojos)} XCH`,
                    ],
                    [
                      "You Receive",
                      `${fmtInt(token.mintLot * quantity)} ${token.ticker} (${fmtInt(quantity)} ${quantity === 1 ? "lot" : "lots"})`,
                    ],
                    [
                      "Max Per Wallet",
                      token.maxPerWallet === 0
                        ? "Unlimited"
                        : `${fmtInt(token.maxPerWallet)} lots`,
                    ],
                  ].map(([k, v]) => (
                    <div
                      key={k}
                      className="flex items-center justify-between gap-3 border-b border-[#1d2c44] py-1.5"
                    >
                      <dt className="shrink-0 text-[#93a5bd]">{k}</dt>
                      <dd className="text-right font-bold text-[#e8eef5]">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <button
                type="button"
                ref={(el) => {
                  if (el) mintBtnRefs.current.set(token.ticker, el);
                  else mintBtnRefs.current.delete(token.ticker);
                }}
                className={`${mintBtnCls(token.ticker, soldOut)} mt-auto`}
                aria-label={soldOut ? `${token.ticker} minted out` : `Mint ${fmtInt(quantity)} ${quantity === 1 ? "lot" : "lots"} of ${token.ticker}`}
                aria-live="polite"
                disabled={
                  !(
                    mintFlow?.ticker === token.ticker &&
                    mintFlow.phase === "view"
                  ) &&
                  (mintFlow !== null || soldOut || !walletConnected || qtyError !== "")
                }
                onClick={() => submitMint(token.ticker)}
              >
                {mintBtnLabel(token.ticker, soldOut)}
              </button>
            </Panel>
            </div>
          );
        })}
      </div>
      )}
    </div>
  );

  // ------------------------------------------------------------- WALLET

  // Fixed-size wallet action button: same box at every status, long
  // status text truncates inside instead of resizing the button.
  // View on Explorer and rejected stay theme lime too, same box;
  // only the label changes. `phase` is accepted so call sites pass
  // their status the same way, but it never recolors the button.
  const walletBtnCls = (_phase: string, compact = false) =>
    `h-11 w-full min-w-0 truncate whitespace-nowrap border border-[#d9e96f] bg-[#d9e96f] font-mono text-sm font-bold text-[#34445e] ${
      compact ? "px-2" : "px-4"
    }`;

  // Transfer / Burn / Send run the same pending sequence:
  // Confirm in Wallet... -> processing (pending row in Explorer
  // + Activity) -> View on Explorer -> idle (Rejected after the
  // View window if it fails), all inside the same fixed-size
  // button. The lot stays on its card while pending; refreshing
  // earlier would remove it mid-status.
  const submitTransfer = (e: FormEvent) => {
    e.preventDefault();
    if (transferPhase === "view") {
      const flow = pendingFlows.find((f) => f.kind === "transfer");
      if (flow) openPendingExplorer(flow.pending.id);
      return;
    }
    if (
      !walletAction?.open ||
      walletAction.kind !== "transfer" ||
      transferPhase !== "idle"
    )
      return;
    const coinId = walletAction.coinId;
    setNotice("");
    setError("");
    if (!/^xch1[0-9a-z]{20,}$/i.test(transferTo.trim())) {
      setTransferShake(false);
      requestAnimationFrame(() => setTransferShake(true));
      return;
    }
    const coin = data.coins.find((c) => c.id === coinId);
    const toAddress = transferTo.trim();
    const now = Date.now();
    startFlow(
      {
        key: `transfer:${coinId}`,
        kind: "transfer",
        stage: "confirm",
        confirmAt: now,
        mempoolAt: now + 1_000,
        viewUntil: null,
        rejectedUntil: null,
        result: "unknown",
        resultHeight: null,
        resultTxId: null,
        pending: {
          id: newPendingId(),
          kind: "transfer",
          explorerType: "TRANSFER",
          activityAction: "Transfer",
          ticker: coin?.ticker ?? "-",
          amount: coin?.amount ?? 0,
          amountText: fmtInt(coin?.amount ?? 0),
          valueXch: null,
          activityValueXch: null,
          address: shortAddress(data.wallet.address),
          fullAddress: data.wallet.address || null,
          buyer: shortAddress(toAddress),
          seller: shortAddress(data.wallet.address),
          at: now + 1_000,
        },
        form: { coinId: String(coinId), toAddress },
      },
      async (popup) => {
        const { auth, ctx } = requireWallet();
        if (!coin) throw new Error("Lot not found — refresh.");
        await requireUnspent(coin);
        // Recipient owner: own vault or another known vault in
        // this account gets its delegate puzzle (lot stays
        // movable); any other address is the owner directly.
        let recipientPh: string;
        if (toAddress === ctx.address && ctx.delegatePh) {
          recipientPh = ctx.delegatePh;
        } else {
          const known = vaults.find(
            (v) => v.address === toAddress && v.addressIndex === 0,
          );
          if (known) {
            const knownCtx = await discoverSingleton(
              auth,
              makeVaultCtx(known),
            );
            if (!knownCtx.delegatePh)
              throw new Error("Recipient vault delegate not discovered.");
            recipientPh = knownCtx.delegatePh;
          } else {
            recipientPh = addressToPh(toAddress);
          }
        }
        const res = await cloudTransfer(auth, ctx, lotOf(coin), recipientPh, popup);
        const result = await api.transferLot({
          coinDbId: coinId,
          toAddress,
          toLabel: shortAddress(toAddress),
          height: res.height,
        });
        void refreshBalance(ctx);
        return { height: result.height, txId: res.targetCoinId };
      },
    );
  };

  // Burn: the coin is spent with no descendant; the lot is gone
  // for good once it resolves Success.
  const submitBurn = () => {
    if (burnPhase === "view") {
      const flow = pendingFlows.find((f) => f.kind === "burn");
      if (flow) openPendingExplorer(flow.pending.id);
      return;
    }
    if (
      !walletAction?.open ||
      walletAction.kind !== "burn" ||
      burnPhase !== "idle"
    )
      return;
    const coinId = walletAction.coinId;
    setNotice("");
    setError("");
    const coin = data.coins.find((c) => c.id === coinId);
    const now = Date.now();
    startFlow(
      {
        key: `burn:${coinId}`,
        kind: "burn",
        stage: "confirm",
        confirmAt: now,
        mempoolAt: now + 1_000,
        viewUntil: null,
        rejectedUntil: null,
        result: "unknown",
        resultHeight: null,
        resultTxId: null,
        pending: {
          id: newPendingId(),
          kind: "burn",
          explorerType: "BURN",
          activityAction: "Burn",
          ticker: coin?.ticker ?? "-",
          amount: coin?.amount ?? 0,
          amountText: fmtInt(coin?.amount ?? 0),
          valueXch: null,
          activityValueXch: null,
          address: shortAddress(data.wallet.address),
          fullAddress: data.wallet.address || null,
          buyer: "—",
          seller: shortAddress(data.wallet.address),
          at: now + 1_000,
        },
        form: { coinId: String(coinId) },
      },
      async (popup) => {
        const { auth, ctx } = requireWallet();
        if (!coin) throw new Error("Lot not found — refresh.");
        await requireUnspent(coin);
        const res = await cloudBurn(auth, ctx, lotOf(coin), popup);
        const result = await api.burnLot({
          coinDbId: coinId,
          height: res.height,
        });
        void refreshBalance(ctx);
        return { height: result.height, txId: res.txId };
      },
    );
  };

  // Send XCH: Sending in Mempool... inside the same fixed-size
  // button, pending row in Activity only (not Explorer/Trade),
  // then View on Activity. No top state text.
  const submitSend = (e: FormEvent) => {
    e.preventDefault();
    if (sendPhase === "view") {
      const flow = flowFor("send");
      if (flow) openPendingActivity(flow.pending.id);
      return;
    }
    if (sendPhase !== "idle") return;
    setNotice("");
    setError("");
    const amount = Number(sendAmount);
    const invalidFields: ("address" | "amount")[] = [];
    if (!/^xch1[0-9a-z]{20,}$/i.test(sendTo.trim())) invalidFields.push("address");
    // Exact mojos; send-all leaves the current fee estimate behind.
    let amountMojos = 0n;
    try {
      amountMojos = sendAllSelected
        ? BigInt(data.wallet.xchMojos) - CLOUD_FEE
        : parseXchMojos(sendAmount);
    } catch {
      invalidFields.push("amount");
    }
    if (
      amountMojos <= 0n ||
      amountMojos + CLOUD_FEE > BigInt(data.wallet.xchMojos)
    ) {
      if (!invalidFields.includes("amount")) invalidFields.push("amount");
    }
    if (invalidFields.length > 0) {
      setSendShake([]);
      requestAnimationFrame(() => setSendShake(invalidFields));
      return;
    }
    const toAddress = sendTo.trim();
    const sendAll = sendAllSelected;
    const now = Date.now();
    startFlow(
      {
        key: "send",
        kind: "send",
        stage: "confirm",
        confirmAt: now,
        mempoolAt: now + 1_000,
        viewUntil: null,
        rejectedUntil: null,
        result: "unknown",
        resultHeight: null,
        resultTxId: null,
        pending: {
          id: newPendingId(),
          kind: "send",
          explorerType: "SEND",
          activityAction: "Send XCH",
          ticker: "XCH",
          amount,
          amountText: sendAmount.trim(),
          valueXch: null,
          activityValueXch: null,
          address: shortAddress(data.wallet.address),
          fullAddress: data.wallet.address || null,
          buyer: shortAddress(toAddress),
          seller: shortAddress(data.wallet.address),
          at: now + 1_000,
          explorerVisible: false,
        },
        form: {
          toAddress,
          amount: sendAmount,
          sendAll: sendAll ? "1" : "0",
        },
      },
      async (popup) => {
        const { auth, ctx } = requireWallet();
        await cloudSendXch(auth, ctx, toAddress, amountMojos, popup);
        const result = await api.sendXch({
          toAddress,
          amountXch: sendAll ? null : amount,
          sendAll,
          fromAddress: ctx.address,
          amountMojos: Number(amountMojos),
          height: data.height,
        });
        window.setTimeout(() => void refreshBalance(ctx), 15_000);
        return { height: result.height };
      },
    );
  };

  const sendBtnLabel =
    sendPhase === "confirm"
      ? "Confirm in Wallet..."
      : sendPhase === "sending"
        ? "Sending in Mempool..."
        : sendPhase === "view"
          ? "View on Activity"
          : sendPhase === "rejected"
            ? "Rejected"
            : "Send XCH";

  // Locked state for Wallet and Activity while no wallet is
  // connected: the whole tab content is replaced by one centered
  // line of text — no card, no extra prompt, no button inside the
  // tab. The header Connect Wallet unlocks both tabs; Disconnect
  // locks them again.
  const renderLocked = (tab: "Wallet" | "Activity") => (
    <div className="xia-empty-state px-3">
      <p className="font-mono text-sm font-bold text-[#93a5bd]">
        Connect wallet first to access {tab}
      </p>
    </div>
  );

  // Inscription Lots tabs: Owned | Deployed, 50/50 under the
  // search bar. Deployed lists tokens this wallet deployed.
  const renderLotTabs = () => (
    <div role="tablist" aria-label="Inscription lots" className="mb-2 grid grid-cols-2 border border-[#2b3d5a]">
      {(["owned", "deployed"] as const).map((tab) => (
        <button
          key={tab}
          type="button"
          role="tab"
          aria-selected={walletLotTab === tab}
          className={`h-10 min-w-0 truncate px-2 font-mono text-sm font-bold ${
            walletLotTab === tab
              ? "bg-[#d9e96f] text-[#34445e]"
              : "bg-transparent text-[#93a5bd] hover:text-[#e8eef5]"
          }`}
          onClick={() => setWalletLotTab(tab)}
        >
          {tab === "owned" ? "Owned" : "Deployed"}
        </button>
      ))}
    </div>
  );

  // Pending Mint/Deploy in Wallet (Master): while the pending
  // row sits in the mempool, Wallet already shows the card —
  // Mint lot(s) in Owned, deployed token in Deployed — whole
  // card blinking slowly and unclickable (inert, buttons
  // disabled). On Success the pending row is removed after the
  // state refresh, so the real card appears full in its place.
  // A deploy whose token is already indexed shows only the
  // real card, never a pending duplicate beside it.
  const pendingMintRows = pendingTxs.filter(
    (row) =>
      row.kind === "mint" &&
      row.status === "Pending" &&
      row.fullAddress === data.wallet.address &&
      (!lotQuery || row.ticker.toLowerCase().includes(lotQuery)),
  );
  const pendingDeployRows = (address: string) =>
    pendingTxs.filter(
      (row) =>
        row.kind === "deploy" &&
        row.status === "Pending" &&
        row.fullAddress === address &&
        !data.tokens.some(
          (t) => t.ticker === row.ticker && t.deployerAddress === address,
        ) &&
        (!lotQuery || row.ticker.toLowerCase().includes(lotQuery)),
    );
  const renderPendingMintCards = () =>
    pendingMintRows.flatMap((row) => {
      const token = data.tokens.find((t) => t.ticker === row.ticker);
      const lot = token?.mintLot ?? row.amount;
      const quantity =
        lot > 0 ? Math.max(1, Math.round(row.amount / lot)) : 1;
      return Array.from({ length: quantity }, (_, i) => (
        <div
          key={`${row.id}-${i}`}
          inert
          aria-disabled="true"
          aria-label={`${row.ticker} mint pending`}
          className="xia-dot-blink pointer-events-none flex h-[160px] select-none flex-col border border-[#2b3d5a] bg-[#101c2d]"
        >
          <div className="flex items-baseline justify-between gap-2 px-3 py-2.5">
            <span className="font-mono text-base font-bold leading-none text-[#d9e96f]">
              {row.ticker}
            </span>
            <span className="min-w-0 truncate text-right font-mono text-base font-bold leading-none text-[#e8eef5]">
              {fmtInt(lot)}
            </span>
          </div>
          <div className="flex flex-1 items-center px-3">
            <div className="w-full space-y-3">
              <div className="flex w-full items-baseline justify-between gap-2 whitespace-nowrap font-mono text-xs font-bold leading-tight">
                <span className="text-[#e8eef5]">
                  Coin ID{" "}
                  <span className="font-normal text-[#93a5bd]">—</span>
                </span>
                <span className="text-[#e8eef5]">
                  Block{" "}
                  <span className="font-normal text-[#93a5bd]">Pending</span>
                </span>
              </div>
              <div className="flex w-full items-baseline justify-between gap-2 whitespace-nowrap font-mono text-xs font-bold leading-tight">
                <span className="text-[#e8eef5]">
                  Floor Price{" "}
                  <span className="font-normal text-[#93a5bd]">
                    {token?.floorXch == null
                      ? "—"
                      : `${fmtPrice(token.floorXch)} XCH`}
                  </span>
                </span>
                <span className="text-[#d9e96f]">Pending</span>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 px-2.5 pb-2.5 pt-1">
            {["Transfer", "Trade", "Burn"].map((label) => (
              <button
                key={label}
                type="button"
                disabled
                className="h-10 min-w-0 truncate border border-[#3a4f6e] bg-transparent px-1 py-2 font-mono text-sm font-bold text-[#93a5bd]"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ));
    });
  const renderPendingDeployCards = (address: string) =>
    pendingDeployRows(address).map((row) => (
      <div
        key={row.id}
        inert
        aria-disabled="true"
        aria-label={`${row.ticker} deploy pending`}
        className="xia-dot-blink pointer-events-none flex h-[160px] select-none flex-col border border-[#2b3d5a] bg-[#101c2d]"
      >
        <div className="flex items-baseline justify-between gap-2 px-3 py-2.5">
          <span className="font-mono text-base font-bold leading-none text-[#d9e96f]">
            {row.ticker}
          </span>
        </div>
        <div className="flex flex-1 items-center px-3">
          <div className="w-full space-y-3">
            <div className="flex w-full items-baseline justify-between gap-2 whitespace-nowrap font-mono text-xs font-bold leading-tight">
              <span className="text-[#e8eef5]">
                Coin ID{" "}
                <span className="font-normal text-[#93a5bd]">—</span>
              </span>
              <span className="text-[#e8eef5]">
                Block{" "}
                <span className="font-normal text-[#93a5bd]">Pending</span>
              </span>
            </div>
            <div className="flex w-full items-baseline justify-between gap-2 whitespace-nowrap font-mono text-xs font-bold leading-tight">
              <span className="text-[#e8eef5]">
                Minted{" "}
                <span className="font-normal text-[#93a5bd]">
                  0/{fmtInt(row.amount)}
                </span>
              </span>
              <span className="text-[#d9e96f]">Pending</span>
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 px-2.5 pb-2.5 pt-1">
          {["Explorer", "Mint"].map((label) => (
            <button
              key={label}
              type="button"
              disabled
              className="h-10 min-w-0 truncate border border-[#3a4f6e] bg-transparent px-1 py-2 font-mono text-sm font-bold text-[#93a5bd]"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    ));

  const renderDeployedTokens = (address: string) => {
    const deployed = data.tokens.filter((t) => t.deployerAddress === address);
    const filtered = lotQuery
      ? deployed.filter(
          (t) =>
            t.ticker.toLowerCase().includes(lotQuery) ||
            t.name.toLowerCase().includes(lotQuery) ||
            (t.deployId ?? "").toLowerCase().includes(lotQuery) ||
            String(t.createdHeight).includes(lotQuery.replace(/,/g, "")),
        )
      : deployed;
    if (deployed.length === 0 && pendingDeployRows(address).length === 0)
      return (
        <div className="xia-empty-state min-h-[20rem] px-2 font-mono text-sm text-[#93a5bd] lg:min-h-0">
          <p>No deployed tokens.</p>
        </div>
      );
    if (filtered.length === 0 && pendingDeployRows(address).length === 0)
      return (
        <div className="xia-empty-state min-h-[20rem] px-2 lg:min-h-0">
          <p className="text-center font-mono text-sm text-[#93a5bd]">
            No deployed tokens match this search.
          </p>
        </div>
      );
    return (
      <div className="grid min-h-[20rem] flex-1 content-start gap-2 overflow-y-auto pr-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 min-[2200px]:grid-cols-5 lg:min-h-0">
        {renderPendingDeployCards(address)}
        {filtered.map((token) => (
          <div
            key={token.id}
            onClick={(e)=>{if((e.target as HTMLElement).closest("button,a"))return;const slug=tokenSlug(token);setWalletSel(slug&&walletSel?.slug===slug?null:slug?{slug,action:null}:null);}}
            className={`flex h-[160px] cursor-pointer flex-col border bg-[#101c2d] ${walletSel?.slug===tokenSlug(token)?"border-[#d9e96f]":"border-[#2b3d5a]"}`}
          >
            {/* Ticker top-left, top-right nothing. */}
            <div className="flex items-baseline justify-between gap-2 px-3 py-2.5">
              <span className="font-mono text-base font-bold leading-none text-[#d9e96f]">
                {token.ticker}
              </span>
            </div>
            {/* Same spacing/position as Owned card: two text rows,
                space-y-3, centered between title and buttons. */}
            <div className="flex flex-1 items-center px-3">
              <div className="w-full space-y-3">
                <div className="flex w-full items-baseline justify-between gap-2 whitespace-nowrap font-mono text-xs font-bold leading-tight">
                  <span className="text-[#e8eef5]">
                    Coin ID{" "}
                    <span className="font-normal text-[#93a5bd]">
                      {token.deployId ? trunc(token.deployId, 10) : "—"}
                    </span>
                  </span>
                  <span className="text-[#e8eef5]">
                    Block{" "}
                    <span className="font-normal text-[#93a5bd]">
                      {fmtInt(token.createdHeight)}
                    </span>
                  </span>
                </div>
                <div className="flex w-full items-baseline justify-between gap-2 whitespace-nowrap font-mono text-xs font-bold leading-tight">
                  <span className="text-[#e8eef5]">
                    Minted{" "}
                    <span className="font-normal text-[#93a5bd]">
                      {fmtInt(token.mintedUnits)}/{fmtInt(token.maxSupply)}
                    </span>
                  </span>
                  <span className="text-[#e8eef5]">
                    Remaining{" "}
                    <span className="font-normal text-[#93a5bd]">
                      {fmtInt(Math.max(0, token.maxLots - token.mintedLots))} lots
                    </span>
                  </span>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 px-2.5 pb-2.5 pt-1">
              <button
                type="button"
                className="h-10 min-w-0 truncate border border-[#3a4f6e] bg-transparent px-1 py-2 font-mono text-sm font-bold text-[#e8eef5]"
                aria-label={`Open Explorer focused on ${token.ticker}`}
                onClick={() => {
                  setSelectedTicker(token.ticker);
                  openExplorerToken(token);
                }}
              >
                Explorer
              </button>
              <button
                type="button"
                className="h-10 min-w-0 truncate border border-[#d9e96f] bg-transparent px-1 py-2 font-mono text-sm font-bold text-[#d9e96f]"
                aria-label={`Open Mint focused on ${token.ticker}`}
                onClick={() => {
                  setSelectedTicker(token.ticker);
                  setMintFocusTicker(token.ticker);
                  setView("mint");
                }}
              >
                Mint
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  };

  const renderWallet = () => (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="grid gap-3 lg:grid-cols-12">
        <Panel
          title="Balance"
          className="lg:col-span-5"
          right={
            <div className="min-w-0 overflow-x-auto whitespace-nowrap text-right font-mono text-base font-bold leading-tight text-[#e8eef5] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {fmtXch(data.wallet.xchMojos)} <span className="text-sm text-[#d9e96f]">XCH</span>
            </div>
          }
        >
          <div className="grid auto-rows-fr grid-cols-2 gap-2 font-mono text-xs">
            <div className="min-w-0 border border-[#1d2c44] px-2 py-1.5">
              <div className="min-h-[30px] text-[11px] leading-[15px] text-[#93a5bd]">Inscription Lots</div>
              <div className="overflow-x-auto whitespace-nowrap font-bold text-[#e8eef5] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{walletLots.length}</div>
            </div>
            <div className="min-w-0 border border-[#1d2c44] px-2 py-1.5">
              <div className="min-h-[30px] text-[11px] leading-[15px] text-[#93a5bd]">Locked in Lots</div>
              <div className="overflow-x-auto whitespace-nowrap font-bold text-[#e8eef5] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{walletLots.length} Mojo</div>
            </div>
            <div className="min-w-0 border border-[#1d2c44] px-2 py-1.5">
              <div className="min-h-[30px] text-[11px] leading-[15px] text-[#93a5bd]">Offers</div>
              <div className="overflow-x-auto whitespace-nowrap font-bold text-[#e8eef5] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{myOffers.length}</div>
            </div>
            {vaults.filter((v) => v.addressIndex === 0).length > 1 && (
            <div className="min-w-0 border border-[#1d2c44] px-2 py-1.5">
              <div className="min-h-[30px] text-[11px] leading-[15px] text-[#93a5bd]">Vault</div>
              {true ? (
                <select
                  aria-label="Select vault"
                  className="w-full min-w-0 bg-[#0a121f] font-mono text-xs font-bold text-[#e8eef5] outline-none"
                  value={vaultCtx?.address ?? ""}
                  onChange={(e) => {
                    const snap = vaults.find(
                      (v) => v.address === e.target.value,
                    );
                    if (snap && cloudAuth)
                      void adoptVault(cloudAuth, snap).catch(
                        (err: unknown) =>
                          setError(
                            err instanceof Error ? err.message : String(err),
                          ),
                      );
                  }}
                >
                  {vaults
                    .filter((v) => v.addressIndex === 0)
                    .map((v) => (
                      <option key={v.address} value={v.address}>
                        {v.name} {shortAddress(v.address)}
                      </option>
                    ))}
                </select>
              ) : (
                <div className="overflow-x-auto whitespace-nowrap font-bold text-[#e8eef5] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {shortAddress(vaultCtx?.address ?? "")}
                </div>
              )}
            </div>
            )}
            <div className="min-w-0 border border-[#1d2c44] px-2 py-1.5">
              <div className="min-h-[30px] text-[11px] leading-[15px] text-[#93a5bd]">Last Activity</div>
              {/* Scrollable, so never auto-shorten: clip the
                  global ellipsis rule, full text scrolls. */}
              <div
                className="overflow-x-auto whitespace-nowrap font-bold text-[#e8eef5] [scrollbar-width:none] [text-overflow:clip] [&::-webkit-scrollbar]:hidden"
                title={lastActivity}
                tabIndex={0}
                aria-label={`Last activity: ${lastActivity}`}
              >
                {lastActivity}
              </div>
            </div>
          </div>
        </Panel>

        <Panel title="Send XCH" className="lg:col-span-7">
          <form onSubmit={submitSend} noValidate className="space-y-3">
            <div>
              <label className={labelCls} htmlFor="send-to">Receiver Address</label>
              <input
                {...FIELDS.sendXch.toAddress}
                id="send-to"
                aria-label="Send receiver address"
                className={`${inputCls}${sendShake.includes("address") ? " xia-shake" : ""}`}
                placeholder="xch1…"
                value={sendTo}
                onChange={(e) => {
                  setSendTo(e.target.value);
                  setSendShake((prev) => prev.filter((f) => f !== "address"));
                }}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="send-amount">Amount (XCH)</label>
              <div className="relative">
                <input
                  {...FIELDS.sendXch.amountXch}
                  id="send-amount"
                  aria-label="Send amount in XCH"
                  className={`${inputCls} pr-11${sendShake.includes("amount") ? " xia-shake" : ""}`}
                  inputMode="decimal"
                  value={sendAmount}
                  onChange={(e) => {
                    setSendAmount(e.target.value);
                    setSendAllSelected(false);
                    setSendShake((prev) => prev.filter((f) => f !== "amount"));
                  }}
                />
                {/* All: same dim text-only style as Last/Floor in
                    Trade — no box, and clicking shows no active box. */}
                <button
                  type="button"
                  aria-label="Use all spendable XCH, inscription lots excluded"
                  className={`${dimTextBtn} absolute right-1 top-1/2 h-8 min-h-0 -translate-y-1/2 px-1`}
                  onClick={() => {
                    // ALL = spendable XCH only, at full 12-decimal mojo
                    // precision. The 1-mojo inscription lots are separate
                    // unspent coins and are never included in this amount.
                    setSendAmount(fmtXch(data.wallet.xchMojos));
                    setSendAllSelected(true);
                    setSendShake((prev) => prev.filter((f) => f !== "amount"));
                  }}
                >
                  All
                </button>
              </div>
            </div>
            <button type="submit" className={walletBtnCls(sendPhase)}>
              {sendBtnLabel}
            </button>
          </form>
        </Panel>
      </div>

      <Panel title="Inscription Lots" className="flex min-h-0 flex-1 flex-col" bodyClassName="flex min-h-0 flex-1 flex-col">
        <input
          aria-label="Search inscription lots by ticker, coin, amount, or block"
          className={`${inputCls} mb-2`}
          placeholder="Search ticker / coin / block"
          value={lotSearch}
          onChange={(e) => setLotSearch(e.target.value)}
        />
        {renderLotTabs()}
        {walletLotTab === "deployed" ? (
          renderDeployedTokens(data.wallet.address)
        ) : walletLots.length === 0 && pendingMintRows.length === 0 ? (
          // Empty state fills the whole Inscription Lots box
          // (full remaining screen height, same size as the lot
          // grid) with its text centered — never a small line
          // at the top shrinking the panel.
          <div className="xia-empty-state min-h-[20rem] px-2 font-mono text-sm text-[#93a5bd] lg:min-h-0">
            <p>No inscription lots.</p>
          </div>
        ) : filteredLots.length === 0 && pendingMintRows.length === 0 ? (
          <div className="xia-empty-state min-h-[20rem] px-2 lg:min-h-0">
            <p className="text-center font-mono text-sm text-[#93a5bd]">
              No inscription lots match this search.
            </p>
          </div>
        ) : (
          <div className="grid min-h-[20rem] flex-1 content-start gap-2 overflow-y-auto pr-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 min-[2200px]:grid-cols-5 lg:min-h-0">
            {renderPendingMintCards()}
            {filteredLots.map((coin) => {
              const listedOffer = openOffers.find((o) => o.coinDbId === coin.id);
              const listed = listedOffer !== undefined;
              const floorXch =
                data.tokens.find((t) => t.ticker === coin.ticker)?.floorXch ?? null;
              const flipped =
                walletAction?.open === true && walletAction.coinId === coin.id;
              const showBack = walletAction?.coinId === coin.id;
              return (
                <div key={coin.id} className="xia-flip h-[160px]">
                  <div className={`xia-flip-inner${flipped ? " is-flipped" : ""}`}>
                    {/* Front of the lot card: ticker top-left, amount
                        top-right on the same line, no separator between
                        them, COIN / BLOCK under it, buttons at bottom. */}
                    <div
                      inert={flipped}
                      aria-hidden={flipped}
                      onClick={(e)=>{if((e.target as HTMLElement).closest("button,a"))return;const slug=`${coin.ticker}-${coin.coinId.replace(/^0x/i,"")}`;setWalletSel(walletSel?.slug===slug?null:{slug,action:null});}}
                      className={`xia-flip-face flex cursor-pointer flex-col border bg-[#101c2d] ${walletSel?.slug===`${coin.ticker}-${coin.coinId.replace(/^0x/i,"")}`?"border-[#d9e96f]":"border-[#2b3d5a]"}`}
                    >
                      <div className="flex items-baseline justify-between gap-2 px-3 py-2.5">
                        <span className="flex shrink-0 items-baseline gap-2">
                          <span className="font-mono text-base font-bold leading-none text-[#d9e96f]">
                            {coin.ticker}
                          </span>
                        </span>
                        <span className="min-w-0 truncate text-right font-mono text-base font-bold leading-none text-[#e8eef5]">
                          {fmtInt(coin.amount)}
                        </span>
                      </div>
                      {/* COIN / BLOCK, then FLOOR PRICE under the coin
                          and Listed/Unlisted under the block, both rows
                          centered between the name row and the buttons. */}
                      <div className="flex flex-1 items-center px-3">
                        <div className="w-full space-y-3">
                          <div className="flex w-full items-baseline justify-between gap-2 whitespace-nowrap font-mono text-xs font-bold leading-tight">
                            <span className="text-[#e8eef5]">
                              Coin ID{" "}
                              <span className="font-normal text-[#93a5bd]">{trunc(coin.coinId, 10)}</span>
                            </span>
                            <span className="text-[#e8eef5]">
                              Block{" "}
                              <span className="font-normal text-[#93a5bd]">{fmtInt(coin.createdHeight)}</span>
                            </span>
                          </div>
                          <div className="flex w-full items-baseline justify-between gap-2 whitespace-nowrap font-mono text-xs font-bold leading-tight">
                            <span className="text-[#e8eef5]">
                              Floor Price{" "}
                              <span className="font-normal text-[#93a5bd]">
                                {floorXch === null ? "—" : `${fmtPrice(floorXch)} XCH`}
                              </span>
                            </span>
                            <span className="text-[#d9e96f]">
                              {listed ? "Listed" : "Unlisted"}
                            </span>
                          </div>
                        </div>
                      </div>
                      {/* Three buttons at the bottom of the owned
                          card: Transfer / Trade / Burn. */}
                      <div className="grid grid-cols-3 gap-2 px-2.5 pb-2.5 pt-1">
                        <button
                          type="button"
                          className="h-10 min-w-0 truncate border border-[#d9e96f] bg-transparent px-1 py-2 font-mono text-sm font-bold text-[#d9e96f]"
                          aria-label={`Transfer ${fmtInt(coin.amount)} ${coin.ticker} lot, coin ${trunc(coin.coinId, 10)}`}
                          onClick={() => {
                            setWalletSel({slug:`${coin.ticker}-${coin.coinId.replace(/^0x/i,"")}`,action:"transfer"});
                            setTransferShake(false);
                            setWalletAction({
                              coinId: coin.id,
                              open: true,
                              kind: "transfer",
                            });
                          }}
                        >
                          Transfer
                        </button>
                        {/* Buy / sell live only in Trade, so this goes
                            there with this lot's ticker selected (and
                            this lot picked in Sell when unlisted)
                            instead of duplicating Create Offer here. */}
                        <button
                          type="button"
                          className="h-10 min-w-0 truncate border border-[#3a4f6e] bg-transparent px-1 py-2 font-mono text-sm font-bold text-[#e8eef5]"
                          aria-label={`Trade ${coin.ticker}, ${fmtInt(coin.amount)} lot, coin ${trunc(coin.coinId, 10)}${listed ? ", already listed" : ""}`}
                          onClick={() => {
                            setSelectedTicker(coin.ticker);
                            setTradeMenuOpen(false);
                            setTradeLotMenuOpen(false);
                            setTradeBuyOfferId(null);
                            setTradeSellCoinId(listed ? null : coin.id);
                            setTradeSellPrice(null);
                            setTradeSellShake(false);
                            setTradeBuyError("");
                            setTradeSellError("");
                            setView("trade");
                          }}
                        >
                          Trade
                        </button>
                        {/* Burn flips the same card to its confirm
                            face. Dim slate, never red — the theme
                            stays lime-only. */}
                        <button
                          type="button"
                          className="h-10 min-w-0 truncate border border-[#3a4f6e] bg-transparent px-1 py-2 font-mono text-sm font-bold text-[#93a5bd] transition-colors hover:border-[#93a5bd] hover:text-[#e8eef5]"
                          aria-label={`Burn ${fmtInt(coin.amount)} ${coin.ticker} lot, coin ${trunc(coin.coinId, 10)}`}
                          onClick={() => {
                            setWalletSel({slug:`${coin.ticker}-${coin.coinId.replace(/^0x/i,"")}`,action:"burn"});
                            setWalletAction({coinId:coin.id,open:true,kind:"burn"});
                          }}
                        >
                          Burn
                        </button>
                      </div>
                    </div>
                    {/* Back of the same card: Transfer form or Burn
                        confirm, whichever button flipped it.
                        No panel under the list. */}
                    <div
                      inert={!flipped}
                      aria-hidden={!flipped}
                      className="xia-flip-face xia-flip-back border border-[#d9e96f] bg-[#101c2d] p-2.5"
                    >
                      {showBack && walletAction?.kind === "burn" ? (
                        <div className="flex h-full flex-col">
                          <div className="shrink-0 font-mono text-sm font-bold leading-tight text-[#e8eef5]">
                            Burn {fmtInt(coin.amount)} {coin.ticker}
                          </div>
                          {/* Warning centered between title and buttons. */}
                          <div className="flex flex-1 items-center">
                            <p className="w-full text-center font-mono text-xs leading-relaxed text-[#93a5bd]">
                              This lot is destroyed forever. The coin is
                              spent with no descendant and supply decreases.
                            </p>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              className={walletBtnCls(burnPhase, true)}
                              aria-label={`Confirm burn ${fmtInt(coin.amount)} ${coin.ticker} lot`}
                              onClick={() => void submitBurn()}
                            >
                              {flowFor(`burn:${coin.id}`)
                                ? burnPhase === "confirm"
                                  ? "Confirm in Wallet..."
                                  : burnPhase === "burning"
                                    ? "Burning..."
                                    : burnPhase === "view"
                                      ? "View on Explorer"
                                      : burnPhase === "rejected"
                                        ? "Rejected"
                                        : "Confirm Burn"
                                : "Confirm Burn"}
                            </button>
                            <button
                              type="button"
                              className="h-11 w-full min-w-0 truncate whitespace-nowrap border border-[#3a4f6e] bg-transparent px-2 font-mono text-sm font-bold text-[#e8eef5]"
                              onClick={() => {closeWalletAction(coin.id);setWalletSel(prev=>prev?{...prev,action:null}:null);}}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : showBack ? (
                        <form onSubmit={submitTransfer} noValidate className="flex h-full flex-col">
                          <div className="shrink-0 font-mono text-sm font-bold leading-tight text-[#e8eef5]">
                            Transfer {fmtInt(coin.amount)} {coin.ticker}
                          </div>
                          {/* Address box centered between title and buttons. */}
                          <div className="flex flex-1 items-center">
                            <input
                              {...FIELDS.transferLot.toAddress}
                              id={`transfer-to-${coin.id}`}
                              aria-label="Transfer receiver address"
                              className={`${inputCls}${transferShake ? " xia-shake" : ""}`}
                              placeholder="xch1…"
                              value={transferTo}
                              onChange={(e) => {
                                setTransferTo(e.target.value);
                                setTransferShake(false);
                              }}
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <button type="submit" className={walletBtnCls(transferPhase, true)}>
                              {flowFor(`transfer:${coin.id}`)
                                ? transferPhase === "confirm"
                                  ? "Confirm in Wallet..."
                                  : transferPhase === "processing"
                                    ? "Transferring..."
                                    : transferPhase === "view"
                                      ? "View on Explorer"
                                      : transferPhase === "rejected"
                                        ? "Rejected"
                                        : "Confirm Transfer"
                                : "Confirm Transfer"}
                            </button>
                            <button
                              type="button"
                              className="h-11 w-full min-w-0 truncate whitespace-nowrap border border-[#3a4f6e] bg-transparent px-2 font-mono text-sm font-bold text-[#e8eef5]"
                              onClick={() => {closeWalletAction(coin.id);setWalletSel(prev=>prev?{...prev,action:null}:null);}}
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );


  // Public wallet: same Wallet layout, read-only. No Send,
  // Transfer, Burn or Sell.
  const renderPublicWallet = () => {
    const address = publicRouteAddress ?? "";
    const lots: Coin[] = data.coins.filter((c) => c.ownerAddress === address && c.spentHeight === null);
    const filteredPublicLots = lotQuery
      ? lots.filter(
          (c) =>
            c.ticker.toLowerCase().includes(lotQuery) ||
            c.coinId.toLowerCase().includes(lotQuery) ||
            String(c.amount).includes(lotQuery.replace(/,/g, "")) ||
            String(c.createdHeight).includes(lotQuery.replace(/,/g, "")),
        )
      : lots;
    const offers = data.offers.filter((o) => o.sellerAddress === address && o.status === "open");
    const last = lastWalletActivity(data.events, address);
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="grid gap-3 lg:grid-cols-12">
          <Panel title="Address" className="lg:col-span-5" right={
            <a
              href={`https://www.spacescan.io/address/${address}`}
              target="_blank"
              rel="noreferrer"
              title={address}
              aria-label={`Open ${address} on Spacescan`}
              className="min-w-0 truncate text-right font-mono text-sm font-bold text-[#e8eef5] hover:text-[#d9e96f]"
            >
              {shortAddress(address)}
            </a>}>
            <div className="grid auto-rows-fr grid-cols-2 gap-2 font-mono text-xs">
              {[["Inscription Lots",String(lots.length)],["Locked in Lots",`${lots.length} Mojo`],["Offers",String(offers.length)],["Last Activity",last]].map(([k,v])=>(
                <div key={k} className="min-w-0 border border-[#1d2c44] px-2 py-1.5">
                  <div className="min-h-[30px] text-[11px] leading-[15px] text-[#93a5bd]">{k}</div>
                  {/* Last Activity scrolls in full, never
                      auto-shortened with an ellipsis. */}
                  <div className={`overflow-x-auto whitespace-nowrap font-bold text-[#e8eef5] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden${k==="Last Activity"?" [text-overflow:clip]":""}`}>{v}</div>
                </div>))}
            </div>
          </Panel>
        </div>
        <Panel title="Inscription Lots" className="flex min-h-0 flex-1 flex-col" bodyClassName="flex min-h-0 flex-1 flex-col">
          <input
            aria-label="Search inscription lots by ticker, coin, amount, or block"
            className={`${inputCls} mb-2`}
            placeholder="Search ticker / coin / block"
            value={lotSearch}
            onChange={(e) => setLotSearch(e.target.value)}
          />
          {renderLotTabs()}
          {walletLotTab === "deployed" ? (
            renderDeployedTokens(address)
          ) : lots.length===0 ? (
            <div className="xia-empty-state min-h-[20rem] font-mono text-sm text-[#93a5bd]">No inscription lots.</div>
          ) : filteredPublicLots.length===0 ? (
            <div className="xia-empty-state min-h-[20rem] font-mono text-sm text-[#93a5bd]">No inscription lots match this search.</div>
          ) : (
            <div className="grid min-h-[20rem] flex-1 content-start gap-2 overflow-y-auto pr-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 min-[2200px]:grid-cols-5 lg:min-h-0">
              {filteredPublicLots.map((coin)=>{
                const coinToken = data.tokens.find((t) => t.ticker === coin.ticker);
                return (
                <div key={coin.id} onClick={(e)=>{if((e.target as HTMLElement).closest("button,a"))return;const slug=`${coin.ticker}-${coin.coinId.replace(/^0x/i,"")}`;setWalletSel(walletSel?.slug===slug?null:{slug,action:null});}} className={`flex h-[160px] cursor-pointer flex-col border bg-[#101c2d] ${walletSel?.slug===`${coin.ticker}-${coin.coinId.replace(/^0x/i,"")}`?"border-[#d9e96f]":"border-[#2b3d5a]"}`}>
                  <div className="flex items-baseline justify-between gap-2 px-3 py-2.5">
                    <span className="font-mono text-base font-bold text-[#d9e96f]">{coin.ticker}</span>
                    <span className="font-mono text-base font-bold text-[#e8eef5]">{fmtInt(coin.amount)}</span>
                  </div>
                  <div className="flex flex-1 items-center px-3"><div className="w-full space-y-3 font-mono text-xs font-bold">
                    <div className="flex justify-between gap-2 whitespace-nowrap"><span className="text-[#e8eef5]">Coin ID <span className="font-normal text-[#93a5bd]">{trunc(coin.coinId,10)}</span></span><span className="text-[#e8eef5]">Block <span className="font-normal text-[#93a5bd]">{fmtInt(coin.createdHeight)}</span></span></div>
                    <div className="flex justify-between gap-2 whitespace-nowrap"><span className="text-[#e8eef5]">Floor Price <span className="font-normal text-[#93a5bd]">{coinToken?.floorXch==null?"—":`${fmtPrice(coinToken.floorXch)} XCH`}</span></span><span className="text-[#d9e96f]">{offers.some(o=>o.coinDbId===coin.id)?"Listed":"Unlisted"}</span></div>
                  </div></div>
                  <div className="px-2.5 pb-2.5 pt-1">
                    <button
                      type="button"
                      className="h-10 w-full min-w-0 truncate border border-[#3a4f6e] bg-transparent px-1 py-2 font-mono text-sm font-bold text-[#e8eef5]"
                      aria-label={`Trade ${coin.ticker}`}
                      onClick={() => {
                        setSelectedTicker(coin.ticker);
                        setTradeMenuOpen(false);
                        setTradeLotMenuOpen(false);
                        setTradeBuyOfferId(null);
                        setTradeSellCoinId(null);
                        setTradeSellPrice(null);
                        setTradeSellShake(false);
                        setTradeBuyError("");
                        setTradeSellError("");
                        setView("trade");
                      }}
                    >
                      Trade
                    </button>
                  </div>
                </div>);})}
            </div>)}
        </Panel>
      </div>
    );
  };

  // ------------------------------------------------------------- TRADE
  // Exchange layout: pair bar (Ticker / XCH selector opening a
  // centered token popup, price stats on the right), order book underneath,
  // Buy left / Sell right (stacked on mobile), Trade History last.
  // No explanatory text at the top.
  const renderTrade = () => {
    // Full empty state: no token deployed yet still shows the
    // whole Trade layout — pair bar, order book, Buy/Sell and
    // Trade History — on the "-" skeleton token. The "-" values
    // in the Buy/Sell section (Lot / Price / Seller / Coin /
    // Offer / Wallet, Lot box, price box, Floor / Receive /
    // Listed Lots) appear ONLY in that fully empty state, when
    // no ticker is deployed at all. Once a ticker exists, an
    // empty Buy (no offer to buy) or empty Sell (no lot to
    // sell) goes back to the original empty state: its text
    // centered in the middle of the same locked-size box, no
    // "-" rows. The order book always shows its centered text
    // on an empty side, never rows of "-".
    const hasToken = selectedToken !== undefined;
    const token = selectedToken ?? EMPTY_TOKEN;

    const asks = openOffers
      .filter((o) => o.ticker === token.ticker)
      .sort((a, b) => a.priceXch - b.priceXch || a.id - b.id);
    // Group offers by price level for the order book: one row per
    // price. Amount is the per-lot amount (e.g. 1,000), Total
    // (ticker) is that amount times the offers at this same price
    // (e.g. 4,000), and Total (offer) is the number of offers at
    // this same price (e.g. 4). Nothing is cumulative across
    // different prices: Total (offer) 4 always means 4 offers at
    // this price, so the row carries a down arrow and expands to
    // those 4 offers to choose from. A single offer at a price
    // reads Total (offer) 1 with no arrow. Display runs highest
    // ask first, floor last just above the divider.
    type AskGroup = {
      key: string;
      priceXch: number;
      offers: Offer[];
      lotAmount: number;
      totalAmount: number;
    };
    const askGroupsAsc: AskGroup[] = [];
    for (const offer of asks) {
      const last = askGroupsAsc[askGroupsAsc.length - 1];
      if (last && last.priceXch === offer.priceXch) {
        last.offers.push(offer);
        last.totalAmount += offer.amount;
      } else {
        askGroupsAsc.push({
          key: `${token.ticker}:${offer.priceXch}`,
          priceXch: offer.priceXch,
          offers: [offer],
          lotAmount: offer.amount,
          totalAmount: offer.amount,
        });
      }
    }
    const askGroupsDesc = [...askGroupsAsc].reverse();
    // Depth bars scale to the largest same-price level.
    const maxGroupTotal = askGroupsAsc.reduce(
      (max, g) => Math.max(max, g.totalAmount),
      0,
    );
    // Buy side of the book: real open bids, highest price first
    // just below the divider, grouped by same price like asks.
    const openBids = data.bids
      .filter((b) => b.ticker === token.ticker && b.status === "open")
      .sort((a, b) => b.priceXch - a.priceXch || a.id - b.id);
    type BidLevel = {
      key: string;
      priceXch: number;
      bids: Bid[];
      lotAmount: number;
      totalAmount: number;
    };
    const bidLevels: BidLevel[] = [];
    for (const bid of openBids) {
      const last = bidLevels[bidLevels.length - 1];
      if (last && last.priceXch === bid.priceXch) {
        last.bids.push(bid);
        last.totalAmount += bid.amount;
      } else {
        bidLevels.push({
          key: `bid:${token.ticker}:${bid.priceXch}`,
          priceXch: bid.priceXch,
          bids: [bid],
          lotAmount: bid.amount,
          totalAmount: bid.amount,
        });
      }
    }
    const maxBidTotal = bidLevels.reduce(
      (max, g) => Math.max(max, g.totalAmount),
      0,
    );
    const toggleAskGroup = (key: string) =>
      setTradeExpandedPrices((prev) =>
        prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
      );
    const buyable = asks.filter((o) => !o.isMine);
    const buyOffer = buyable.find((o) => o.id === tradeBuyOfferId) ?? buyable[0];
    const myListed = asks.filter((o) => o.isMine);
    const listedCoinIds = new Set(openOffers.map((o) => o.coinDbId));
    const sellLots = myLots.filter(
      (c) => c.ticker === token.ticker && !listedCoinIds.has(c.id),
    );
    // Select Lot popup shows every lot of this ticker; a lot that
    // is already listed stays visible but dim and unclickable.
    const sellPopupLots = myLots.filter((c) => c.ticker === token.ticker);
    const sellCoin = sellLots.find((c) => c.id === tradeSellCoinId) ?? sellLots[0];
    // Owning lots that are ALL already listed is not "no lots":
    // the Sell panel keeps showing the listed lot's detail (lot,
    // listed price, Listed Lots) with the Sell button disabled,
    // and the Lot box still opens Select Lot where the listed
    // lot sits dim and unclickable. "No lots to sell" is only
    // for owning zero lots of this ticker.
    const displaySellCoin = sellCoin ?? sellPopupLots[0];
    const allSellLotsListed = !sellCoin && sellPopupLots.length > 0;
    // Sell Bids: every other wallet's bid, highest first; own
    // bids never show in Select Bid. Accept uses the first
    // unlisted own lot (sellCoin).
    const acceptBids = openBids.filter((b) => !b.isMine);
    const selectedBid =
      acceptBids.find((b) => b.id === tradeSelectedBidId) ?? acceptBids[0];
    const displayListedOffer = displaySellCoin
      ? openOffers.find((o) => o.coinDbId === displaySellCoin.id)
      : undefined;
    // Trade History rows for this ticker: filled offers (BUY when
    // the connected wallet is the buyer, otherwise SELL) and
    // cancelled offers
    // (CANCEL), each Success in its block. An open listing is not
    // a trade yet, so it never shows here.
    const historySuccess: TradeHistoryRow[] = data.offers
      .filter((o) => o.ticker === token.ticker && o.status !== "open")
      .map((o) => ({
        key: `offer-${o.id}`,
        action:
          o.status === "cancelled"
            ? ("CANCEL" as const)
            : o.status === "filled" && o.buyerIsMine
              ? ("BUY" as const)
              : ("SELL" as const),
        ticker: o.ticker,
        amount: o.amount,
        valueXch: o.status === "filled" ? o.priceXch : null,
        buyer: o.buyerAddress ? shortAddress(o.buyerAddress) : "—",
        seller: shortAddress(o.sellerAddress),
        block:
          o.status === "filled"
            ? (o.filledHeight ?? o.createdHeight)
            : (o.cancelledHeight ?? o.createdHeight),
        status: "Success" as const,
        at: Date.parse(o.historyAt),
        coinId:
          o.status === "filled"
            ? (o.descendantCoinId ?? o.coinId)
            : o.coinId,
      }))
      .concat(
        data.bids
          .filter((b) => b.ticker === token.ticker)
          .flatMap((b) => {
            const rows: TradeHistoryRow[] = [
              {
                key: `bid-${b.id}`,
                action: "BID" as const,
                ticker: b.ticker,
                amount: b.amount,
                valueXch: b.priceXch,
                buyer: shortAddress(b.buyerAddress),
                seller: b.sellerAddress
                  ? shortAddress(b.sellerAddress)
                  : "—",
                block: b.createdHeight,
                status: "Success" as const,
                at: Date.parse(b.historyAt),
                coinId: null,
              },
            ];
            if (b.status === "cancelled")
              rows.push({
                key: `cancel-bid-${b.id}`,
                action: "CANCEL BID" as const,
                ticker: b.ticker,
                amount: b.amount,
                valueXch: b.priceXch,
                buyer: shortAddress(b.buyerAddress),
                seller: "—",
                block: b.cancelledHeight ?? b.createdHeight,
                status: "Success" as const,
                at: Date.parse(b.historyAt),
                coinId: null,
              });
            return rows;
          }),
      )
      .sort((a, b) => (b.block ?? 0) - (a.block ?? 0) || (b.at ?? 0) - (a.at ?? 0))
      .slice(0, 50);
    // In-flight and rejected buy/sell/cancel sit on top from
    // the same pending rows Explorer + Activity show: Pending
    // (slow blink) while in the mempool, Failed if rejected.
    // Success rows come from the offers above.
    const historyPending: TradeHistoryRow[] = pendingTxs
      .filter(
        (row) =>
          row.ticker === token.ticker &&
          (row.kind === "buy" ||
            row.kind === "sell" ||
            row.kind === "cancel" ||
            row.kind === "bid" ||
            row.kind === "cancelBid" ||
            row.kind === "acceptBid"),
      )
      .map((row) => ({
        key: row.id,
        action:
          row.kind === "buy"
            ? ("BUY" as const)
            : row.kind === "sell" || row.kind === "acceptBid"
              ? ("SELL" as const)
              : row.kind === "bid"
                ? ("BID" as const)
                : row.kind === "cancelBid"
                  ? ("CANCEL BID" as const)
                  : ("CANCEL" as const),
        ticker: row.ticker,
        amount: row.amount,
        valueXch: row.kind === "cancel" ? null : row.valueXch,
        buyer: row.buyer,
        seller: row.seller,
        block: row.block,
        status: row.status,
        at: row.at,
        coinId: null,
      }));
    const history: TradeHistoryRow[] = [
      ...historyPending,
      ...historySuccess,
    ];
    const balanceXch = data.wallet.xchMojos / MOJOS_PER_XCH;
    // Untouched sell price follows the floor; clearing the box keeps
    // it empty with the placeholder showing.
    const sellPriceValue =
      tradeSellPrice ??
      (token.floorXch !== null && token.floorXch > 0 ? String(token.floorXch) : "");
    const sellPriceNum = Number(sellPriceValue);

    const tradeTokenQuery = tradeTokenSearch.trim().toLowerCase();
    const tradePopupTokens = tradeTokenQuery
      ? data.tokens.filter(
          (t) =>
            t.ticker.toLowerCase().includes(tradeTokenQuery) ||
            t.name.toLowerCase().includes(tradeTokenQuery),
        )
      : data.tokens;

    const pickTradeToken = (next: Token) => {
      if (selectedTicker===next.ticker) { setSelectedTicker(""); setSelectedCoinId(null); setTradeHistorySel(null); setTradeFocusTxId(null); }
      else pickToken(next);
      setTradeMenuOpen(false);
      setTradeLotMenuOpen(false);
      setTradeTokenSearch("");
      setTradeBuyOfferId(null);
      setTradeExpandedPrices([]);
      setTradeSellCoinId(null);
      setTradeSellPrice(null);
      setTradeSellShake(false);
      setTradeBuyError("");
      setTradeSellError("");
      setTradeSelectedBidId(null);
      setTradeBidPrice("");
      setTradeBidShake(false);
      setTradeBuyLotMenuOpen(false);
      setTradeBidMenuOpen(false);
    };

    // Copy the full offer1… value from the Buy box. Clipboard API
    // first, textarea fallback for webviews that block it; the icon
    // only turns full lime when the copy actually landed.
    const copyTradeOffer = async (offer: Offer) => {
      let copied = false;
      try {
        await navigator.clipboard.writeText(offer.offerString);
        copied = true;
      } catch {
        const area = document.createElement("textarea");
        area.value = offer.offerString;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        try {
          copied = document.execCommand("copy");
        } catch {
          copied = false;
        }
        area.remove();
      }
      if (!copied) return;
      setTradeCopiedOfferId(offer.id);
      if (tradeCopyTimerRef.current !== null) {
        window.clearTimeout(tradeCopyTimerRef.current);
      }
      tradeCopyTimerRef.current = window.setTimeout(() => {
        setTradeCopiedOfferId(null);
        tradeCopyTimerRef.current = null;
      }, 2000);
    };

    // Buy / Sell run the pending sequence in their button:
    // Confirm in Wallet... -> Buying.../Listing... (pending row
    // in Trade History + Explorer + Activity) -> View on
    // History -> idle (Rejected after the View window if it
    // fails). Cancel has no label button: its X spins through
    // the same window, the pending row shows in all three
    // lists, then the X returns — never a checkmark.
    const submitTradeBuy = () => {
      if (tradeBuyPhase === "view") {
        const flow = flowFor("buy");
        if (flow) openPendingHistory(flow.pending.id);
        return;
      }
      if (!buyOffer || tradeBuyPhase !== "idle" || !walletConnected) return;
      setNotice("");
      setError("");
      setTradeBuyError("");
      const offer = buyOffer;
      const now = Date.now();
      startFlow(
        {
          key: "buy",
          kind: "buy",
          stage: "confirm",
          confirmAt: now,
          mempoolAt: now + 1_000,
          viewUntil: null,
          rejectedUntil: null,
          result: "unknown",
          resultHeight: null,
          resultTxId: null,
          pending: {
            id: newPendingId(),
            kind: "buy",
            explorerType: "BUY",
            activityAction: "Buy",
            ticker: offer.ticker,
            amount: offer.amount,
            amountText: fmtInt(offer.amount),
            valueXch: offer.priceXch,
            activityValueXch: offer.priceXch,
            address: shortAddress(offer.sellerAddress),
            fullAddress: offer.sellerAddress,
            buyer: shortAddress(data.wallet.address),
            seller: shortAddress(offer.sellerAddress),
            at: now + 1_000,
          },
          form: { offerId: String(offer.id) },
        },
        async (popup) => {
          const { auth, ctx } = requireWallet();
          if (!offer.offerString)
            throw new Error(
              "Offer string missing for this listing — seller must list again from XIA web.",
            );
          const res = await cloudBuy(
            auth,
            ctx,
            offer.offerString,
            BigInt(offer.priceMojos),
            addressToPh(offer.sellerAddress),
            popup,
          );
          const result = await api.acceptOffer({
            offerId: offer.id,
            buyerAddress: ctx.address,
            height: res.height,
          });
          void refreshBalance(ctx);
          return { height: result.height, txId: res.targetCoinId };
        },
      );
    };

    const submitTradeSell = (e: FormEvent) => {
      e.preventDefault();
      if (tradeSellPhase === "view") {
        const flow = flowFor("sell");
        if (flow) openPendingHistory(flow.pending.id);
        return;
      }
      if (!sellCoin || tradeSellPhase !== "idle" || !walletConnected) return;
      setNotice("");
      setError("");
      setTradeSellError("");
      let priceMojos = 0n;
      try {
        priceMojos = parseXchMojos(sellPriceValue);
      } catch {
        priceMojos = 0n;
      }
      if (priceMojos <= 0n) {
        setTradeSellShake(false);
        requestAnimationFrame(() => setTradeSellShake(true));
        return;
      }
      const coin = sellCoin;
      const priceXch = Number(priceMojos) / MOJOS_PER_XCH;
      const now = Date.now();
      startFlow(
        {
          key: "sell",
          kind: "sell",
          stage: "confirm",
          confirmAt: now,
          mempoolAt: now + 1_000,
          viewUntil: null,
          rejectedUntil: null,
          result: "unknown",
          resultHeight: null,
          resultTxId: null,
          pending: {
            id: newPendingId(),
            kind: "sell",
            explorerType: "SELL",
            activityAction: "List",
            ticker: coin.ticker,
            amount: coin.amount,
            amountText: fmtInt(coin.amount),
            valueXch: priceXch,
            activityValueXch: null,
            address: shortAddress(data.wallet.address),
            fullAddress: data.wallet.address || null,
            buyer: "—",
            seller: shortAddress(data.wallet.address),
            at: now + 1_000,
          },
          form: { coinId: String(coin.id), price: String(priceXch) },
        },
        async (popup) => {
          const { auth, ctx } = requireWallet();
          await requireUnspent(coin);
          const res = await cloudSell(auth, ctx, lotOf(coin), priceMojos, popup);
          if (!res.offer)
            throw new Error("Sell offer was not created — nothing listed.");
          const result = await api.listOffer({
            coinDbId: coin.id,
            priceXch,
            offerString: res.offer,
            sellerAddress: ctx.address,
            priceMojos: Number(priceMojos),
            height: data.height,
          });
          return { height: result.height };
        },
      );
    };

    const submitTradeCancel = (offerId: number) => {
      if (tradeCancelId !== null) return;
      const offer = data.offers.find((o) => o.id === offerId);
      if (!offer) return;
      setNotice("");
      setError("");
      const now = Date.now();
      startFlow(
        {
          key: `cancel:${offerId}`,
          kind: "cancel",
          stage: "confirm",
          confirmAt: now,
          mempoolAt: now + 1_000,
          viewUntil: null,
          rejectedUntil: null,
          result: "unknown",
          resultHeight: null,
          resultTxId: null,
          pending: {
            id: newPendingId(),
            kind: "cancel",
            explorerType: "CANCEL",
            activityAction: "Cancel",
            ticker: offer.ticker,
            amount: offer.amount,
            amountText: fmtInt(offer.amount),
            valueXch: null,
            activityValueXch: null,
            address: shortAddress(data.wallet.address),
            fullAddress: data.wallet.address || null,
            buyer: "—",
            seller: shortAddress(data.wallet.address),
            at: now + 1_000,
          },
          form: { offerId: String(offerId) },
        },
        async (popup) => {
          const { auth, ctx } = requireWallet();
          const coin = data.coins.find((c) => c.id === offer.coinDbId);
          if (!coin) throw new Error("Offer lot not found — refresh.");
          await requireUnspent(coin);
          // Real cancel: transfer lot back to own delegate owner,
          // spending the maker coin so the signed offer can
          // never settle.
          const res = await cloudCancel(auth, ctx, lotOf(coin), popup);
          const result = await api.cancelOffer({
            offerId,
            height: res.height,
          });
          void refreshBalance(ctx);
          return { height: result.height, txId: res.targetCoinId };
        },
      );
    };

    // Place Bid / Accept Bid / Cancel Bid run the same pending
    // sequence: Confirm in Wallet... -> Placing.../Accepting...
    // (pending BID/SELL row in Trade History + Explorer +
    // Activity) -> View on History. Cancel Bid X spins with a
    // CANCEL BID pending row, like a listed offer cancel.
    const bidTokenOf = () => {
      const record = data.registry?.state.find(
        (r) => r.ticker === token.ticker,
      );
      if (!record)
        throw new Error(`${token.ticker} not in registry state — refresh.`);
      return {
        tickerId: record.tickerId,
        deployId: record.deployId,
        lot: record.lot,
      };
    };

    const submitPlaceBid = (e: FormEvent) => {
      e.preventDefault();
      if (tradeBidPhase === "view") {
        const flow = flowFor("bid");
        if (flow) openPendingHistory(flow.pending.id);
        return;
      }
      if (!hasToken || tradeBidPhase !== "idle" || !walletConnected) return;
      setNotice("");
      setError("");
      setTradeBuyError("");
      let priceMojos = 0n;
      try {
        priceMojos = parseXchMojos(tradeBidPrice);
      } catch {
        priceMojos = 0n;
      }
      if (priceMojos <= 0n) {
        setTradeBidShake(false);
        requestAnimationFrame(() => setTradeBidShake(true));
        return;
      }
      const priceXch = Number(priceMojos) / MOJOS_PER_XCH;
      const now = Date.now();
      startFlow(
        {
          key: "bid",
          kind: "bid",
          stage: "confirm",
          confirmAt: now,
          mempoolAt: now + 1_000,
          viewUntil: null,
          rejectedUntil: null,
          result: "unknown",
          resultHeight: null,
          resultTxId: null,
          pending: {
            id: newPendingId(),
            kind: "bid",
            explorerType: "BID",
            activityAction: "Bid",
            ticker: token.ticker,
            amount: token.mintLot,
            amountText: fmtInt(token.mintLot),
            valueXch: priceXch,
            activityValueXch: priceXch,
            address: shortAddress(data.wallet.address),
            fullAddress: data.wallet.address || null,
            buyer: shortAddress(data.wallet.address),
            seller: "—",
            at: now + 1_000,
          },
          form: { price: tradeBidPrice },
        },
        async (popup) => {
          const { auth, ctx } = requireWallet();
          const res = await cloudPlaceBid(
            auth, ctx, bidTokenOf(), priceMojos, popup,
          );
          if (!res.offer)
            throw new Error("Bid offer was not created — nothing placed.");
          const result = await api.placeBid({
            ticker: token.ticker,
            amount: token.mintLot,
            priceMojos: Number(priceMojos),
            buyerAddress: ctx.address,
            offerString: res.offer,
            cloudOfferId: res.cloudOfferId ?? undefined,
            height: data.height,
          });
          return { height: result.height };
        },
      );
    };

    const submitAcceptBid = () => {
      if (tradeAcceptPhase === "view") {
        const flow = flowFor("acceptBid");
        if (flow) openPendingHistory(flow.pending.id);
        return;
      }
      if (
        !selectedBid || !sellCoin ||
        tradeAcceptPhase !== "idle" || !walletConnected
      )
        return;
      setNotice("");
      setError("");
      setTradeSellError("");
      const bid = selectedBid;
      const coin = sellCoin;
      const now = Date.now();
      startFlow(
        {
          key: "acceptBid",
          kind: "acceptBid",
          stage: "confirm",
          confirmAt: now,
          mempoolAt: now + 1_000,
          viewUntil: null,
          rejectedUntil: null,
          result: "unknown",
          resultHeight: null,
          resultTxId: null,
          pending: {
            id: newPendingId(),
            kind: "acceptBid",
            explorerType: "SELL",
            activityAction: "Sell",
            ticker: bid.ticker,
            amount: bid.amount,
            amountText: fmtInt(bid.amount),
            valueXch: bid.priceXch,
            activityValueXch: bid.priceXch,
            address: shortAddress(bid.buyerAddress),
            fullAddress: bid.buyerAddress,
            buyer: shortAddress(bid.buyerAddress),
            seller: shortAddress(data.wallet.address),
            at: now + 1_000,
          },
          form: { bidId: String(bid.id), coinId: String(coin.id) },
        },
        async (popup) => {
          const { auth, ctx } = requireWallet();
          await requireUnspent(coin);
          const { offerString } = await api.fetchBidOffer({
            bidId: bid.id,
            coinDbId: coin.id,
            sellerAddress: ctx.address,
          });
          const res = await cloudAcceptBid(
            auth, ctx, lotOf(coin), bidTokenOf(), offerString,
            BigInt(bid.priceMojos), addressToPh(bid.buyerAddress), popup,
          );
          const result = await api.acceptBid({
            bidId: bid.id,
            coinDbId: coin.id,
            sellerAddress: ctx.address,
            height: res.height,
          });
          void refreshBalance(ctx);
          return { height: result.height, txId: res.targetCoinId };
        },
      );
    };

    const submitCancelBid = (bidId: number) => {
      if (tradeCancelBidId !== null) return;
      const bid = data.bids.find((b) => b.id === bidId);
      if (!bid || !bid.isMine) return;
      setNotice("");
      setError("");
      const now = Date.now();
      startFlow(
        {
          key: `cancelBid:${bidId}`,
          kind: "cancelBid",
          stage: "confirm",
          confirmAt: now,
          mempoolAt: now + 1_000,
          viewUntil: null,
          rejectedUntil: null,
          result: "unknown",
          resultHeight: null,
          resultTxId: null,
          pending: {
            id: newPendingId(),
            kind: "cancelBid",
            explorerType: "CANCEL BID",
            activityAction: "Cancel Bid",
            ticker: bid.ticker,
            amount: bid.amount,
            amountText: fmtInt(bid.amount),
            valueXch: bid.priceXch,
            activityValueXch: bid.priceXch,
            address: shortAddress(data.wallet.address),
            fullAddress: data.wallet.address || null,
            buyer: shortAddress(data.wallet.address),
            seller: "—",
            at: now + 1_000,
          },
          form: { bidId: String(bidId) },
        },
        async (popup) => {
          const { auth, ctx } = requireWallet();
          const { cloudOfferId } = await api.fetchBidCancel({
            bidId,
            buyerAddress: ctx.address,
          });
          await cloudCancelBid(auth, ctx, cloudOfferId, popup);
          const result = await api.cancelBid({
            bidId,
            buyerAddress: ctx.address,
            height: data.height,
          });
          void refreshBalance(ctx);
          return { height: result.height };
        },
      );
    };

    const tradeBtnCls =
      "h-11 w-full min-w-0 truncate whitespace-nowrap border border-[#d9e96f] bg-[#d9e96f] px-4 font-mono text-sm font-bold text-[#34445e] disabled:cursor-not-allowed disabled:opacity-40";
    const detailRow = (label: string, value: ReactNode) => (
      <div className="flex items-baseline justify-between gap-2 font-mono text-sm">
        <span className="text-[#93a5bd]">{label}</span>
        <span className="min-w-0 truncate text-right font-bold text-[#e8eef5]">{value}</span>
      </div>
    );
    // Last/Floor in the Sell price box: same dim text-only style as
    // the All button in Wallet — no box, no active box when clicked.
    const tradeTextBtnCls = `${dimTextBtn} h-8 min-h-0 shrink-0 px-1`;

    // Expand arrow and cancel X share this exact position and size:
    // pinned to the far right of the Total (offer) column, same
    // text-lg glyph, so the X sits where the arrow sits.
    const bookEdgeIconCls =
      "absolute right-0 top-1/2 -translate-y-1/2 text-lg leading-none text-[#d9e96f]";

    // One individual offer row in the order book. Used as-is for a
    // price with a single offer (no expand arrow — the only arrow
    // in the book points down, on a multi-offer price) and as an
    // expanded sub-row under a multi-offer price. Expanded rows
    // show no seller name and no coin id — just the same four
    // values, so the user picks an offer at that price. Every
    // value is centered under its column title.
    const renderOfferRow = (offer: Offer, sub = false, subIndex?: number) => {
      const selected = buyOffer?.id === offer.id;
      const cancelling = tradeCancelId === offer.id;
      // One offer on its own: Amount is its lot amount, Total
      // (ticker) the same amount, Total (offer) 1, no arrow.
      const depthPct =
        maxGroupTotal > 0 ? (offer.amount / maxGroupTotal) * 100 : 0;
      const isFloor = offer.priceXch === asks[0]?.priceXch;
      const select = () => {
        setTradeBuyOfferId(offer.id);
        setTradeBuyError("");
      };
      return (
        <div
          key={offer.id}
          {...(!offer.isMine
            ? {
                role: "button" as const,
                tabIndex: 0,
                "aria-pressed": selected,
                "aria-label": `Select sell offer ${fmtInt(offer.amount)} ${offer.ticker} for ${fmtPrice(offer.priceXch)} XCH${sub && subIndex !== undefined ? `, offer ${subIndex + 1}` : ""}`,
                onClick: select,
                onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    select();
                  }
                },
              }
            : {})}
          className={`xia-book-grid relative h-11 items-center overflow-hidden border-b border-[#1d2c44] px-2 ${
            selected ? "bg-[#1c2f4d]" : sub ? "bg-[#0d1728]" : ""
          } ${offer.isMine ? "" : "cursor-pointer hover:bg-[#101c2d]"}`}
        >
          {!sub && (
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 right-0 ${
                selected ? "bg-[#d9e96f]/20" : "bg-[#d9e96f]/10"
              }`}
              style={{ width: `${depthPct}%` }}
            />
          )}
          <div className="relative min-w-0 text-center">
            <span
              className={`whitespace-nowrap font-mono text-sm tabular-nums ${
                isFloor ? "font-bold text-[#d9e96f]" : "text-[#e8eef5]"
              }`}
            >
              {fmtPrice(offer.priceXch)}
            </span>
          </div>
          <div className="relative whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#e8eef5]">
            {fmtInt(offer.amount)}
          </div>
          <div className="relative whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#93a5bd]">
            {fmtInt(offer.amount)}
          </div>
          <div className="relative flex h-8 items-center justify-center whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#e8eef5]">
            <span>1</span>
            {offer.isMine && (
              <button
                type="button"
                className={`${bookEdgeIconCls} flex h-8 min-h-0 w-8 items-center justify-end disabled:opacity-100`}
                aria-label={`Cancel ${offer.ticker} offer at ${fmtPrice(offer.priceXch)} XCH`}
                aria-live="polite"
                disabled={cancelling}
                onClick={(e) => {
                  e.stopPropagation();
                  submitTradeCancel(offer.id);
                }}
              >
                {cancelling ? (
                  <svg
                    className="h-[18px] w-[18px] animate-spin motion-reduce:animate-none"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <circle
                      cx="12"
                      cy="12"
                      r="9"
                      stroke="currentColor"
                      strokeOpacity="0.25"
                      strokeWidth="3"
                    />
                    <path
                      d="M21 12a9 9 0 0 0-9-9"
                      stroke="currentColor"
                      strokeWidth="3"
                      strokeLinecap="round"
                    />
                  </svg>
                ) : (
                  <span aria-hidden="true">✕</span>
                )}
              </button>
            )}
          </div>
        </div>
      );
    };

    // Empty side of the order book, like the original: text
    // centered in the middle of the locked box (5 rows tall on
    // mobile, 7 on desktop), never rows of "-" values. The "-"
    // values belong to the Buy/Sell section below (and the pair
    // bar) in the fully empty state, no ticker deployed yet;
    // the order book always shows this centered text instead.
    const renderEmptyBookSide = (text: string) => (
      <div className="xia-book-list xia-empty-state xia-book-empty px-2">
        <p className="text-center font-mono text-sm text-[#93a5bd]">{text}</p>
      </div>
    );

    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        {/* Pair bar: five equal boxes on one line — Ticker (title
            over TICKER/XCH, click opens the centered token popup),
            Last, Floor, 24H (percent value), Volume. On small
            screens the row scrolls left/right; every box keeps the
            same size. Same layout on mobile and desktop. */}
        <div className="border border-[#2b3d5a] bg-[#0a121f]">
          <div className="flex gap-2 overflow-x-auto p-2">
            <button
              type="button"
              aria-label={`Select token, current pair ${token.ticker}/XCH`}
              aria-haspopup="dialog"
              aria-expanded={tradeMenuOpen}
              onClick={() => {
                setTradeTokenSearch("");
                setTradeMenuOpen(true);
              }}
              className="min-w-[7rem] flex-1 border border-[#3a4f6e] bg-[#101c2d] px-3 py-2 text-left"
            >
              <span className="block font-mono text-[11px] leading-tight text-[#93a5bd]">
                Ticker
              </span>
              <span className="mt-0.5 block truncate font-mono text-base font-bold leading-tight">
                <span className="text-[#d9e96f]">{token.ticker}</span>
                <span className="text-[#93a5bd]">/</span>
                <span className="text-[#e8eef5]">XCH</span>
              </span>
            </button>
            <div className="min-w-[7rem] flex-1 border border-[#1d2c44] px-3 py-2">
              <div className="font-mono text-[11px] leading-tight text-[#93a5bd]">Last</div>
              <div className="mt-0.5 truncate font-mono text-base font-bold leading-tight text-[#d9e96f]">
                {hasToken ? fmtPrice(token.lastPriceXch) : "-"}
              </div>
            </div>
            <div className="min-w-[7rem] flex-1 border border-[#1d2c44] px-3 py-2">
              <div className="font-mono text-[11px] leading-tight text-[#93a5bd]">Floor</div>
              <div className="mt-0.5 truncate font-mono text-base font-bold leading-tight text-[#e8eef5]">
                {!hasToken || token.floorXch === null ? "-" : fmtPrice(token.floorXch)}
              </div>
            </div>
            <div className="min-w-[7rem] flex-1 border border-[#1d2c44] px-3 py-2">
              <div className="font-mono text-[11px] leading-tight text-[#93a5bd]">24H</div>
              <div className="mt-0.5 truncate font-mono text-base font-bold leading-tight text-[#d9e96f]">
                {hasToken
                  ? `${token.changePct >= 0 ? "▲" : "▼"} ${Math.abs(token.changePct).toFixed(2)}%`
                  : "-"}
              </div>
            </div>
            <div className="min-w-[7rem] flex-1 border border-[#1d2c44] px-3 py-2">
              <div className="font-mono text-[11px] leading-tight text-[#93a5bd]">Volume</div>
              <div className="mt-0.5 truncate font-mono text-base font-bold leading-tight text-[#e8eef5]">
                {hasToken ? fmtVolume(token.volumeXch) : "-"}
              </div>
            </div>
          </div>
          {tradeMenuOpen && (
            <div
              className="xia-trade-popup-overlay fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
              onClick={() => setTradeMenuOpen(false)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Select token"
                className="xia-popup-in xia-select-token-popup flex w-full flex-col border border-[#3a4f6e] bg-[#0a121f] shadow-lg"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-3 border-b border-[#2b3d5a] px-3 py-2">
                  <span className="font-mono text-[11px] font-bold text-[#d9e96f]">
                    Select Token
                  </span>
                  <button
                    type="button"
                    aria-label="Close token list"
                    onClick={() => setTradeMenuOpen(false)}
                    className="flex h-8 w-8 items-center justify-center border border-[#3a4f6e] font-mono text-sm font-bold text-[#e8eef5]"
                  >
                    ✕
                  </button>
                </div>
                <div className="px-3 pt-3">
                  <input
                    aria-label="Search token by ticker or name"
                    className={inputCls}
                    placeholder="Search ticker / name"
                    value={tradeTokenSearch}
                    onChange={(e) => setTradeTokenSearch(e.target.value)}
                  />
                </div>
                {/* Card list scrolls inside the centered popup:
                    5 lines in view, then it scrolls — one token
                    per line on mobile, two tokens per line on
                    desktop like before. The popup box is the
                    fixed size Select Lot and the Inspector share
                    (.xia-select-token-popup in theme.css); the
                    list flexes to fill it. Each card: ticker only
                    top-left, name underneath it; price and its
                    percent on the right, the two centered
                    vertically in the card. */}
                <div className="xia-select-token-list min-h-0 flex-1 content-start overflow-y-auto p-3">
                  {tradePopupTokens.length === 0 && (
                    <p className="xia-empty-state col-span-full h-full min-h-[23rem] font-mono text-sm text-[#93a5bd]">
                      {data.tokens.length === 0
                        ? "No tokens yet."
                        : "No tokens match this search."}
                    </p>
                  )}
                  {tradePopupTokens.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      aria-current={t.ticker === token.ticker ? true : undefined}
                      aria-label={`Trade ${t.ticker}, ${t.name}, floor ${
                        t.floorXch === null ? "none" : `${fmtPrice(t.floorXch)} XCH`
                      }, ${t.changePct >= 0 ? "up" : "down"} ${Math.abs(
                        t.changePct,
                      ).toFixed(2)} percent`}
                      onClick={() => pickTradeToken(t)}
                      className={`flex w-full items-center justify-between gap-3 border px-3 py-3 text-left ${
                        t.ticker === token.ticker
                          ? "border-[#d9e96f] bg-[#1c2f4d]"
                          : "border-[#2b3d5a] bg-[#101c2d]"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-mono text-base font-bold leading-tight text-[#d9e96f]">
                          {t.ticker}
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-[11px] leading-tight text-[#93a5bd]">
                          {t.name}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end justify-center text-right">
                        <span className="font-mono text-base font-bold leading-tight text-[#e8eef5]">
                          {t.floorXch === null ? "—" : fmtPrice(t.floorXch)}
                        </span>
                        <span className="mt-0.5 leading-tight">
                          <Change value={t.changePct} />
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Order book, Dexie style columns: Price (XCH), Amount,
            Total (ticker) and Total (offer) — four columns, all
            the same width with the same spacing, every title and
            value centered in its column, compact rows with a lime
            depth bar. One row per price level, grouped by same
            price only: Amount is the per-lot amount, Total
            (ticker) is Amount times the offers at that price, and
            Total (offer) is how many offers sit at that price.
            Total (offer) 2 or more carries a down arrow pinned to
            the far right of that column — the count itself stays
            centered alone, the arrow never shifts it — that
            expands the row downward into its individual offers to
            choose from, with no seller name or coin id shown;
            Total (offer) 1 has no arrow and selects
            directly. No arrow in the book points right. Sell
            levels run highest at the top down to the floor just
            above the divider; buy offers sit below it. The Sell
            and Buy boxes are locked to the same size — 5 rows in
            view on mobile, 7 on desktop — with all content
            scrolling inside, so expanding a group never resizes
            the box; an empty side shows its text centered in
            the middle of that box, never rows of "-". The book scrolls
            left/right when the columns do not fit. All lime, no
            red/green. */}
        <Panel title="Order Book" className="flex min-h-[24rem] flex-1 flex-col" bodyClassName="flex min-h-0 flex-1 flex-col">
          <div className="xia-book-scroll flex min-h-0 flex-1 overflow-x-auto">
            <div className="flex min-w-[21rem] flex-1 flex-col">
              <div className="xia-book-grid border-b border-[#2b3d5a] px-2 pb-1.5 text-center font-mono text-[9px] tracking-tight text-[#93a5bd] sm:text-[11px]">
                <span className="whitespace-nowrap">Price (XCH)</span>
                <span className="whitespace-nowrap">
                  Amount ({token.ticker})
                </span>
                <span className="whitespace-nowrap">
                  Total ({token.ticker})
                </span>
                <span className="whitespace-nowrap">Total (offer)</span>
              </div>

              <div className="px-2 pb-0.5 pt-2 font-mono text-[11px] font-bold text-[#d9e96f]">
                Sell
              </div>
              {asks.length === 0 ? (
                renderEmptyBookSide(
                  hasToken
                    ? `No sell offers for ${token.ticker} yet.`
                    : "No sell offers yet.",
                )
              ) : (
                <div className="xia-book-list overflow-y-auto">
                  {askGroupsDesc.map((group) => {
                    const only = group.offers[0];
                    if (group.offers.length === 1 && only) {
                      return renderOfferRow(only);
                    }
                    const expanded = tradeExpandedPrices.includes(group.key);
                    const containsSelected =
                      buyOffer !== undefined &&
                      group.offers.some((o) => o.id === buyOffer.id);
                    const isFloor = group.priceXch === asks[0]?.priceXch;
                    const depthPct =
                      maxGroupTotal > 0
                        ? (group.totalAmount / maxGroupTotal) * 100
                        : 0;
                    return (
                      <Fragment key={group.key}>
                        <div
                          onClick={() => toggleAskGroup(group.key)}
                          className={`xia-book-grid relative h-11 cursor-pointer items-center overflow-hidden border-b border-[#1d2c44] px-2 hover:bg-[#101c2d] ${
                            containsSelected ? "bg-[#1c2f4d]" : ""
                          }`}
                        >
                          <div
                            aria-hidden="true"
                            className={`pointer-events-none absolute inset-y-0 right-0 ${
                              containsSelected
                                ? "bg-[#d9e96f]/20"
                                : "bg-[#d9e96f]/10"
                            }`}
                            style={{ width: `${depthPct}%` }}
                          />
                          <div className="relative min-w-0 text-center">
                            <span
                              className={`whitespace-nowrap font-mono text-sm tabular-nums ${
                                isFloor
                                  ? "font-bold text-[#d9e96f]"
                                  : "text-[#e8eef5]"
                              }`}
                            >
                              {fmtPrice(group.priceXch)}
                            </span>
                          </div>
                          <div className="relative whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#e8eef5]">
                            {fmtInt(group.lotAmount)}
                          </div>
                          <div className="relative whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#93a5bd]">
                            {fmtInt(group.totalAmount)}
                          </div>
                          <button
                            type="button"
                            aria-expanded={expanded}
                            aria-label={`${expanded ? "Collapse" : "Expand"} ${group.offers.length} offers at ${fmtPrice(group.priceXch)} XCH`}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleAskGroup(group.key);
                            }}
                            className="relative flex h-8 w-full items-center justify-center whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#e8eef5]"
                          >
                            {/* Value alone stays centered under the
                                Total (offer) title; the down arrow
                                is pinned to the far right of the
                                column, over the right like the ")"
                                of the title, and never shifts the
                                centered value. */}
                            <span>{fmtInt(group.offers.length)}</span>
                            <span aria-hidden="true" className={bookEdgeIconCls}>
                              {expanded ? "▲" : "▼"}
                            </span>
                          </button>
                        </div>
                        {expanded &&
                          group.offers.map((offer, i) =>
                            renderOfferRow(offer, true, i),
                          )}
                      </Fragment>
                    );
                  })}
                </div>
              )}

              {/* Divider between sell and buy: just the price value. */}
              <div className="mt-1 flex items-center gap-2 border-y border-[#2b3d5a] px-2 py-2">
                <span className="font-mono text-base font-bold tabular-nums text-[#d9e96f]">
                  {!hasToken
                    ? "-"
                    : token.floorXch === null
                      ? fmtPrice(token.lastPriceXch)
                      : fmtPrice(token.floorXch)}
                </span>
                <span aria-hidden="true" className="h-px min-w-4 flex-1 bg-[#2b3d5a]" />
              </div>

              <div className="px-2 pb-0.5 pt-2 font-mono text-[11px] font-bold text-[#d9e96f]">
                Buy
              </div>
              {/* Same locked size as the Sell box above. With no
                  buy offers the text centers in the middle. */}
              {bidLevels.length === 0 ? (
                renderEmptyBookSide("No buy offers yet.")
              ) : (
                <div className="xia-book-list overflow-y-auto">
                  {bidLevels.map((level, levelIdx) => {
                    const expanded = tradeExpandedPrices.includes(level.key);
                    const depthPct =
                      maxBidTotal > 0
                        ? (level.totalAmount / maxBidTotal) * 100
                        : 0;
                    // One bid row: never selectable. Own bid carries
                    // the cancel X at the far right, same position
                    // as the expand arrow / listed offer X; it
                    // spins while cancelling. No X disconnected
                    // (isMine is false then).
                    const bidRow = (bid: Bid, sub: boolean) => {
                      const cancelling = tradeCancelBidId === bid.id;
                      return (
                        <div
                          key={bid.id}
                          className={`xia-book-grid relative h-11 items-center overflow-hidden border-b border-[#1d2c44] px-2 ${
                            sub ? "bg-[#0d1728]" : ""
                          }`}
                        >
                          {!sub && level.bids.length === 1 && (
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-y-0 right-0 bg-[#d9e96f]/10"
                              style={{ width: `${depthPct}%` }}
                            />
                          )}
                          <div className="relative min-w-0 text-center">
                            <span
                              className={`whitespace-nowrap font-mono text-sm tabular-nums ${
                                levelIdx === 0 && !sub
                                  ? "font-bold text-[#d9e96f]"
                                  : "text-[#e8eef5]"
                              }`}
                            >
                              {fmtPrice(bid.priceXch)}
                            </span>
                          </div>
                          <div className="relative whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#e8eef5]">
                            {fmtInt(bid.amount)}
                          </div>
                          <div className="relative whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#93a5bd]">
                            {fmtInt(bid.amount)}
                          </div>
                          <div className="relative flex h-8 items-center justify-center whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#e8eef5]">
                            <span>1</span>
                            {bid.isMine && (
                              <button
                                type="button"
                                className={`${bookEdgeIconCls} flex h-8 min-h-0 w-8 items-center justify-end disabled:opacity-100`}
                                aria-label={`Cancel bid ${fmtInt(bid.amount)} ${bid.ticker} at ${fmtPrice(bid.priceXch)} XCH`}
                                aria-live="polite"
                                disabled={cancelling}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  submitCancelBid(bid.id);
                                }}
                              >
                                {cancelling ? (
                                  <svg
                                    className="h-[18px] w-[18px] animate-spin motion-reduce:animate-none"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    aria-hidden="true"
                                  >
                                    <circle
                                      cx="12"
                                      cy="12"
                                      r="9"
                                      stroke="currentColor"
                                      strokeOpacity="0.25"
                                      strokeWidth="3"
                                    />
                                    <path
                                      d="M21 12a9 9 0 0 0-9-9"
                                      stroke="currentColor"
                                      strokeWidth="3"
                                      strokeLinecap="round"
                                    />
                                  </svg>
                                ) : (
                                  <span aria-hidden="true">✕</span>
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    };
                    const only = level.bids[0];
                    if (level.bids.length === 1 && only) return bidRow(only, false);
                    return (
                      <Fragment key={level.key}>
                        <div
                          onClick={() => toggleAskGroup(level.key)}
                          className="xia-book-grid relative h-11 cursor-pointer items-center overflow-hidden border-b border-[#1d2c44] px-2 hover:bg-[#101c2d]"
                        >
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-y-0 right-0 bg-[#d9e96f]/10"
                            style={{ width: `${depthPct}%` }}
                          />
                          <div className="relative min-w-0 text-center">
                            <span
                              className={`whitespace-nowrap font-mono text-sm tabular-nums ${
                                levelIdx === 0
                                  ? "font-bold text-[#d9e96f]"
                                  : "text-[#e8eef5]"
                              }`}
                            >
                              {fmtPrice(level.priceXch)}
                            </span>
                          </div>
                          <div className="relative whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#e8eef5]">
                            {fmtInt(level.lotAmount)}
                          </div>
                          <div className="relative whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#93a5bd]">
                            {fmtInt(level.totalAmount)}
                          </div>
                          <button
                            type="button"
                            aria-expanded={expanded}
                            aria-label={`${expanded ? "Collapse" : "Expand"} ${level.bids.length} buy offers at ${fmtPrice(level.priceXch)} XCH`}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleAskGroup(level.key);
                            }}
                            className="relative flex h-8 w-full items-center justify-center whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#e8eef5]"
                          >
                            <span>{fmtInt(level.bids.length)}</span>
                            <span aria-hidden="true" className={bookEdgeIconCls}>
                              {expanded ? "▲" : "▼"}
                            </span>
                          </button>
                        </div>
                        {expanded && level.bids.map((bid) => bidRow(bid, true))}
                      </Fragment>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </Panel>

        {/* Buy left, Sell right; stacked up/down on mobile. Both
            boxes locked to the exact same size, each with 50/50
            Instant | Bids tabs at the top. Buy Instant picks a
            listed lot (Select Lot, own offers hidden, lowest
            first) with Coin / Offer / Price Lot rows. Buy Bids
            places a bid at a price with Floor / Listed Bids /
            Balance rows. Sell Instant lists a lot with Receive /
            Listed Lots rows. Sell Bids accepts a bid (Select
            Bid, own bids hidden, highest first) with Coin /
            Offer / Receive rows. */}
        <div className="grid shrink-0 gap-3 md:min-h-[25rem] md:flex-1 md:grid-cols-2">
          <Panel
            title="Buy"
            className="flex min-h-[25rem] flex-col md:h-full"
            bodyClassName="flex min-h-0 flex-1 flex-col"
            right={
              <span className="font-mono text-[11px] text-[#93a5bd]">
                {token.ticker} / XCH
              </span>
            }
          >
            <div role="tablist" aria-label="Buy mode" className="mb-3 grid grid-cols-2 border border-[#2b3d5a]">
              {(["instant", "bids"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  aria-selected={tradeBuyMode === mode}
                  className={`h-10 min-w-0 truncate px-2 font-mono text-sm font-bold ${
                    tradeBuyMode === mode
                      ? "bg-[#d9e96f] text-[#34445e]"
                      : "bg-transparent text-[#93a5bd] hover:text-[#e8eef5]"
                  }`}
                  onClick={() => setTradeBuyMode(mode)}
                >
                  {mode === "instant" ? "Instant" : "Bids"}
                </button>
              ))}
            </div>
            {tradeBuyMode === "instant" ? (
              <>
                {hasToken && !buyOffer ? (
                  <div className="xia-empty-state px-2">
                    <p className="text-center font-mono text-sm text-[#93a5bd]">
                      {asks.length === 0
                        ? `No sell offers for ${token.ticker} yet.`
                        : "Only your sell offers listed."}
                    </p>
                  </div>
                ) : (
                  <div className="flex min-h-0 flex-1 flex-col gap-3">
                    <div>
                      <div className={`${labelCls} leading-tight`}>Lot</div>
                      <button
                        type="button"
                        disabled={!buyOffer}
                        aria-haspopup="dialog"
                        aria-expanded={tradeBuyLotMenuOpen}
                        aria-label={
                          buyOffer
                            ? `Select lot, current ${fmtInt(buyOffer.amount)} ${buyOffer.ticker} at ${fmtPrice(buyOffer.priceXch)} XCH`
                            : `Select lot, no ${token.ticker} sell offers`
                        }
                        onClick={() => setTradeBuyLotMenuOpen(true)}
                        className="flex h-11 w-full items-center border border-[#2b3d5a] bg-[#101c2d] px-3 text-left font-mono text-sm font-bold text-[#e8eef5] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {buyOffer ? (
                          <>
                            {fmtInt(buyOffer.amount)}
                            <span className="ml-1.5 text-[#d9e96f]">
                              {buyOffer.ticker}
                            </span>
                          </>
                        ) : (
                          "-"
                        )}
                      </button>
                    </div>
                    <div className="flex min-h-0 flex-1 flex-col justify-center gap-2.5">
                      {detailRow("Coin", buyOffer ? trunc(buyOffer.coinId, 12) : "-")}
                      <div className="flex items-center justify-between gap-2 font-mono text-sm">
                        <span className="shrink-0 text-[#93a5bd]">Offer</span>
                        <span className="flex min-w-0 items-center gap-1">
                          <span
                            title={buyOffer?.offerString}
                            className="min-w-0 truncate text-right font-bold text-[#e8eef5]"
                          >
                            {buyOffer ? trunc(buyOffer.offerString, 13) : "-"}
                          </span>
                          <button
                            type="button"
                            disabled={!buyOffer}
                            className={`flex h-8 min-h-0 w-8 shrink-0 items-center justify-center bg-transparent outline-none transition-colors [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:outline-none active:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
                              buyOffer && tradeCopiedOfferId === buyOffer.id
                                ? "text-[#d9e96f]"
                                : "text-[#93a5bd]"
                            }`}
                            aria-label={
                              buyOffer && tradeCopiedOfferId === buyOffer.id
                                ? "Offer copied"
                                : "Copy offer"
                            }
                            title={
                              buyOffer && tradeCopiedOfferId === buyOffer.id
                                ? "Copied"
                                : "Copy"
                            }
                            aria-live="polite"
                            onClick={() => {
                              if (buyOffer) void copyTradeOffer(buyOffer);
                            }}
                          >
                            <svg
                              width="16"
                              height="16"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <rect x="9" y="9" width="12" height="12" rx="2" />
                              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                            </svg>
                          </button>
                        </span>
                      </div>
                      {detailRow(
                        "Price Lot",
                        buyOffer ? `${fmtPrice(buyOffer.priceXch)} XCH` : "-",
                      )}
                    </div>
                  </div>
                )}
                <div className="mt-auto pt-3">
                  {buyOffer && buyOffer.priceXch > balanceXch && (
                    <p className="mb-2 font-mono text-xs font-bold text-[#d9e96f]">
                      Insufficient XCH balance.
                    </p>
                  )}
                  {tradeBuyError && (
                    <p role="status" className="mb-2 font-mono text-xs font-bold text-[#d9e96f]">
                      {tradeBuyError}
                    </p>
                  )}
                  <button
                    type="button"
                    className={tradeBtnCls}
                    aria-label={
                      tradeBuyPhase === "view"
                        ? "View on History"
                        : buyOffer
                          ? `Buy ${fmtInt(buyOffer.amount)} ${buyOffer.ticker} for ${fmtPrice(buyOffer.priceXch)} XCH`
                          : `Buy ${token.ticker}, no sell offers`
                    }
                    aria-live="polite"
                    disabled={
                      tradeBuyPhase !== "view" &&
                      (!buyOffer ||
                        buyOffer.priceXch > balanceXch ||
                        !walletConnected)
                    }
                    onClick={() => submitTradeBuy()}
                  >
                    {tradeBuyPhase === "confirm"
                      ? "Confirm in Wallet..."
                      : tradeBuyPhase === "processing"
                        ? "Buying..."
                        : tradeBuyPhase === "view"
                          ? "View on History"
                          : tradeBuyPhase === "rejected"
                            ? "Rejected"
                            : buyOffer
                              ? `Buy ${fmtInt(buyOffer.amount)} ${buyOffer.ticker}`
                              : `Buy ${token.ticker}`}
                  </button>
                </div>
              </>
            ) : (
              <form
                onSubmit={submitPlaceBid}
                noValidate
                className="flex min-h-0 flex-1 flex-col"
              >
                <div className="flex min-h-0 flex-1 flex-col gap-3">
                  <div>
                    <label className={`${labelCls} leading-tight`} htmlFor="trade-bid-price">
                      Price (XCH per Lot)
                    </label>
                    <input
                      id="trade-bid-price"
                      aria-label="Bid price in XCH per lot"
                      disabled={!hasToken}
                      className={`${inputCls} h-11${tradeBidShake ? " xia-shake" : ""}`}
                      inputMode="decimal"
                      placeholder={hasToken ? "Price (XCH per lot)" : "-"}
                      value={tradeBidPrice}
                      onChange={(e) => {
                        setTradeBidPrice(e.target.value);
                        setTradeBidShake(false);
                      }}
                    />
                  </div>
                  <div className="flex min-h-0 flex-1 flex-col justify-center gap-2.5">
                    {detailRow(
                      "Floor",
                      token.floorXch === null
                        ? hasToken
                          ? "No offers yet"
                          : "-"
                        : `${fmtPrice(token.floorXch)} XCH`,
                    )}
                    <div className="flex h-8 items-center [&>*]:w-full">{detailRow("Listed Bids", fmtInt(openBids.length))}</div>
                    {detailRow(
                      "Balance",
                      `${balanceXch > 0 && balanceXch < 0.00005 ? fmtTiny(balanceXch) : balanceXch.toFixed(4)} XCH`,
                    )}
                  </div>
                </div>
                <div className="pt-3">
                  {Number(tradeBidPrice) > 0 && Number(tradeBidPrice) > balanceXch && (
                    <p className="mb-2 font-mono text-xs font-bold text-[#d9e96f]">
                      Insufficient XCH balance.
                    </p>
                  )}
                  {tradeBuyError && (
                    <p role="status" className="mb-2 font-mono text-xs font-bold text-[#d9e96f]">
                      {tradeBuyError}
                    </p>
                  )}
                  <button
                    type="submit"
                    className={tradeBtnCls}
                    aria-label={
                      tradeBidPhase === "view"
                        ? "View on History"
                        : `Place bid for ${fmtInt(token.mintLot)} ${token.ticker}`
                    }
                    aria-live="polite"
                    disabled={
                      tradeBidPhase !== "view" &&
                      (!hasToken ||
                        !walletConnected ||
                        (Number(tradeBidPrice) > 0 &&
                          Number(tradeBidPrice) > balanceXch))
                    }
                  >
                    {tradeBidPhase === "confirm"
                      ? "Confirm in Wallet..."
                      : tradeBidPhase === "processing"
                        ? "Placing..."
                        : tradeBidPhase === "view"
                          ? "View on History"
                          : tradeBidPhase === "rejected"
                            ? "Rejected"
                            : "Place Bid"}
                  </button>
                </div>
              </form>
            )}
          </Panel>

          <Panel
            title="Sell"
            className="flex min-h-[25rem] flex-col md:h-full"
            bodyClassName="flex min-h-0 flex-1 flex-col"
            right={
              <span className="font-mono text-[11px] text-[#93a5bd]">
                {token.ticker} / XCH
              </span>
            }
          >
            <div role="tablist" aria-label="Sell mode" className="mb-3 grid grid-cols-2 border border-[#2b3d5a]">
              {(["instant", "bids"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  aria-selected={tradeSellMode === mode}
                  className={`h-10 min-w-0 truncate px-2 font-mono text-sm font-bold ${
                    tradeSellMode === mode
                      ? "bg-[#d9e96f] text-[#34445e]"
                      : "bg-transparent text-[#93a5bd] hover:text-[#e8eef5]"
                  }`}
                  onClick={() => setTradeSellMode(mode)}
                >
                  {mode === "instant" ? "Instant" : "Bids"}
                </button>
              ))}
            </div>
            {tradeSellMode === "bids" ? (
              <>
                {hasToken && (!selectedBid || !sellCoin) ? (
                  <div className="xia-empty-state px-2">
                    <p className="text-center font-mono text-sm text-[#93a5bd]">
                      {!selectedBid
                        ? openBids.length === 0
                          ? `No buy offers for ${token.ticker} yet.`
                          : "Only your bids listed."
                        : sellPopupLots.length === 0
                          ? `No ${token.ticker} lots to sell.`
                          : "All lots listed. Cancel a listing to accept a bid."}
                    </p>
                  </div>
                ) : (
                  <div className="flex min-h-0 flex-1 flex-col gap-3">
                    <div>
                      <div className={`${labelCls} leading-tight`}>Bid</div>
                      <button
                        type="button"
                        disabled={!selectedBid}
                        aria-haspopup="dialog"
                        aria-expanded={tradeBidMenuOpen}
                        aria-label={
                          selectedBid
                            ? `Select bid, current ${fmtInt(selectedBid.amount)} ${selectedBid.ticker} at ${fmtPrice(selectedBid.priceXch)} XCH`
                            : `Select bid, no ${token.ticker} buy offers`
                        }
                        onClick={() => setTradeBidMenuOpen(true)}
                        className="flex h-11 w-full items-center border border-[#2b3d5a] bg-[#101c2d] px-3 text-left font-mono text-sm font-bold text-[#e8eef5] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {selectedBid ? (
                          <>
                            {fmtInt(selectedBid.amount)}
                            <span className="ml-1.5 text-[#d9e96f]">
                              {selectedBid.ticker}
                            </span>
                          </>
                        ) : (
                          "-"
                        )}
                      </button>
                    </div>
                    <div className="flex min-h-0 flex-1 flex-col justify-center gap-2.5">
                      {detailRow("Coin", sellCoin ? trunc(sellCoin.coinId, 12) : "-")}
                      <div className="flex h-8 items-center [&>*]:w-full">{detailRow("Offer", selectedBid ? `#${selectedBid.id}` : "-")}</div>
                      {detailRow(
                        "Receive",
                        selectedBid ? `${fmtPrice(selectedBid.priceXch)} XCH` : "-",
                      )}
                    </div>
                  </div>
                )}
                <div className="mt-auto pt-3">
                  {tradeSellError && (
                    <p role="status" className="mb-2 font-mono text-xs font-bold text-[#d9e96f]">
                      {tradeSellError}
                    </p>
                  )}
                  <button
                    type="button"
                    className={tradeBtnCls}
                    aria-label={
                      tradeAcceptPhase === "view"
                        ? "View on History"
                        : selectedBid
                          ? `Accept bid ${fmtInt(selectedBid.amount)} ${selectedBid.ticker} for ${fmtPrice(selectedBid.priceXch)} XCH`
                          : `Accept bid, no ${token.ticker} buy offers`
                    }
                    aria-live="polite"
                    disabled={
                      tradeAcceptPhase !== "view" &&
                      (!selectedBid || !sellCoin || !walletConnected)
                    }
                    onClick={() => submitAcceptBid()}
                  >
                    {tradeAcceptPhase === "confirm"
                      ? "Confirm in Wallet..."
                      : tradeAcceptPhase === "processing"
                        ? "Accepting..."
                        : tradeAcceptPhase === "view"
                          ? "View on History"
                          : tradeAcceptPhase === "rejected"
                            ? "Rejected"
                            : "Accept Bid"}
                  </button>
                </div>
              </>
            ) : hasToken && sellPopupLots.length === 0 ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="xia-empty-state px-2">
                  <p className="text-center font-mono text-sm text-[#93a5bd]">
                    No {token.ticker} lots to sell.
                  </p>
                </div>
                <div className="pt-3">
                  <button
                    type="button"
                    className={tradeBtnCls}
                    disabled
                    aria-label={`Sell ${token.ticker}, no lots in wallet`}
                  >
                    Sell {token.ticker}
                  </button>
                </div>
              </div>
            ) : (
              <form
                onSubmit={submitTradeSell}
                noValidate
                className="flex min-h-0 flex-1 flex-col"
              >
                <div className="flex min-h-0 flex-1 flex-col gap-3">
                  <div>
                    <div className={`${labelCls} leading-tight`}>Lot</div>
                    <button
                      type="button"
                      disabled={!displaySellCoin}
                      aria-haspopup="dialog"
                      aria-expanded={tradeLotMenuOpen}
                      aria-label={
                        displaySellCoin
                          ? `Select lot, current ${fmtInt(displaySellCoin.amount)} ${displaySellCoin.ticker}${allSellLotsListed ? ", already listed" : ""}`
                          : `Select lot, no ${token.ticker} lots in wallet`
                      }
                      onClick={() => setTradeLotMenuOpen(true)}
                      className="flex h-11 w-full items-center border border-[#2b3d5a] bg-[#101c2d] px-3 text-left font-mono text-sm font-bold text-[#e8eef5] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {displaySellCoin ? (
                        <>
                          {fmtInt(displaySellCoin.amount)}
                          <span className="ml-1.5 text-[#d9e96f]">
                            {displaySellCoin.ticker}
                          </span>
                          {allSellLotsListed && (
                            <span className="ml-auto text-[11px] font-bold text-[#93a5bd]">
                              Listed
                            </span>
                          )}
                        </>
                      ) : (
                        "-"
                      )}
                    </button>
                  </div>
                  <div>
                    <label className={`${labelCls} leading-tight`} htmlFor="trade-sell-price">
                      Price (XCH per Lot)
                    </label>
                    <div className="relative">
                      <input
                        {...FIELDS.listOffer.priceXch}
                        id="trade-sell-price"
                        aria-label="Sell price in XCH per lot"
                        disabled={!sellCoin}
                        className={`${inputCls} h-11 pr-[6rem]${tradeSellShake ? " xia-shake" : ""}`}
                        inputMode="decimal"
                        placeholder={displaySellCoin ? "Price (XCH per lot)" : "-"}
                        value={
                          sellCoin
                            ? sellPriceValue
                            : displayListedOffer
                              ? String(displayListedOffer.priceXch)
                              : ""
                        }
                        onChange={(e) => {
                          setTradeSellPrice(e.target.value);
                          setTradeSellShake(false);
                        }}
                      />
                      <div className="absolute right-1 top-1/2 flex -translate-y-1/2 gap-1">
                        <button
                          type="button"
                          className={tradeTextBtnCls}
                          aria-label={`Set sell price to last price ${fmtPrice(token.lastPriceXch)} XCH`}
                          disabled={!sellCoin || token.lastPriceXch <= 0}
                          onClick={() => {
                            setTradeSellPrice(String(token.lastPriceXch));
                            setTradeSellShake(false);
                            setTradeSellError("");
                          }}
                        >
                          Last
                        </button>
                        <button
                          type="button"
                          className={tradeTextBtnCls}
                          aria-label={`Set sell price to floor price ${
                            token.floorXch === null ? "none" : `${fmtPrice(token.floorXch)} XCH`
                          }`}
                          disabled={!sellCoin || token.floorXch === null}
                          onClick={() => {
                            if (token.floorXch === null) return;
                            setTradeSellPrice(String(token.floorXch));
                            setTradeSellShake(false);
                            setTradeSellError("");
                          }}
                        >
                          Floor
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="flex min-h-0 flex-1 flex-col justify-center gap-2.5">
                    {detailRow(
                      "Receive",
                      sellCoin && Number.isFinite(sellPriceNum) && sellPriceNum > 0
                        ? `${fmtPrice(sellPriceNum)} XCH`
                        : displayListedOffer
                          ? `${fmtPrice(displayListedOffer.priceXch)} XCH`
                          : hasToken
                            ? "Enter a price"
                            : "-",
                    )}
                    {detailRow(
                      "Listed Lots",
                      `${myListed.length} ${myListed.length === 1 ? "Lot" : "Lots"}`,
                    )}
                  </div>
                </div>
                <div className="pt-3">
                  {tradeSellError && (
                    <p role="status" className="mb-2 font-mono text-xs font-bold text-[#d9e96f]">
                      {tradeSellError}
                    </p>
                  )}
                  <button
                    type="submit"
                    className={tradeBtnCls}
                    disabled={
                      tradeSellPhase !== "view" &&
                      (!sellCoin || !walletConnected)
                    }
                    aria-label={
                      tradeSellPhase === "view"
                        ? "View on History"
                        : sellCoin
                          ? `Sell ${fmtInt(sellCoin.amount)} ${sellCoin.ticker} as an offer`
                          : displaySellCoin
                            ? `Sell ${fmtInt(displaySellCoin.amount)} ${displaySellCoin.ticker}, already listed`
                            : `Sell ${token.ticker}, no lots in wallet`
                    }
                    aria-live="polite"
                  >
                    {tradeSellPhase === "confirm"
                      ? "Confirm in Wallet..."
                      : tradeSellPhase === "processing"
                        ? "Listing..."
                        : tradeSellPhase === "view"
                          ? "View on History"
                          : tradeSellPhase === "rejected"
                            ? "Rejected"
                            : displaySellCoin
                              ? `Sell ${fmtInt(displaySellCoin.amount)} ${displaySellCoin.ticker}`
                              : `Sell ${token.ticker}`}
                  </button>
                </div>
              </form>
            )}
          </Panel>
        </div>

        {/* Select Lot popup: same box size as Select Token,
            mobile and desktop alike — 5 lines in view, one lot
            per line on mobile and two per line on desktop, card
            list scrolls inside — but no search bar, so its cards
            stretch taller to fill the same box (.xia-select-lot-list
            in theme.css). Each card: ticker top-left, name
            underneath it; amount over the right, block underneath
            the amount. A lot that is already listed is dim and
            cannot be selected. */}
        {tradeLotMenuOpen && (
          <div
            className="xia-trade-popup-overlay fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
            onClick={() => setTradeLotMenuOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Select lot"
              className="xia-popup-in xia-select-token-popup flex w-full flex-col border border-[#3a4f6e] bg-[#0a121f] shadow-lg"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-[#2b3d5a] px-3 py-2">
                <span className="font-mono text-[11px] font-bold text-[#d9e96f]">
                  Select Lot
                </span>
                <button
                  type="button"
                  aria-label="Close lot list"
                  onClick={() => setTradeLotMenuOpen(false)}
                  className="flex h-8 w-8 items-center justify-center border border-[#3a4f6e] font-mono text-sm font-bold text-[#e8eef5]"
                >
                  ✕
                </button>
              </div>
              <div className="xia-select-token-list xia-select-lot-list min-h-0 flex-1 content-start overflow-y-auto p-3">
                {sellPopupLots.length === 0 && (
                  <p className="xia-empty-state col-span-full h-full min-h-[26.125rem] font-mono text-sm text-[#93a5bd]">
                    No {token.ticker} lots to sell.
                  </p>
                )}
                {sellPopupLots.map((coin) => {
                  const listed = listedCoinIds.has(coin.id);
                  return (
                  <button
                    key={coin.id}
                    type="button"
                    disabled={listed}
                    aria-current={sellCoin?.id === coin.id ? true : undefined}
                    aria-label={`Select lot ${fmtInt(coin.amount)} ${coin.ticker}, ${token.name}, block ${fmtInt(coin.createdHeight)}${listed ? ", already listed" : ""}`}
                    onClick={() => {
                      if (listed) return;
                      setTradeSellCoinId(coin.id);
                      setTradeSellError("");
                      setTradeLotMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-3 border px-3 py-3 text-left ${
                      listed
                        ? "cursor-not-allowed border-[#2b3d5a] bg-[#101c2d] opacity-40"
                        : sellCoin?.id === coin.id
                          ? "border-[#d9e96f] bg-[#1c2f4d]"
                          : "border-[#2b3d5a] bg-[#101c2d]"
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-base font-bold leading-tight text-[#d9e96f]">
                        {coin.ticker}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[11px] leading-tight text-[#93a5bd]">
                        {token.name}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end justify-center text-right">
                      <span className="font-mono text-base font-bold leading-tight text-[#e8eef5]">
                        {fmtInt(coin.amount)}
                      </span>
                      <span className="mt-0.5 font-mono text-[11px] leading-tight text-[#93a5bd]">
                        Block {fmtInt(coin.createdHeight)}
                      </span>
                    </span>
                  </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Buy Instant Select Lot popup: every other wallet's
            sell offer, each offer its own card, lowest price at
            the top. Own offers never show. Card subtext is the
            Maker address; right side amount over Price. */}
        {tradeBuyLotMenuOpen && (
          <div
            className="xia-trade-popup-overlay fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
            onClick={() => setTradeBuyLotMenuOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Select lot"
              className="xia-popup-in xia-select-token-popup flex w-full flex-col border border-[#3a4f6e] bg-[#0a121f] shadow-lg"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-[#2b3d5a] px-3 py-2">
                <span className="font-mono text-[11px] font-bold text-[#d9e96f]">
                  Select Lot
                </span>
                <button
                  type="button"
                  aria-label="Close lot list"
                  onClick={() => setTradeBuyLotMenuOpen(false)}
                  className="flex h-8 w-8 items-center justify-center border border-[#3a4f6e] font-mono text-sm font-bold text-[#e8eef5]"
                >
                  ✕
                </button>
              </div>
              <div className="xia-select-token-list xia-select-lot-list min-h-0 flex-1 content-start overflow-y-auto p-3">
                {buyable.length === 0 && (
                  <p className="xia-empty-state col-span-full h-full min-h-[26.125rem] font-mono text-sm text-[#93a5bd]">
                    No sell offers for {token.ticker} yet.
                  </p>
                )}
                {buyable.map((offer) => (
                  <button
                    key={offer.id}
                    type="button"
                    aria-current={buyOffer?.id === offer.id ? true : undefined}
                    aria-label={`Select lot ${fmtInt(offer.amount)} ${offer.ticker}, maker ${shortAddress(offer.sellerAddress)}, price ${fmtPrice(offer.priceXch)} XCH`}
                    onClick={() => {
                      setTradeBuyOfferId(offer.id);
                      setTradeBuyError("");
                      setTradeBuyLotMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-3 border px-3 py-3 text-left ${
                      buyOffer?.id === offer.id
                        ? "border-[#d9e96f] bg-[#1c2f4d]"
                        : "border-[#2b3d5a] bg-[#101c2d]"
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-base font-bold leading-tight text-[#d9e96f]">
                        {offer.ticker}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[11px] leading-tight text-[#93a5bd]">
                        Maker {shortAddress(offer.sellerAddress)}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end justify-center text-right">
                      <span className="font-mono text-base font-bold leading-tight text-[#e8eef5]">
                        {fmtInt(offer.amount)}
                      </span>
                      <span className="mt-0.5 font-mono text-[11px] leading-tight text-[#93a5bd]">
                        Price {fmtPrice(offer.priceXch)} XCH
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Sell Bids Select Bid popup: every other wallet's bid,
            each bid its own card, highest price at the top. Own
            bids never show. */}
        {tradeBidMenuOpen && (
          <div
            className="xia-trade-popup-overlay fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
            onClick={() => setTradeBidMenuOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Select bid"
              className="xia-popup-in xia-select-token-popup flex w-full flex-col border border-[#3a4f6e] bg-[#0a121f] shadow-lg"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-[#2b3d5a] px-3 py-2">
                <span className="font-mono text-[11px] font-bold text-[#d9e96f]">
                  Select Bid
                </span>
                <button
                  type="button"
                  aria-label="Close bid list"
                  onClick={() => setTradeBidMenuOpen(false)}
                  className="flex h-8 w-8 items-center justify-center border border-[#3a4f6e] font-mono text-sm font-bold text-[#e8eef5]"
                >
                  ✕
                </button>
              </div>
              <div className="xia-select-token-list xia-select-lot-list min-h-0 flex-1 content-start overflow-y-auto p-3">
                {acceptBids.length === 0 && (
                  <p className="xia-empty-state col-span-full h-full min-h-[26.125rem] font-mono text-sm text-[#93a5bd]">
                    No buy offers for {token.ticker} yet.
                  </p>
                )}
                {acceptBids.map((bid) => (
                  <button
                    key={bid.id}
                    type="button"
                    aria-current={selectedBid?.id === bid.id ? true : undefined}
                    aria-label={`Select bid ${fmtInt(bid.amount)} ${bid.ticker}, maker ${shortAddress(bid.buyerAddress)}, price ${fmtPrice(bid.priceXch)} XCH`}
                    onClick={() => {
                      setTradeSelectedBidId(bid.id);
                      setTradeSellError("");
                      setTradeBidMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-3 border px-3 py-3 text-left ${
                      selectedBid?.id === bid.id
                        ? "border-[#d9e96f] bg-[#1c2f4d]"
                        : "border-[#2b3d5a] bg-[#101c2d]"
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-base font-bold leading-tight text-[#d9e96f]">
                        {bid.ticker}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[11px] leading-tight text-[#93a5bd]">
                        Maker {shortAddress(bid.buyerAddress)}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end justify-center text-right">
                      <span className="font-mono text-base font-bold leading-tight text-[#e8eef5]">
                        {fmtInt(bid.amount)}
                      </span>
                      <span className="mt-0.5 font-mono text-[11px] leading-tight text-[#93a5bd]">
                        Price {fmtPrice(bid.priceXch)} XCH
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Trade History underneath, same style as the order
            book: title header row, every title and value centered
            in its column, compact rows. Columns Action, Ticker,
            Amount, Value, Buyer, Seller, Block, Date, Status.
            Value is the XCH paid on BUY/SELL, "-" on CANCEL.
            Buyer and
            Seller are short xch addresses, never names. The table
            fills the panel so Status is always at the far right
            on desktop; on a small screen it scrolls left/right
            when the columns do not fit. Block
            is lime, no underline, and opens that block on
            Spacescan. Pending (mempool) and Failed rows have no
            block yet. Header and rows are one table in one
            scroller (.xia-trade-history-scroll in theme.css),
            exactly like Explorer, so the vertical scrollbar sits
            at the visible right edge and the horizontal one at
            the bottom — never at the far end of the wide table
            off-screen. The empty
            state keeps that same box with its text centered, so
            the panel never shrinks; rows are locked to 2.0625rem
            so no partial row peeks. */}
        <Panel title="Trade History" className="flex min-h-[16rem] flex-1 flex-col" bodyClassName="flex min-h-0 flex-1 flex-col">
          {history.length === 0 ? (
            /* Empty state uses the SAME one scroller as rows and
               Explorer: header + empty text in one wide table, so
               the horizontal scrollbar sits at the bottom of the
               box, never under the header titles. Empty text is
               sticky one visible width wide, centered on mobile. */
            <div className="xia-trade-history-scroll">
              <div className="xia-trade-history-table min-w-[66rem]">
                <div className="xia-history-grid border-b border-[#2b3d5a] px-2 pb-1.5 text-center font-mono text-[9px] tracking-tight text-[#93a5bd] sm:text-[11px]">
                  <span className="whitespace-nowrap">Type</span>
                  <span className="whitespace-nowrap">Ticker</span>
                  <span className="whitespace-nowrap">Amount</span>
                  <span className="whitespace-nowrap">Value</span>
                  <span className="whitespace-nowrap">Buyer</span>
                  <span className="whitespace-nowrap">Seller</span>
                  <span className="whitespace-nowrap">Block</span>
                  <span className="whitespace-nowrap">Date</span>
                  <span className="whitespace-nowrap">Status</span>
                </div>
                <div className="xia-trade-history-empty xia-empty-state px-2">
                  <p className="text-center font-mono text-sm text-[#93a5bd]">
                    No trades yet for {token.ticker}.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="xia-trade-history-scroll">
              <div className="xia-trade-history-table min-w-[66rem]">
                <div className="xia-history-grid border-b border-[#2b3d5a] px-2 pb-1.5 text-center font-mono text-[9px] tracking-tight text-[#93a5bd] sm:text-[11px]">
                  <span className="whitespace-nowrap">Type</span>
                  <span className="whitespace-nowrap">Ticker</span>
                  <span className="whitespace-nowrap">Amount</span>
                  <span className="whitespace-nowrap">Value</span>
                  <span className="whitespace-nowrap">Buyer</span>
                  <span className="whitespace-nowrap">Seller</span>
                  <span className="whitespace-nowrap">Block</span>
                  <span className="whitespace-nowrap">Date</span>
                  <span className="whitespace-nowrap">Status</span>
                </div>
                {history.map((row) => (
                    <div
                      key={row.key}
                      ref={(el) => {
                        if (!row.key.startsWith("pending-")) return;
                        if (el) tradeHistoryRefs.current.set(row.key, el);
                        else tradeHistoryRefs.current.delete(row.key);
                      }}
                      tabIndex={row.key.startsWith("pending-") ? -1 : undefined}
                      data-pending-tx={
                        row.key.startsWith("pending-") ? row.key : undefined
                      }
                      onClick={(e)=>{if((e.target as HTMLElement).closest("a,button"))return;if(tradeHistorySel?.key===row.key){setTradeHistorySel(null);setTradeFocusTxId(null);}else{setTradeFocusTxId(null);setTradeHistorySel({key:row.key,slug:tokenSlug(token),type:row.action.toLowerCase().replace(" ","-"),status:row.status.toLowerCase(),date:row.at?new Date(row.at).toISOString().slice(0,10):null});}}}
                      className={`xia-history-grid h-[2.0625rem] cursor-pointer border-b border-[#1d2c44] px-2 py-1.5 outline-none last:border-b-0${tradeFocusTxId === row.key || tradeHistorySel?.key===row.key ? " xia-explorer-focused" : ""}`}
                    >
                      <span className="whitespace-nowrap text-center font-mono text-sm font-bold text-[#d9e96f]">
                        {row.action}
                      </span>
                      <span className="whitespace-nowrap text-center font-mono text-sm font-bold text-[#e8eef5]">
                        {row.ticker}
                      </span>
                      <span className="whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#e8eef5]">
                        {fmtInt(row.amount)}
                      </span>
                      <span
                        className={`whitespace-nowrap text-center font-mono text-sm tabular-nums ${
                          row.valueXch === null
                            ? "text-[#93a5bd]"
                            : "text-[#e8eef5]"
                        }`}
                      >
                        {fmtValue(row.valueXch)}
                      </span>
                      <span className="whitespace-nowrap text-center font-mono text-sm text-[#93a5bd]">
                        {row.buyer}
                      </span>
                      <span className="whitespace-nowrap text-center font-mono text-sm text-[#93a5bd]">
                        {row.seller}
                      </span>
                      <span className="whitespace-nowrap text-center font-mono text-sm tabular-nums">
                        {row.block === null ? (
                          <span className="text-[#93a5bd]">—</span>
                        ) : (
                          <a
                            href={
                              row.coinId
                                ? `https://www.spacescan.io/coin/${row.coinId}`
                                : `https://www.spacescan.io/block/${row.block}`
                            }
                            target="_blank"
                            rel="noreferrer"
                            aria-label={
                              row.coinId
                                ? `${row.action} coin at block ${row.block} on Spacescan`
                                : `Block ${row.block} on Spacescan`
                            }
                            className="text-[#d9e96f] no-underline"
                          >
                            {row.block}
                          </a>
                        )}
                      </span>
                      <span className="whitespace-nowrap text-center font-mono text-sm tabular-nums text-[#93a5bd]">
                        {row.at !== null && Number.isFinite(row.at)
                          ? fmtDateTime(new Date(row.at))
                          : "—"}
                      </span>
                      <span
                        className={`whitespace-nowrap text-center font-mono text-sm ${
                          row.status === "Success"
                            ? "text-[#d9e96f]"
                            : row.status === "Pending"
                              ? "text-[#93a5bd] xia-pending-blink"
                              : "font-bold text-[#e8eef5]"
                        }`}
                      >
                        {row.status}
                      </span>
                    </div>
                ))}
              </div>
            </div>
          )}
        </Panel>
      </div>
    );
  };

  // ------------------------------------------------------------- EXPLORER
  // Real-explorer layout: search on top, four same-size stats,
  // then Latest Block, Latest Transactions and Latest Tokens, each
  // a centered table locked to exactly the same box size — header
  // plus 5 value rows on mobile, 7 on desktop — with header and
  // values scrolling together inside the box, up/down and
  // sideways on a small screen. An empty section keeps the same
  // size with its text centered.
  // Clickable text is lime with no
  // underline: block heights, hashes, transaction addresses and
  // deployer addresses open Spacescan; a Latest Tokens ticker
  // opens its inspector
  // popup, Minted opens Mint focused on that token, and a floor
  // opens Trade set to that token. Everything else is plain text.
  const renderExplorer = () => {
    const q = explorerSearch.trim().toLowerCase();
    const marketcapXch = data.tokens.reduce((sum, t) => sum + t.volumeXch, 0);
    const price = chiaPrice.data;

    // Latest real Chia blocks, continuous from the peak, newest
    // first — every block, not only blocks with inscriptions.
    // Inscriptions counts deploy + mint events in that block:
    // a token deployed there counts 1, each lot minted there
    // (lineage depth 0) counts 1. Transfer/buy descendants do
    // not recount. A block with none reads 0. Older XIA activity
    // heights stay in the set so search can still find them; the
    // 50-row slice keeps the unsearched list the latest 50. Hash
    // and time are the real header values from Coinset.
    const blockHeights = new Set<number>(
      data.height > 0
        ? Array.from({ length: 50 }, (_, i) => data.height - i).filter(
            (h) => h > 0,
          )
        : [],
    );
    const inscriptionsCreated = new Map<number, number>();
    const touchBlock = (height: number) => {
      if (!Number.isFinite(height) || height <= 0) return;
      blockHeights.add(height);
    };
    for (const coin of data.coins) {
      touchBlock(coin.createdHeight);
      if (coin.lineageDepth === 0)
        inscriptionsCreated.set(
          coin.createdHeight,
          (inscriptionsCreated.get(coin.createdHeight) ?? 0) + 1,
        );
      if (coin.spentHeight !== null) touchBlock(coin.spentHeight);
    }
    for (const offer of data.offers) {
      touchBlock(offer.createdHeight);
      if (offer.filledHeight !== null) touchBlock(offer.filledHeight);
      if (offer.cancelledHeight !== null) touchBlock(offer.cancelledHeight);
    }
    for (const bid of data.bids) {
      touchBlock(bid.createdHeight);
      if (bid.cancelledHeight !== null) touchBlock(bid.cancelledHeight);
      if (bid.filledHeight !== null) touchBlock(bid.filledHeight);
    }
    for (const token of data.tokens) {
      touchBlock(token.createdHeight);
      inscriptionsCreated.set(
        token.createdHeight,
        (inscriptionsCreated.get(token.createdHeight) ?? 0) + 1,
      );
    }
    for (const event of data.events) touchBlock(event.height);
    const recordByHeight = new Map(
      (blockRecords.data?.records ?? []).map((r) => [r.height, r]),
    );
    const blocks = [...blockHeights]
      .map((height) => {
        const record = recordByHeight.get(height);
        return {
          height,
          hash: record?.headerHash ?? null,
          inscriptions: inscriptionsCreated.get(height) ?? 0,
          at: record?.timestamp != null ? record.timestamp * 1000 : null,
        };
      })
      .sort((a, b) => b.height - a.height)
      .filter(
        (b) =>
          !q ||
          String(b.height).includes(q.replace(/,/g, "")) ||
          (b.hash?.toLowerCase().includes(q) ?? false),
      )
      .slice(0, 50);

    // Global transactions, full — every type, newest first, same
    // style as Trade History but one Address column instead of
    // Buyer and Seller: no type needs both, so Address is the
    // wallet behind the type, a short xch address, never a name:
    //   DEPLOY  a ticker was deployed (amount = max supply;
    //           address = deployer)
    //   MINT    an inscription coin was minted (parent_coin null;
    //           address = the wallet it was minted to; Value =
    //           mint price paid for the lot, "-" when free)
    //   SELL    a lot was listed as an offer (address = seller)
    //   BUY     an offer was bought / settled (address = buyer)
    //   CANCEL  an offer was cancelled (address = seller)
    // Pending mempool rows (every action button) sit on top of
    // this list with Status Pending blinking slowly and no
    // block yet; a rejected one stays as Failed. Once confirmed,
    // the derived Success row above replaces the pending row.
    // A filled offer therefore shows its SELL listing and its BUY
    // settlement at their own blocks; a cancelled offer shows its
    // SELL listing and its CANCEL. Dates for buy/cancel are the
    // stored settlement timestamps; deploy/mint/sell dates come
    // from the real block timestamp when Coinset has it, else the
    // block's age at Chia's ~18.75s block time.
    type TxRow = {
      key: string;
      type: string;
      ticker: string;
      amount: number;
      amountText?: string;
      valueXch: number | null;
      address: string;
      fullAddress: string | null;
      block: number | null;
      at: number;
      status: string;
      coinId: string;
      offerString: string;
      order: number;
      pendingId?: string;
    };
    const txAt = (block: number) => {
      const record = recordByHeight.get(block);
      if (record?.timestamp != null) return record.timestamp * 1000;
      return Date.now() - Math.max(0, data.height - block) * 18_750;
    };
    const tokenByTicker = new Map(data.tokens.map((t) => [t.ticker, t]));
    const txRows: TxRow[] = [
      ...data.tokens.map((t) => ({
        key: `deploy-${t.id}`,
        type: "DEPLOY" as const,
        ticker: t.ticker,
        amount: t.maxSupply,
        valueXch: null,
        address: shortAddress(t.deployerAddress),
        fullAddress: t.deployerAddress,
        block: t.createdHeight,
        at: txAt(t.createdHeight),
        status: "Success",
        coinId: "",
        offerString: "",
        order: t.id,
      })),
      ...data.coins
        .filter((c) => c.lineageDepth === 0)
        .map((c) => ({
          key: `mint-${c.id}`,
          type: "MINT" as const,
          ticker: c.ticker,
          amount: c.amount,
          // One coin = one lot, so Value is that lot's mint
          // price paid; a bulk mint's lots each carry their
          // share, summing to quantity x mint price. Free: "-".
          valueXch: mintValueXch(
            tokenByTicker.get(c.ticker)?.mintPriceMojos ?? 0,
          ),
          address: shortAddress(c.ownerAddress),
          fullAddress: c.ownerAddress,
          block: c.createdHeight,
          at: txAt(c.createdHeight),
          status: "Success",
          coinId: c.coinId,
          offerString: "",
          order: c.id,
        })),
      ...data.events
        .filter((e) => e.kind === "TRANSFER" || e.kind === "BURN")
        .map((e) => {
          const m = /^([\d,]+) ([A-Z0-9]+)/.exec(e.summary);
          const addr =
            e.kind === "TRANSFER"
              ? (e.summary.split("→ ")[1] ?? "-")
              : (e.summary.split("burned by ")[1] ?? "-");
          return {
            key: `event-${e.id}`,
            type: e.kind,
            ticker: m?.[2] ?? "",
            amount: m ? Number(m[1].replace(/,/g, "")) : 0,
            valueXch: null,
            address: addr,
            fullAddress: null,
            block: e.height,
            at: Date.parse(e.date),
            status: "Success",
            coinId: "",
            offerString: "",
            order: e.id,
          };
        }),
      ...data.offers.flatMap((o) => {
        const rows: TxRow[] = o.status === "filled" && o.createdHeight === o.filledHeight ? [] : [
          {
            key: `sell-${o.id}`,
            type: "SELL",
            ticker: o.ticker,
            amount: o.amount,
            valueXch: o.priceXch,
            address: shortAddress(o.sellerAddress),
            fullAddress: o.sellerAddress,
            block: o.createdHeight,
            at: txAt(o.createdHeight),
            status: "Success",
            coinId: o.coinId,
            offerString: o.offerString,
            order: o.id,
          },
        ];
        if (o.status === "filled") {
          const block = o.filledHeight ?? o.createdHeight;
          rows.push({
            key: `buy-${o.id}`,
            type: "BUY",
            ticker: o.ticker,
            amount: o.amount,
            valueXch: o.priceXch,
            address: shortAddress(o.buyerAddress ?? o.sellerAddress),
            fullAddress: o.buyerAddress ?? o.sellerAddress,
            block,
            at: Date.parse(o.historyAt),
            status: "Success",
            coinId: o.descendantCoinId ?? o.coinId,
            offerString: o.offerString,
            order: o.id,
          });
        }
        if (o.status === "cancelled") {
          const block = o.cancelledHeight ?? o.createdHeight;
          rows.push({
            key: `cancel-${o.id}`,
            type: "CANCEL",
            ticker: o.ticker,
            amount: o.amount,
            valueXch: null,
            address: shortAddress(o.sellerAddress),
            fullAddress: o.sellerAddress,
            block,
            at: Date.parse(o.historyAt),
            status: "Success",
            coinId: o.coinId,
            offerString: o.offerString,
            order: o.id,
          });
        }
        return rows;
      }),
    ];
    // Bid rows: BID when placed, CANCEL BID when cancelled.
    // A filled bid settles as the BUY/SELL offer rows above.
    for (const b of data.bids) {
      txRows.push({
        key: `bid-${b.id}`,
        type: "BID",
        ticker: b.ticker,
        amount: b.amount,
        valueXch: b.priceXch,
        address: shortAddress(b.buyerAddress),
        fullAddress: b.buyerAddress,
        block: b.createdHeight,
        at: txAt(b.createdHeight),
        status: "Success",
        coinId: "",
        offerString: "",
        order: b.id,
      });
      if (b.status === "cancelled") {
        const block = b.cancelledHeight ?? b.createdHeight;
        txRows.push({
          key: `cancel-bid-${b.id}`,
          type: "CANCEL BID",
          ticker: b.ticker,
          amount: b.amount,
          valueXch: b.priceXch,
          address: shortAddress(b.buyerAddress),
          fullAddress: b.buyerAddress,
          block,
          at: Date.parse(b.historyAt),
          status: "Success",
          coinId: "",
          offerString: "",
          order: b.id,
        });
      }
    }
    // Same-block order: a cancel/buy lands after its sell listing,
    // a mint after its deploy.
    const typeOrder: Record<string, number> = {
      DEPLOY: 0,
      MINT: 1,
      TRANSFER: 2,
      BURN: 2,
      SELL: 3,
      BID: 3,
      BUY: 4,
      CANCEL: 5,
      "CANCEL BID": 5,
    };
    const transactions = txRows
      .filter(
        (r) =>
          !q ||
          r.type.toLowerCase().includes(q) ||
          r.ticker.toLowerCase().includes(q) ||
          r.address.toLowerCase().includes(q) ||
          (r.fullAddress?.toLowerCase().includes(q) ?? false) ||
          r.coinId.toLowerCase().includes(q) ||
          r.offerString.toLowerCase().includes(q) ||
          String(r.block).includes(q.replace(/,/g, "")),
      )
      .sort(
        (a, b) =>
          (b.block ?? 0) - (a.block ?? 0) ||
          (typeOrder[b.type] ?? 0) - (typeOrder[a.type] ?? 0) ||
          b.order - a.order,
      );
    const pendingTransactions: TxRow[] = pendingTxs
      .filter((row) => row.explorerVisible !== false)
      .map((row) => ({
        key: row.id,
        type: row.explorerType,
        ticker: row.ticker,
        amount: row.amount,
        amountText: row.amountText,
        valueXch: row.valueXch,
        address: row.address,
        fullAddress: row.fullAddress,
        block: row.block,
        at: row.at,
        status: row.status,
        coinId: "",
        offerString: "",
        order: row.at,
        pendingId: row.id,
      }))
      .filter(
        (r) =>
          !q ||
          r.type.toLowerCase().includes(q) ||
          r.ticker.toLowerCase().includes(q) ||
          r.address.toLowerCase().includes(q) ||
          (r.fullAddress?.toLowerCase().includes(q) ?? false) ||
          r.status.toLowerCase().includes(q),
      )
      .sort((a, b) => b.at - a.at);
    const allTransactions = [
      ...pendingTransactions,
      ...transactions,
    ].slice(0, 50);

    const latestTokens = [...data.tokens]
      .sort((a, b) => b.createdHeight - a.createdHeight)
      .filter(
        (t) =>
          !q ||
          t.ticker.toLowerCase().includes(q) ||
          t.name.toLowerCase().includes(q) ||
          t.deployerAddress.toLowerCase().includes(q) ||
          String(t.createdHeight).includes(q.replace(/,/g, "")),
      );

    // A coin id / puzzle hash / owner address search surfaces the
    // matching inscription coins; tapping one opens its inspector
    // in Market.
    const matchingCoins = q
      ? data.coins
          .filter(
            (c) =>
              c.coinId.toLowerCase().includes(q) ||
              c.puzzleHash.toLowerCase().includes(q) ||
              c.ownerAddress.toLowerCase().includes(q),
          )
          .slice(0, 10)
      : [];

    // Inscriptions is the real total inscription count: every
    // token deployed counts 1, every lot minted counts 1 —
    // same deploy + mint counting as the Latest Block rows.
    // A deployed-but-unminted token therefore reads 1, not 0.
    const totalInscriptions =
      data.tokens.length +
      data.tokens.reduce((sum, t) => sum + t.mintedLots, 0);
    const stats: { label: string; value: string; blink?: boolean }[] = [
      {
        label: "Chia Price (USD)",
        blink: true,
        value:
          price?.usd != null
            ? `$${price.usd.toFixed(4)}`
            : chiaPrice.isPending
              ? "…"
              : "—",
      },
      { label: "Last Block", value: fmtInt(data.height), blink: true },
      { label: "Marketcap (XCH)", value: `${fmtVolume(marketcapXch)} XCH` },
      { label: "Inscriptions", value: fmtInt(totalInscriptions) },
    ];

    // Inspector popup for the Latest Tokens ticker that was
    // tapped: the newest live (unspent) inscription coin of that
    // token, its newest coin when none is live, or the template
    // list when nobody minted yet — never an empty popup.
    const popupToken = explorerTokenPopupTicker
      ? data.tokens.find((t) => t.ticker === explorerTokenPopupTicker)
      : undefined;
    const popupCoins = popupToken
      ? data.coins
          .filter((c) => c.ticker === popupToken.ticker)
          .sort(
            (a, b) =>
              b.createdHeight - a.createdHeight || b.id - a.id,
          )
      : [];
    const popupCoin =
      popupCoins.find((c) => c.spentHeight === null) ??
      popupCoins[0] ??
      (popupToken ? unmintedCoin(popupToken, popupToken.deployerAddress) : undefined);

    // Fixed 1.375rem header row, counted in the locked
    // .xia-explorer-list box height in theme.css.
    const headCls =
      "h-[1.375rem] border-b border-[#2b3d5a] px-2 text-center font-mono text-[9px] leading-none tracking-tight text-[#93a5bd] sm:text-[11px]";
    const cellCls =
      "whitespace-nowrap text-center font-mono text-sm tabular-nums";
    // Clickable text: lime only, never underlined.
    const linkCls =
      "text-[#d9e96f] no-underline outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#d9e96f]";
    const textBtnCls =
      "min-h-0 bg-transparent p-0 text-center font-mono text-sm tabular-nums text-[#d9e96f] no-underline outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#d9e96f]";
    const blockLink = (height: number, label: string) => (
      <a
        href={`https://www.spacescan.io/block/${height}`}
        target="_blank"
        rel="noreferrer"
        aria-label={`Block ${fmtInt(height)} on Spacescan`}
        className={linkCls}
      >
        {label}
      </a>
    );
    const addressLink = (
      address: string | null,
      label: string,
      role: string,
    ) =>
      address ? (
        <AddressLink address={address} label={label} onOpen={openAddress} className={linkCls} />
      ) : (
        <span className="text-[#93a5bd]">—</span>
      );

    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <input
          aria-label="Search explorer by ticker, coin id, block, address, or transaction"
          className={inputCls}
          placeholder="Search ticker / coin_id / block / address / tx"
          value={explorerSearch}
          onChange={(e) => setExplorerSearch(e.target.value)}
        />
        {/* Four same-size stats: 2 per line, 2 lines on mobile
            (never one scrollable line); one row of 4 on desktop. */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {stats.map((stat) => (
            <div
              key={stat.label}
              className="min-w-0 border border-[#2b3d5a] bg-[#0a121f] px-3 py-2"
            >
              <div className="font-mono text-[11px] text-[#93a5bd]">{stat.label}</div>
              <div className="truncate font-mono text-base font-bold text-[#d9e96f]">
                {stat.blink ? <BlinkValue value={stat.value} /> : stat.value}
              </div>
            </div>
          ))}
        </div>

        {matchingCoins.length > 0 && (
          <Panel title="Inscription Coins">
            <div>
              {matchingCoins.map((coin) => (
                <button
                  key={coin.id}
                  type="button"
                  aria-label={`Inspect coin ${fmtInt(coin.amount)} ${coin.ticker}, ${trunc(coin.coinId, 10)}`}
                  onClick={() => openCoinInspector(coin)}
                  className="block w-full border-b border-[#1d2c44] px-2 py-2 text-left last:border-b-0"
                >
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-[#e8eef5]">
                      {fmtInt(coin.amount)}{" "}
                      <span className="text-[#d9e96f]">{coin.ticker}</span>
                    </span>
                    <span className="font-mono text-[11px] text-[#93a5bd]">
                      {shortAddress(coin.ownerAddress)}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate font-mono text-[11px] text-[#93a5bd]">
                    {trunc(coin.coinId, 24)} · Block {fmtInt(coin.createdHeight)}
                  </span>
                </button>
              ))}
            </div>
          </Panel>
        )}

        <Panel title="Latest Block" className="flex min-h-[17rem] flex-1 flex-col" bodyClassName="flex min-h-0 flex-1 flex-col">
          {/* Locked same-size box: header and values are one table
              in one scroller and scroll together inside it,
              up/down and sideways. The empty text centers in the
              visible panel width, not the wide table. */}
          <div className="xia-explorer-list">
            <div className="xia-explorer-table min-w-[42rem]">
              <div className={`xia-explorer-block-grid ${headCls}`}>
                <span className="whitespace-nowrap">Block</span>
                <span className="whitespace-nowrap">Hash</span>
                <span className="whitespace-nowrap">Time</span>
                <span className="whitespace-nowrap">Inscription</span>
              </div>
              {blocks.map((block) => (
                    <div
                      key={block.height}
                      onClick={(e)=>{if((e.target as HTMLElement).closest("a,button"))return;setExplorerFocusTicker(null);setExplorerFocusTxId(null);setExplorerSel(explorerSel?.kind==="block"&&explorerSel.block===block.height?null:{key:`block-${block.height}`,kind:"block",slug:null,type:null,status:null,date:null,block:block.height});}}
                      className={`xia-explorer-block-grid min-h-[2.75rem] cursor-pointer border-b border-[#1d2c44] px-2 py-1.5 last:border-b-0${block.height === newBlockHeight ? " xia-block-row-in" : ""}${explorerSel?.kind==="block"&&explorerSel.block===block.height?" xia-explorer-focused":""}`}
                    >
                      <span className={`${cellCls} font-bold`}>
                        {blockLink(block.height, fmtInt(block.height))}
                      </span>
                      <span className={cellCls}>
                        {block.hash ? (
                          blockLink(block.height, trunc(block.hash, 18))
                        ) : (
                          <span className="text-[#93a5bd]">—</span>
                        )}
                      </span>
                      <span className={`${cellCls} text-[#93a5bd]`}>
                        {block.at !== null
                          ? fmtDateTime(new Date(block.at))
                          : "—"}
                      </span>
                      <span className={`${cellCls} text-[#e8eef5]`}>
                        {fmtInt(block.inscriptions)}
                      </span>
                    </div>
              ))}
              {blocks.length === 0 && (
                <div className="xia-explorer-empty xia-empty-state px-2">
                  <p className="text-center font-mono text-sm text-[#93a5bd]">
                    {q ? "No blocks match this search." : "No blocks yet."}
                  </p>
                </div>
              )}
            </div>
          </div>
        </Panel>

        <Panel title="Latest Transactions" className="flex min-h-[17rem] flex-1 flex-col" bodyClassName="flex min-h-0 flex-1 flex-col">
          <div className="xia-explorer-list">
            <div className="xia-explorer-table min-w-[58rem]">
              <div className={`xia-explorer-tx-grid ${headCls}`}>
                <span className="whitespace-nowrap">Type</span>
                <span className="whitespace-nowrap">Ticker</span>
                <span className="whitespace-nowrap">Amount</span>
                <span className="whitespace-nowrap">Value</span>
                <span className="whitespace-nowrap">Address</span>
                <span className="whitespace-nowrap">Block</span>
                <span className="whitespace-nowrap">Date</span>
                <span className="whitespace-nowrap">Status</span>
              </div>
              {allTransactions.map((row) => (
                    <div
                      key={row.key}
                      ref={(el) => {
                        if (!row.pendingId) return;
                        if (el) explorerTxRefs.current.set(row.pendingId, el);
                        else explorerTxRefs.current.delete(row.pendingId);
                      }}
                      tabIndex={row.pendingId ? -1 : undefined}
                      data-pending-tx={row.pendingId}
                      onClick={(e)=>{if((e.target as HTMLElement).closest("a,button"))return;if(explorerSel?.key===row.key){setExplorerSel(null);setExplorerFocusTxId(null);}else{setExplorerFocusTicker(null);setExplorerFocusTxId(null);setExplorerSel({key:row.key,kind:"transactions",slug:tokenSlug(tokenByTicker.get(row.ticker)),type:row.type.toLowerCase().replace(" ","-"),status:row.status.toLowerCase(),date:Number.isFinite(row.at)?new Date(row.at).toISOString().slice(0,10):null,block:row.block});}}}
                      className={`xia-explorer-tx-grid min-h-[2.75rem] cursor-pointer border-b border-[#1d2c44] px-2 py-1.5 outline-none last:border-b-0${(row.pendingId && explorerFocusTxId === row.pendingId) || explorerSel?.key===row.key ? " xia-explorer-focused" : ""}`}
                    >
                      <span className={`${cellCls} font-bold text-[#d9e96f]`}>
                        {row.type}
                      </span>
                      <span className={`${cellCls} font-bold text-[#e8eef5]`}>
                        {row.ticker}
                      </span>
                      <span className={`${cellCls} text-[#e8eef5]`}>
                        {row.amountText ?? fmtInt(row.amount)}
                      </span>
                      <span
                        className={`${cellCls} ${
                          row.valueXch === null
                            ? "text-[#93a5bd]"
                            : "text-[#e8eef5]"
                        }`}
                      >
                        {fmtValue(row.valueXch)}
                      </span>
                      <span className={cellCls}>
                        {addressLink(row.fullAddress, row.address, "Address")}
                      </span>
                      <span className={cellCls}>
                        {row.block === null ? (
                          <span className="text-[#93a5bd]">—</span>
                        ) : row.coinId ? (
                          <a
                            href={`https://www.spacescan.io/coin/${row.coinId}`}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`${row.type} coin at block ${fmtInt(row.block)} on Spacescan`}
                            className={linkCls}
                          >
                            {fmtInt(row.block)}
                          </a>
                        ) : (
                          blockLink(row.block, fmtInt(row.block))
                        )}
                      </span>
                      <span className={`${cellCls} text-[#93a5bd]`}>
                        {Number.isFinite(row.at)
                          ? fmtDateTime(new Date(row.at))
                          : "—"}
                      </span>
                      <span
                        className={`${cellCls} text-[#d9e96f]${row.status === "Pending" ? " xia-pending-blink" : ""}`}
                      >
                        {row.status}
                      </span>
                    </div>
              ))}
              {allTransactions.length === 0 && (
                <div className="xia-explorer-empty xia-empty-state px-2">
                  <p className="text-center font-mono text-sm text-[#93a5bd]">
                    {q ? "No transactions match this search." : "No transactions yet."}
                  </p>
                </div>
              )}
            </div>
          </div>
        </Panel>

        <Panel title="Latest Tokens" className="flex min-h-[17rem] flex-1 flex-col" bodyClassName="flex min-h-0 flex-1 flex-col">
          <div className="xia-explorer-list">
            <div className="xia-explorer-table min-w-[68rem]">
              <div className={`xia-explorer-token-grid ${headCls}`}>
                <span className="whitespace-nowrap">Ticker</span>
                <span className="whitespace-nowrap">Name</span>
                <span className="whitespace-nowrap">Supply</span>
                <span className="whitespace-nowrap">Mint Price</span>
                <span className="whitespace-nowrap">Minted</span>
                <span className="whitespace-nowrap">Deployer</span>
                <span className="whitespace-nowrap">Block Deployed</span>
                <span className="whitespace-nowrap">Floor</span>
              </div>
              {latestTokens.map((token) => (
                    <div
                      key={token.id}
                      ref={(el) => {
                        if (el) explorerTokenRefs.current.set(token.ticker, el);
                        else explorerTokenRefs.current.delete(token.ticker);
                      }}
                      tabIndex={-1}
                      onClick={(e)=>{if((e.target as HTMLElement).closest("a,button"))return;if(explorerSel?.kind==="tokens"&&explorerSel.slug===tokenSlug(token)){setExplorerSel(null);setExplorerFocusTicker(null);}else{setExplorerSel({key:`tokens-${token.id}`,kind:"tokens",slug:tokenSlug(token),type:null,status:null,date:null,block:token.createdHeight});setExplorerFocusTicker(null);setExplorerFocusTxId(null);}}}
                      className={`xia-explorer-token-grid min-h-[2.75rem] w-full cursor-pointer border-b border-[#1d2c44] px-2 py-1.5 text-center outline-none last:border-b-0${explorerFocusTicker === token.ticker || (explorerSel?.kind==="tokens"&&explorerSel.slug===tokenSlug(token)) ? " xia-explorer-focused" : ""}`}
                    >
                      <span className={cellCls}>
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          aria-label={`Open ${token.ticker} inscription inspector`}
                          onClick={() => {setExplorerSel({key:`inspect-${token.id}`,kind:"inspect",slug:tokenSlug(token),type:null,status:"success",date:null,block:token.createdHeight});setExplorerFocusTicker(null);setExplorerTokenPopupTicker(token.ticker);}}
                          className={`${textBtnCls} font-bold`}
                        >
                          {token.ticker}
                        </button>
                      </span>
                      <span className={`${cellCls} truncate text-[#e8eef5]`}>
                        {token.name}
                      </span>
                      <span className={`${cellCls} text-[#e8eef5]`}>
                        {fmtInt(token.maxSupply)}
                      </span>
                      <span
                        className={`${cellCls} ${
                          token.mintPriceMojos === 0
                            ? "text-[#93a5bd]"
                            : "text-[#e8eef5]"
                        }`}
                      >
                        {token.mintPriceMojos === 0
                          ? "-"
                          : `${fmtXchTrimUi(token.mintPriceMojos)} XCH`}
                      </span>
                      <span className={cellCls}>
                        <button
                          type="button"
                          aria-label={`Open Mint focused on ${token.ticker}`}
                          onClick={() => {
                            setExplorerTokenPopupTicker(null);
                            setMintFocusTicker(token.ticker);
                            setView("mint");
                          }}
                          className={textBtnCls}
                        >
                          {fmtInt(token.mintedLots)} / {fmtInt(token.maxLots)} Lots
                        </button>
                      </span>
                      <span className={cellCls}>
                        {addressLink(
                          token.deployerAddress,
                          shortAddress(token.deployerAddress),
                          "Deployer address",
                        )}
                      </span>
                      <span className={cellCls}>
                        {blockLink(
                          token.createdHeight,
                          fmtInt(token.createdHeight),
                        )}
                      </span>
                      <span className={cellCls}>
                        {token.floorXch === null ? (
                          <span className="font-bold text-[#93a5bd]">—</span>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Trade ${token.ticker} at floor ${fmtPrice(token.floorXch)} XCH`}
                            onClick={() => openTradeToken(token)}
                            className={`${textBtnCls} font-bold`}
                          >
                            {fmtPrice(token.floorXch)} XCH
                          </button>
                        )}
                      </span>
                    </div>
              ))}
              {latestTokens.length === 0 && (
                <div className="xia-explorer-empty xia-empty-state px-2">
                  <p className="text-center font-mono text-sm text-[#93a5bd]">
                    {q ? "No tokens match this search." : "No tokens yet."}
                  </p>
                </div>
              )}
            </div>
          </div>
        </Panel>

        {/* Ticker inspector popup: centered, with the full
            inspector list, in exactly the same box size as
            Select Token on mobile and desktop alike. The name
            is bigger and the field rows stretch with spacing
            between values to fill the whole box, so no blank
            area is left — see .xia-inspector-popup and
            .xia-inspector-rows in theme.css. */}
        {popupToken && (
          <div
            className="xia-trade-popup-overlay fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
            onClick={() => {setExplorerTokenPopupTicker(null);setExplorerSel(null);setExplorerFocusTicker(null);}}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`${popupToken.ticker} inscription inspector`}
              className="xia-popup-in xia-inspector-popup flex w-full flex-col border border-[#3a4f6e] bg-[#0a121f] shadow-lg"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-[#2b3d5a] px-3 py-2">
                <span className="font-mono text-[11px] font-bold text-[#d9e96f]">
                  Inscription Inspector
                </span>
                <button
                  type="button"
                  aria-label={`Close ${popupToken.ticker} inspector`}
                  onClick={() => {setExplorerTokenPopupTicker(null);setExplorerSel(null);setExplorerFocusTicker(null);}}
                  className="flex h-8 w-8 items-center justify-center border border-[#3a4f6e] font-mono text-sm font-bold text-[#e8eef5]"
                >
                  ✕
                </button>
              </div>
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
                <Inspector
                  coin={popupCoin}
                  token={popupToken}
                  tokenName={popupToken.name}
                  showNote={false}
                  walletAddress={data.wallet.address}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  // ------------------------------------------------------------- ACTIVITY
  // Full activity for the connected wallet only — never global.
  // Rows come from wallet events, wallet offers (list / buy / sell /
  // cancel) and minted lots, deduped on action + ticker + block so
  // one on-chain action never shows twice. Other wallets' activity
  // stays in Explorer. The box is styled almost the same as
  // Explorer's Latest Transactions table: same grid, same centered
  // columns (Type, Ticker, Amount, Value, Address, Block, Date,
  // Status) — Value is XCH on Buy/Sell and on Mint (total mint
  // price paid, quantity x mint price; free mint "-"), "-" on
  // everything else including Send XCH (its XCH is in Amount),
  // same row height, scrolling left/right on a small screen and
  // inside the full-height box. With no activity yet the box
  // shows its empty state.
  const renderActivity = () => {
    type ActivityRow = {
      key: string;
      action: string;
      ticker: string;
      amount: string;
      valueXch: number | null;
      address: string;
      fullAddress: string | null;
      summary: string;
      detail: string;
      block: number | null;
      at: number;
      status: string;
      coinId: string | null;
      pendingId?: string;
    };
    const ownShort = shortAddress(data.wallet.address);
    // Same date fallback as Explorer: the block's age at Chia's
    // ~18.75s block time, counted back from the current height.
    const atBlock = (block: number) =>
      Date.now() - Math.max(0, data.height - block) * 18_750;
    const rows: ActivityRow[] = [];
    const seen = new Set<string>();
    const pushRow = (row: ActivityRow) => {
      const dedupeKey = `${row.action}|${row.ticker}|${row.block}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      rows.push(row);
    };
    for (const offer of data.offers) {
      const amount = `${fmtInt(offer.amount)} ${offer.ticker}`;
      const price = `${fmtPrice(offer.priceXch)} XCH`;
      const historyAt = Date.parse(offer.historyAt);
      if (offer.isMine) {
        pushRow({
          key: `offer-list-${offer.id}`,
          action: "List",
          ticker: offer.ticker,
          amount: fmtInt(offer.amount),
          valueXch: null,
          address: ownShort,
          fullAddress: data.wallet.address,
          summary: `${amount} listed at ${price}`,
          detail: `Seller ${ownShort} · Offer ${offer.status} · coin stays unspent until a buyer settles`,
          block: offer.createdHeight,
          at: atBlock(offer.createdHeight),
          status: offer.status === "open" ? "Open" : "Success",
          coinId: offer.coinId,
        });
      }
      if (offer.status === "filled" && offer.buyerIsMine) {
        const block = offer.filledHeight ?? offer.createdHeight;
        pushRow({
          key: `offer-buy-${offer.id}`,
          action: "Buy",
          ticker: offer.ticker,
          amount: fmtInt(offer.amount),
          valueXch: offer.priceXch,
          address: shortAddress(offer.sellerAddress),
          fullAddress: offer.sellerAddress,
          summary: `${amount} bought for ${price}`,
          detail: `Seller ${shortAddress(offer.sellerAddress)} → Buyer ${ownShort} · atomic settlement`,
          block,
          at: Number.isFinite(historyAt) ? historyAt : atBlock(block),
          status: "Success",
          coinId: offer.descendantCoinId ?? offer.coinId,
        });
      } else if (offer.status === "filled" && offer.isMine) {
        const block = offer.filledHeight ?? offer.createdHeight;
        pushRow({
          key: `offer-sell-${offer.id}`,
          action: "Sell",
          ticker: offer.ticker,
          amount: fmtInt(offer.amount),
          valueXch: offer.priceXch,
          address: offer.buyerAddress
            ? shortAddress(offer.buyerAddress)
            : "—",
          fullAddress: offer.buyerAddress,
          summary: `${amount} sold for ${price}`,
          detail: `Seller ${ownShort} → Buyer ${
            offer.buyerAddress ? shortAddress(offer.buyerAddress) : "—"
          } · atomic settlement`,
          block,
          at: Number.isFinite(historyAt) ? historyAt : atBlock(block),
          status: "Success",
          coinId: offer.coinId,
        });
      }
      if (offer.status === "cancelled" && offer.isMine) {
        const block = offer.cancelledHeight ?? offer.createdHeight;
        pushRow({
          key: `offer-cancel-${offer.id}`,
          action: "Cancel",
          ticker: offer.ticker,
          amount: fmtInt(offer.amount),
          valueXch: null,
          address: ownShort,
          fullAddress: data.wallet.address,
          summary: `${amount} offer cancelled`,
          detail: "Inscription coin untouched, still unspent.",
          block,
          at: Number.isFinite(historyAt) ? historyAt : atBlock(block),
          status: "Success",
          coinId: offer.coinId,
        });
      }
    }
    for (const event of data.events) {
      const own = walletActivity(event, data.wallet.address);
      if (!own) continue;
      const ticker =
        own.action === "Send XCH"
          ? "XCH"
          : (event.summary.match(/^[\d,]+ ([A-Z0-9]+)\b/)?.[1] ??
            event.summary.split(" ")[0] ??
            "");
      // Amount: a deploy reads its max supply from the detail, a
      // send reads the decimal XCH, everything else the leading
      // lot amount in the summary.
      const amount =
        own.action === "Deploy"
          ? (event.detail.match(/max supply ([\d,]+)/)?.[1] ?? "—")
          : (event.summary.match(/^([\d,.]+) /)?.[1] ?? "—");
      const soldFor =
        own.action === "Buy" || own.action === "Sell"
          ? event.summary.match(/sold for ([\d.]+) XCH/)?.[1]
          : own.action === "Bid" || own.action === "Cancel Bid"
            ? event.summary.match(/at ([\d.]+) XCH/)?.[1]
            : undefined;
      // Mint Value: total mint price paid, quantity (from the
      // event detail; an indexed mint event is one lot) x the
      // token's mint price. Free mint reads "-".
      const mintQuantity = Number(
        event.detail
          .match(/quantity ([\d,]+) lots/)?.[1]
          ?.replace(/,/g, "") ?? 1,
      );
      const mintPaid =
        own.action === "Mint"
          ? mintValueXch(
              data.tokens.find((t) => t.ticker === ticker)
                ?.mintPriceMojos ?? 0,
              mintQuantity,
            )
          : null;
      pushRow({
        key: `event-${event.id}`,
        action: own.action,
        ticker,
        amount,
        valueXch: soldFor !== undefined ? Number(soldFor) : mintPaid,
        address: ownShort,
        fullAddress: data.wallet.address,
        summary: event.summary,
        detail: event.detail,
        block: event.height,
        at: Date.parse(event.date) || atBlock(event.height),
        status: "Success",
        coinId: null,
      });
    }
    for (const coin of data.coins) {
      if (!coin.isMine || coin.lineageDepth !== 0) continue;
      pushRow({
        key: `coin-mint-${coin.id}`,
        action: "Mint",
        ticker: coin.ticker,
        amount: fmtInt(coin.amount),
        // One coin = one lot: Value is that lot's mint price
        // paid, "-" when the mint is free.
        valueXch: mintValueXch(
          data.tokens.find((t) => t.ticker === coin.ticker)
            ?.mintPriceMojos ?? 0,
        ),
        address: ownShort,
        fullAddress: data.wallet.address,
        summary: `${fmtInt(coin.amount)} ${coin.ticker} minted to ${ownShort}`,
        detail: `coin ${trunc(coin.coinId, 18)} · 1 mojo locked · spent_height ${
          coin.spentHeight === null ? "null" : fmtInt(coin.spentHeight)
        }`,
        block: coin.createdHeight,
        at: atBlock(coin.createdHeight),
        status: "Success",
        coinId: coin.coinId,
      });
    }
    rows.sort((a, b) => (b.block ?? 0) - (a.block ?? 0));

    // Pending mempool rows sit on top, same row Explorer shows:
    // Status Pending blinking slowly, no block yet. A rejected
    // one stays as Failed; once confirmed the derived Success
    // row above replaces it.
    const pendingRows: ActivityRow[] = pendingTxs
      .map((row) => ({
        key: row.id,
        action: row.activityAction,
        ticker: row.ticker,
        amount: row.amountText,
        valueXch: row.activityValueXch,
        address: row.address,
        fullAddress: row.fullAddress,
        summary: `${row.activityAction} ${row.amountText} ${row.ticker}`,
        detail: "",
        block: row.block,
        at: row.at,
        status: row.status,
        coinId: null,
        pendingId: row.id,
      }))
      .sort((a, b) => b.at - a.at);
    const displayRows = [...pendingRows, ...rows];

    const groupOf = (action: string) =>
      action === "List" || action === "Buy" || action === "Sell" || action === "Cancel" ||
        action === "Bid" || action === "Cancel Bid"
        ? "trade"
        : action === "Transfer" || action === "Receive" || action === "Send XCH"
          ? "transfer"
          : action.toLowerCase();
    const filters: [string, string][] = [
      ["all", "All"],
      ["mint", "Mint"],
      ["deploy", "Deploy"],
      ["transfer", "Transfer"],
      ["trade", "Trade"],
    ];
    const visible =
      activityFilter === "all"
        ? displayRows
        : displayRows.filter((r) => groupOf(r.action) === activityFilter);
    const deployCount = displayRows.filter((r) => r.action === "Deploy").length;
    const mintCount = displayRows.filter((r) => r.action === "Mint").length;
    const tradeCount = displayRows.filter((r) => groupOf(r.action) === "trade").length;

    // Same header / cell / link classes as Explorer's tables.
    const headCls =
      "border-b border-[#2b3d5a] px-2 pb-1.5 text-center font-mono text-[9px] tracking-tight text-[#93a5bd] sm:text-[11px]";
    const cellCls =
      "whitespace-nowrap text-center font-mono text-sm tabular-nums";
    const linkCls =
      "text-[#d9e96f] no-underline outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#d9e96f]";

    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Wallet" value={ownShort} tone="text-[#d9e96f]" />
          <Stat label="Deploys" value={fmtInt(deployCount)} tone="text-[#d9e96f]" />
          <Stat label="Mints" value={fmtInt(mintCount)} tone="text-[#d9e96f]" />
          <Stat label="Trades" value={fmtInt(tradeCount)} tone="text-[#d9e96f]" />
        </div>
        <Panel
          title="Activity"
          className="flex min-h-0 flex-1 flex-col"
          bodyClassName="flex min-h-0 flex-1 flex-col"
          right={
            /* Filters sit top right after the Activity name, where
               the address was: text only, dim styled, no boxes —
               the active one brightens to full lime. No sub-tabs
               or count underneath. */
            <div className="flex flex-wrap items-center justify-end gap-x-2.5">
              {filters.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`min-h-0 bg-transparent px-0.5 py-1 font-mono text-xs font-bold outline-none transition-colors [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:outline-none active:outline-none ${
                    activityFilter === id
                      ? "text-[#d9e96f]"
                      : "text-[#d9e96f]/60 hover:text-[#d9e96f]"
                  }`}
                  aria-label={`Filter activity: ${label}`}
                  aria-pressed={activityFilter === id}
                  onClick={() => {setActivityFilter(id);setActivitySel(null);setActivityFocusTxId(null);}}
                >
                  {label}
                </button>
              ))}
            </div>
          }
        >
          <p className="font-mono text-[11px] leading-relaxed text-[#93a5bd]">
            Full activity for {ownShort} only — deploy, mint, list, buy, sell,
            cancel, transfer and send. Global coins and events stay in Explorer.
          </p>
          {/* Explorer-style table: the header stays pinned while
              the rows scroll inside the box, and the whole table
              scrolls left/right on a small screen instead of
              squeezing. An empty filter keeps the header and
              centers its text in the same-size box. */}
          <div className="xia-activity-list mt-2 min-h-[20rem] flex-1 overflow-auto lg:min-h-0">
            <div className="xia-explorer-table min-w-[58rem]">
              <div className={`xia-explorer-tx-grid sticky top-0 bg-[#0a121f] pt-1 ${headCls}`}>
                <span className="whitespace-nowrap">Type</span>
                <span className="whitespace-nowrap">Ticker</span>
                <span className="whitespace-nowrap">Amount</span>
                <span className="whitespace-nowrap">Value</span>
                <span className="whitespace-nowrap">Address</span>
                <span className="whitespace-nowrap">Block</span>
                <span className="whitespace-nowrap">Date</span>
                <span className="whitespace-nowrap">Status</span>
              </div>
              {visible.length === 0 ? (
                <div className="xia-explorer-empty xia-empty-state px-2">
                  <p className="text-center font-mono text-sm text-[#93a5bd]">
                    No activity in this filter.
                  </p>
                </div>
              ) : (
                visible.map((row) => (
                  <div
                    key={row.key}
                    ref={(el) => {
                      if (!row.pendingId) return;
                      if (el) activityTxRefs.current.set(row.pendingId, el);
                      else activityTxRefs.current.delete(row.pendingId);
                    }}
                    tabIndex={row.pendingId ? -1 : undefined}
                    data-pending-tx={row.pendingId}
                    title={row.detail ? `${row.summary} · ${row.detail}` : row.summary}
                    onClick={(e)=>{if((e.target as HTMLElement).closest("a,button"))return;if(activitySel?.key===row.key){setActivitySel(null);setActivityFocusTxId(null);}else{setActivityFocusTxId(null);setActivitySel({key:row.key,slug:tokenSlug(data.tokens.find(t=>t.ticker===row.ticker)),type:row.action.toLowerCase().replace(" ","-"),status:row.status.toLowerCase(),date:Number.isFinite(row.at)?new Date(row.at).toISOString().slice(0,10):null});}}}
                    className={`xia-explorer-tx-grid min-h-[2.75rem] cursor-pointer border-b border-[#1d2c44] px-2 py-1.5 outline-none last:border-b-0${(row.pendingId && activityFocusTxId === row.pendingId)||activitySel?.key===row.key ? " xia-explorer-focused" : ""}`}
                  >
                    <span className={`${cellCls} font-bold text-[#d9e96f]`}>
                      {row.action.toUpperCase()}
                    </span>
                    <span className={`${cellCls} font-bold text-[#e8eef5]`}>
                      {row.ticker}
                    </span>
                    <span className={`${cellCls} text-[#e8eef5]`}>
                      {row.amount}
                    </span>
                    <span
                      className={`${cellCls} ${
                        row.valueXch === null
                          ? "text-[#93a5bd]"
                          : "text-[#e8eef5]"
                      }`}
                    >
                      {fmtValue(row.valueXch)}
                    </span>
                    <span className={cellCls}>
                      {row.fullAddress ? (
                        <AddressLink address={row.fullAddress} label={row.address} onOpen={openAddress} className={linkCls} />
                      ) : (
                        <span className="text-[#d9e96f]">{row.address}</span>
                      )}
                    </span>
                    <span className={cellCls}>
                      {row.block === null ? (
                        <span className="text-[#93a5bd]">—</span>
                      ) : (
                        <a
                          href={
                            row.coinId
                              ? `https://www.spacescan.io/coin/${row.coinId}`
                              : `https://www.spacescan.io/block/${row.block}`
                          }
                          target="_blank"
                          rel="noreferrer"
                          aria-label={
                            row.coinId
                              ? `${row.action} coin at block ${fmtInt(row.block)} on Spacescan`
                              : `Block ${fmtInt(row.block)} on Spacescan`
                          }
                          className={linkCls}
                        >
                          {fmtInt(row.block)}
                        </a>
                      )}
                    </span>
                    <span className={`${cellCls} text-[#93a5bd]`}>
                      {Number.isFinite(row.at)
                        ? fmtDateTime(new Date(row.at))
                        : "—"}
                    </span>
                    <span
                      className={`${cellCls} text-[#d9e96f]${row.status === "Pending" ? " xia-pending-blink" : ""}`}
                    >
                      {row.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </Panel>
      </div>
    );
  };

  // Footer indexer status (Master): blinking dot + steady
  // Indexing... text when a new block appears, when the gas
  // fee changes, and while any mint/deploy/buy/sell/burn/etc
  // action sits in Pending status; steady dot + Indexed
  // otherwise.
  const indexing =
    !data.indexer.ok ||
    indexingPulse ||
    pendingTxs.some((row) => row.status === "Pending") ||
    pendingFlows.some(
      (f) => f.stage === "mempool" || f.stage === "view",
    );

  // ------------------------------------------------------------- SHELL
  // Full-screen responsive shell: content always fills the whole
  // width and height on mobile and desktop alike. No centered
  // shrink — only popups sit centered over the page.
  return (
    <div className="xia-shell flex h-dvh w-full flex-col overflow-hidden bg-[#000000] text-[#e8eef5]">
      <header className="sticky top-0 z-10 border-b border-[#2b3d5a] bg-[#000000]/95 pt-safe backdrop-blur">
        <div className="w-full px-3 pt-3 lg:px-6">
          {/* The wallet button is exactly as tall as the brand
              (text-3xl, 1.875rem) and only as wide as its longer
              label needs. min-h-0 overrides the base button
              min-height so the box really is 1.875rem tall. The
              screen-height layouts in theme.css subtract this
              taller header. */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
            <HeaderBrand />
            <button
              type="button"
              aria-label={walletConnected ? "Disconnect wallet" : "Connect wallet"}
              aria-pressed={walletConnected}
              onClick={onConnectClick}
              className={`h-[1.875rem] min-h-0 w-[7.75rem] shrink-0 whitespace-nowrap border px-2 text-center font-mono text-xs font-bold leading-none ${
                walletConnected
                  ? "border-[#2b3d5a] bg-[#0a121f] text-[#93a5bd]"
                  : "border-[#d9e96f] bg-[#d9e96f] text-[#34445e]"
              }`}
            >
              {walletConnected ? "Disconnect" : "Connect Wallet"}
            </button>
          </div>
          <nav aria-label="XIA sections" className="mt-4 grid grid-cols-4 pb-2 lg:flex">
            {navItems.map((item) => {
              const selected =
                item.id === "wallet" ? isOwnWallet : view === item.id;
              return (
              <button
                key={item.id}
                type="button"
                aria-label={`Open ${item.label}`}
                aria-current={selected ? "page" : undefined}
                onClick={() => {
                  setNotice("");
                  setError("");
                  setTradeMenuOpen(false);
                  setExplorerTokenPopupTicker(null);
                  setMintFocusTicker(null);
                  setExplorerFocusTicker(null);
                  setExplorerFocusTxId(null);
                  setTradeFocusTxId(null);
                  setActivityFocusTxId(null);
                  setSelectedTicker("");setSelectedCoinId(null);setTradeHistorySel(null);setExplorerSel(null);setActivitySel(null);setWalletSel(null);setActivityFilter("all");
                  setRouteAddress(
                    item.id === "wallet" ? ownWalletAddress : null,
                  );
                  setView(item.id);
                }}
                className={`border px-2 py-2 font-mono text-xs font-bold lg:flex-1 ${
                  selected
                    ? "border-[#d9e96f] bg-[#d9e96f] text-[#34445e]"
                    : "border-[#2b3d5a] bg-[#0a121f] text-[#93a5bd]"
                }`}
              >
                {item.label}
              </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="xia-main flex min-h-0 w-full flex-1 flex-col overflow-y-auto px-3 pb-3 pt-3 lg:px-6 lg:pb-4">
        {(notice || error) && (
          <div
            role="status"
            aria-live="polite"
            className="mb-3 border border-[#d9e96f] px-3 py-2 font-mono text-xs font-bold text-[#d9e96f]"
          >
            {">"} {error || notice}
          </div>
        )}

        {view === "market" && renderMarket()}
        {view === "trade" && renderTrade()}
        {view === "mint" && renderMint()}
        {view === "deploy" && renderDeploy()}
        {view === "explorer" && renderExplorer()}
        {view === "wallet" &&
          (isOwnWallet
            ? walletConnected
              ? renderWallet()
              : renderLocked("Wallet")
            : renderPublicWallet())}
        {view === "activity" &&
          (walletConnected ? renderActivity() : renderLocked("Activity"))}
        {view === "docs" && <DocsSection />}
      </main>

      {/* Footer status bar: indexer dot + status bottom-left,
          gas estimate bottom-right, nothing in the center.
          text-[9px] on phone, 11px from sm up. */}
      <footer className="xia-footer sticky bottom-0 z-10 flex items-center justify-between gap-2 border-t border-[#2b3d5a] bg-[#000000]/95 px-3 font-mono text-[9px] backdrop-blur sm:text-[11px] lg:px-6">
        <p
          role="status"
          aria-live="polite"
          className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[#e8eef5]"
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full bg-[#d9e96f]${
              indexing ? " xia-dot-blink" : ""
            }`}
          />
          {/* Only the dot blinks; the text stays steady. */}
          <span>{indexing ? "Indexing..." : "Indexed"}</span>
        </p>
        <p className="min-w-0 whitespace-nowrap text-[#93a5bd]">
          Gas{" "}
          <span className="font-bold text-[#d9e96f]">
            <BlinkValue
              value={`${fmtGas(feeEstimate.data?.feeMojos)} XCH`}
            />
          </span>
        </p>
      </footer>
    </div>
  );
}
