// Frontend -> Worker data API client.
// Pages: https://usexia.pages.dev
// Worker:  (override VITE_API_BASE)
import type { Actions } from "../worker/src/xia-actions";

export type ApiResponse<
  A,
  K extends keyof A,
> = A[K] extends { handler: (...args: never[]) => Promise<infer R> }
  ? R
  : never;
export type ApiRequest<
  A,
  K extends keyof A,
> = A[K] extends { handler: (ctx: never, args: infer P) => unknown }
  ? P
  : Record<string, never>;

const API_BASE =
  (import.meta.env.VITE_API_BASE as string | undefined) ??
  "";

async function call<T>(
  path: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as
    | { error?: string }
    | T
    | null;
  if (!res.ok) {
    const message =
      json && typeof json === "object" && "error" in json && json.error
        ? String(json.error)
        : `API ${res.status}`;
    throw new Error(message);
  }
  return json as T;
}

type R<K extends keyof Actions> = ApiResponse<Actions, K>;
type P<K extends keyof Actions> = ApiRequest<Actions, K>;

export const api = {
  // Web-internal state; public /api/state is hidden (404).
  getState: (_args: P<"getState">) =>
    call<R<"getState">>("/api/internal/state", undefined, { "x-xia-web": "1" }),
  getChiaPrice: (_args: P<"getChiaPrice">) =>
    call<R<"getChiaPrice">>("/api/price"),
  getFeeEstimate: (_args: P<"getFeeEstimate">) =>
    call<R<"getFeeEstimate">>("/api/fee"),
  getBlockRecords: (args: P<"getBlockRecords">) =>
    call<R<"getBlockRecords">>("/api/block-records", args),
  deployToken: (args: P<"deployToken">) =>
    call<R<"deployToken">>("/api/actions/deployToken", args),
  mintLot: (args: P<"mintLot">) =>
    call<R<"mintLot">>("/api/actions/mintLot", args),
  transferLot: (args: P<"transferLot">) =>
    call<R<"transferLot">>("/api/actions/transferLot", args),
  burnLot: (args: P<"burnLot">) =>
    call<R<"burnLot">>("/api/actions/burnLot", args),
  listOffer: (args: P<"listOffer">) =>
    call<R<"listOffer">>("/api/actions/listOffer", args),
  cancelOffer: (args: P<"cancelOffer">) =>
    call<R<"cancelOffer">>("/api/actions/cancelOffer", args),
  acceptOffer: (args: P<"acceptOffer">) =>
    call<R<"acceptOffer">>("/api/actions/acceptOffer", args),
  placeBid: (args: P<"placeBid">) =>
    call<R<"placeBid">>("/api/actions/placeBid", args),
  cancelBid: (args: P<"cancelBid">) =>
    call<R<"cancelBid">>("/api/actions/cancelBid", args),
  fetchBidOffer: (args: P<"fetchBidOffer">) =>
    call<R<"fetchBidOffer">>("/api/actions/fetchBidOffer", args),
  fetchBidCancel: (args: P<"fetchBidCancel">) =>
    call<R<"fetchBidCancel">>("/api/actions/fetchBidCancel", args),
  acceptBid: (args: P<"acceptBid">) =>
    call<R<"acceptBid">>("/api/actions/acceptBid", args),
  sendXch: (args: P<"sendXch">) =>
    call<R<"sendXch">>("/api/actions/sendXch", args),
};
