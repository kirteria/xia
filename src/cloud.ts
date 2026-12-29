// XIA full-working Cloud Wallet engine, ported from the proven
// xia-test-sign v5 page (registry v4 + inscription v5 + delegate v5,
// all mainnet-proven: Deploy/Mint/Transfer/Burn/Sell/Buy) and
// generalized from Master's test vault to any connected Chia Cloud
// vault. Method: Cloud createOffer (offered XCH, requested [],
// extraConditions binding the exact custom spend) -> approve in
// Vault tab -> decode signed offer -> compose with the custom
// spends -> CLVM/bundle checks -> push via Coinset -> poll confirm.
// Sell composes an offer file instead of pushing. Wallet auth is
// OAuth only (authorization code + PKCE S256 against Chia Cloud
// Wallet): Connect goes straight to the authorize page, the
// callback exchanges the code for bearer tokens, and every Cloud
// GraphQL call sends Authorization: Bearer.

import "./xia/clvm.js";
import "./xia/xia-core.js";
import "./xia/offer-dict.js";
import "./xia/offer-decode.js";
import "./xia/extra-conditions.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const W = window as Any;
const C: Any = W.CLVM;
const X: Any = W.XIA;
const XC: Any = W.__xiaExtraConditions;

export const VAULT_URL =
  (import.meta.env.VITE_CHIA_CLOUD_WALLET_URL as string | undefined) ?? "";
const API_URL =
  (import.meta.env.VITE_CHIA_CLOUD_API as string | undefined) ?? "";
const COINSET =
  ((import.meta.env.VITE_COINSET_API as string | undefined) ?? "").replace(/\/?$/, "/");
// Exact Coinset estimate from /api/fee, with no floor. Zero is a
// valid Coinset result. Before any estimate loads — or if /api/fee
// itself is unreachable — the fee is the 0.00001 XCH fallback so
// mint/actions never stop on a missing estimate.
export const FEE_FALLBACK_MOJOS = 10_000_000;
export let FEE = BigInt(FEE_FALLBACK_MOJOS);
let feeEstimateKnown = false;
export function setFeeMojos(mojos: number | bigint | null | undefined) {
  if (mojos == null) return FEE;
  const n = Number(mojos);
  if (!Number.isFinite(n) || n < 0) return FEE;
  FEE = BigInt(Math.ceil(n));
  feeEstimateKnown = true;
  return FEE;
}
export async function refreshFeeEstimate() {
  try {
    const res = await fetch("/api/fee", { headers: { accept: "application/json" } });
    if (res.ok) setFeeMojos((await res.json())?.feeMojos);
  } catch { /* keep last exact estimate, else 0.00001 XCH fallback */ }
  if (!feeEstimateKnown) FEE = BigInt(FEE_FALLBACK_MOJOS);
  return FEE;
}
const REG_MOD_HASH =
  "0xac68873f35a02935d82783706e7d42d948c225ac10813bd25edc25a8ac949737";
const INSC_MOD_HASH =
  "0x35195fe282f3a5f890da19f66917941de7617a118ebf37046560c9f1033c1686";
const DELEGATE_MOD_HASH =
  "0x8d98e2e9e12c2a8e185a37492a5ce64ee3c9d631cc8c3f865f6f34ebfc2af66f";
const REG_V4_HEX = "ff02ffff01ff02ffff03ffff09ff5fff8080ffff01ff02ff6cffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff81bfffff04ff82017fff808080808080808080ffff01ff02ffff03ffff09ff5fffff010180ffff01ff02ff6affff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff81bfffff04ff82017fff808080808080808080ffff01ff088080ff018080ff0180ffff04ffff01ffffffffff4946ff47ff0233ffff3c04ff01ff0102ffffffff02ffff03ff05ffff01ff04ff09ffff02ff44ffff04ff02ffff04ff0dffff04ff0bff808080808080ffff01ff04ff0bff808080ff0180ff02ffff03ff0bffff01ff02ff64ffff04ff02ffff04ff0dffff04ffff11ff0bffff010180ff8080808080ffff010980ff0180ffff04ffff04ff50ffff04ffff02ff81f6ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff8080808080808080ff808080ffff04ffff04ff40ffff01ff018080ffff04ffff04ff60ffff04ffff02ff5effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff8080808080808080ff808080ff80808080ffff02ffff03ff05ffff01ff02ff81b4ffff04ff02ffff04ff0dffff04ffff0bff81f8ffff0bff58ff6880ffff0bff81f8ffff0bff81f8ffff0bff58ff81b880ff0980ffff0bff81f8ff0bffff0bff58ff8080808080ff8080808080ffff010b80ff0180ff0bff05ff0bffff010180ffffff02ffff03ff05ffff01ff02ffff03ffff09ff11ff0b80ffff01ff02ffff03ffff15ff17ffff02ff64ffff04ff02ffff04ff09ffff01ff018080808080ffff01ff04ffff04ff0bffff04ffff10ffff02ff64ffff04ff02ffff04ff09ffff01ff0180808080ffff010180ff808080ff0d80ffff01ff088080ff0180ffff01ff04ff09ffff02ff4cffff04ff02ffff04ff0dffff04ff0bffff04ff17ff8080808080808080ff0180ffff01ff04ffff04ff0bffff01ff018080ff808080ff0180ff02ffff03ffff12ffff02ff42ffff04ff02ffff04ff81bfff80808080ffff02ff62ffff04ff02ffff04ff2fffff04ff81bfff808080808080ffff01ff04ffff04ff81f0ffff04ffff02ff81aeffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ffff02ff44ffff04ff02ffff04ff2fffff04ffff02ff81fcffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfff808080808080808080ff8080808080ff80808080808080ffff04ffff0101ffff04ffff04ff17ff8080ff8080808080ffff04ffff04ff48ffff04ffff02ff81bcffff04ff02ffff04ffff0bffff02ff64ffff04ff02ffff04ff81bfffff01ff808080808080ffff04ffff02ff5cffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfff808080808080808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0280808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0380808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0480808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0580808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0680808080ff80808080808080808080ff808080ffff02ff54ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff80808080808080808080ffff01ff088080ff0180ffff0bffff0bffff02ff64ffff04ff02ffff04ff81bfffff01ff808080808080ffff02ff64ffff04ff02ffff04ff81bfffff01ff0480808080ffff02ff5effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff808080808080808080ffff02ff81eeffff04ff02ffff04ffff04ffff018a584941344445504c4f59ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfffff04ff82017fff808080808080808080ff80808080ff04ffff0bffff02ff64ffff04ff02ffff04ff81bfffff01ff808080808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0280808080ffff04ffff02ff5cffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfff808080808080808080ffff04ffff05ffff14ffff02ff64ffff04ff02ffff04ff81bfffff01ff0380808080ffff02ff64ffff04ff02ffff04ff81bfffff01ff02808080808080ffff04ffff05ffff14ffff02ff64ffff04ff02ffff04ff81bfffff01ff0380808080ffff02ff64ffff04ff02ffff04ff81bfffff01ff02808080808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0480808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0580808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0680808080ffff01ff80808080808080808080ffffffffff12ffff02ff81feffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff8080808080ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0180808080ffff01ff80ff808080808080ffff02ffff03ffff15ffff0164ffff02ff64ffff04ff02ffff04ff05ffff01ff028080808080ff80ffff01ff010180ff0180ffff02ffff03ffff15ffff018203e8ffff02ff64ffff04ff02ffff04ff05ffff01ff038080808080ff80ffff01ff010180ff0180ffff09ffff02ff64ffff04ff02ffff04ff05ffff01ff0380808080ffff12ffff05ffff14ffff02ff64ffff04ff02ffff04ff05ffff01ff0380808080ffff02ff64ffff04ff02ffff04ff05ffff01ff02808080808080ffff02ff64ffff04ff02ffff04ff05ffff01ff02808080808080ffff02ff81b2ffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0480808080ff8080808080ff12ffff02ffff03ffff15ffff0101ffff10ffff02ff64ffff04ff02ffff04ff0bffff01ff0580808080ffff01018080ff80ffff01ff010180ff0180ffff02ffff03ffff15ffff0101ffff10ffff02ff64ffff04ff02ffff04ff0bffff01ff0680808080ffff01018080ff80ffff01ff010180ff0180ffff02ffff03ffff15ffff02ff64ffff04ff02ffff04ff0bffff01ff0680808080ffff05ffff14ffff02ff64ffff04ff02ffff04ff0bffff01ff0380808080ffff02ff64ffff04ff02ffff04ff0bffff01ff0280808080808080ff80ffff01ff010180ff0180ffff02ffff03ffff02ff81beffff04ff02ffff04ff05ffff04ffff0bffff02ff64ffff04ff02ffff04ff0bffff01ff808080808080ff8080808080ff80ffff01ff010180ff018080ffff02ff4effff04ff02ffff04ff05ffff04ffff02ff81eeffff04ff02ffff04ff5fff80808080ffff04ffff02ff81eeffff04ff02ffff04ff2fff80808080ffff04ffff02ff81eeffff04ff02ffff04ff17ff80808080ffff04ffff02ff81eeffff04ff02ffff04ff0bff80808080ffff04ffff02ff81eeffff04ff02ffff04ff05ff80808080ff808080808080808080ffff09ffff0cff05ff80ffff012080ff0580ff12ffff02ffff03ffff15ffff0130ff0580ff80ffff01ff010180ff0180ffff02ffff03ffff15ff05ffff013980ff80ffff01ff010180ff018080ffffff12ffff02ffff03ffff15ffff0141ff0580ff80ffff01ff010180ff0180ffff02ffff03ffff15ff05ffff015a80ff80ffff01ff010180ff018080ff02ffff03ffff12ffff02ff81b2ffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff8080808080ff80808080ffff02ff81b2ffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0180808080ff8080808080ffff01ff02ff5affff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfffff04ffff02ff66ffff04ff02ffff04ff2fffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff8080808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0180808080ff808080808080ff80808080808080808080ffff01ff088080ff0180ffff02ffff03ffff02ff64ffff04ff02ffff04ff82027fffff01ff0680808080ffff01ff04ffff04ff81f0ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0580808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0680808080ffff04ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0580808080ff8080ff8080808080ffff02ff81baffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfffff04ff82017fff8080808080808080808080ffff01ff02ff81baffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfffff04ff82017fff8080808080808080808080ff0180ffff04ffff04ff81f0ffff04ffff02ff81aeffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff82037fff80808080808080ffff04ffff0101ffff04ffff04ff17ff8080ff8080808080ffff04ffff04ff81f0ffff04ffff02ff52ffff04ff02ffff04ff0bffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff8080808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0180808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0280808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0180808080ff8080808080808080ffff04ffff0101ffff04ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0180808080ff8080ff8080808080ffff04ffff04ff48ffff04ffff02ff81faffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff8080808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0280808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0180808080ffff04ffff02ff64ffff04ff02ffff04ff81bfffff01ff0180808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0680808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0780808080ffff04ffff02ff64ffff04ff02ffff04ff82027fffff01ff0580808080ff80808080808080808080ff808080ffff02ff54ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff8080808080808080808080ff02ff81eeffff04ff02ffff04ffff04ffff0188584941344d494e54ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfffff04ff82017fff808080808080808080ff80808080ffffffff04ff13ffff04ff05ff1b8080ff02ffff03ff05ffff01ff02ffff03ffff09ff11ff0b80ffff01ff02ffff03ffff15ffff02ff64ffff04ff02ffff04ff09ffff01ff0380808080ff8080ffff01ff04ff09ffff04ffff02ff81b6ffff04ff02ffff04ff09ffff04ff17ff8080808080ff0d8080ffff01ff088080ff0180ffff01ff02ff46ffff04ff02ffff04ff09ffff04ffff02ff66ffff04ff02ffff04ff0dffff04ff0bffff04ff17ff808080808080ff808080808080ff0180ffff01ff088080ff0180ffff02ffff03ffff02ff64ffff04ff02ffff04ff05ffff01ff0780808080ffff01ff02ff4cffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0880808080ffff04ff0bffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0780808080ff808080808080ff8080ff0180ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff8080808080ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0180808080ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0280808080ffff04ffff11ffff02ff64ffff04ff02ffff04ff05ffff01ff0380808080ffff010180ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0480808080ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0580808080ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0680808080ffff04ffff02ff64ffff04ff02ffff04ff05ffff01ff0780808080ffff04ffff02ff56ffff04ff02ffff04ff05ffff04ff0bff8080808080ff80808080808080808080ff02ffff03ff819fffff01ff02ffff03ff2fffff01ff0880ffff011780ff0180ffff01ff02ff81f4ffff04ff02ffff04ffff02ff64ffff04ff02ffff04ff5fffff01ff0180808080ffff04ffff02ff81aeffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ffff02ff64ffff04ff02ffff04ff5fffff01ff0280808080ff80808080808080ff808080808080ff0180ffffff0bff81f8ffff0bff58ff81b080ffff0bff81f8ffff0bff81f8ffff0bff58ff81b880ff0580ffff0bff81f8ffff02ff81b4ffff04ff02ffff04ff07ffff04ffff0bff58ff5880ff8080808080ffff0bff58ff8080808080ffff02ff4effff04ff02ffff04ff05ffff04ffff02ff81eeffff04ff02ffff04ff2fff80808080ffff04ffff02ff81eeffff04ff02ffff04ff17ff80808080ffff04ffff02ff81eeffff04ff02ffff04ff0bff80808080ffff04ffff02ff81eeffff04ff02ffff04ff05ff80808080ff8080808080808080ff02ffff03ffff07ff0580ffff01ff0bffff0102ffff02ff81eeffff04ff02ffff04ff09ff80808080ffff02ff81eeffff04ff02ffff04ff0dff8080808080ffff01ff0bffff0101ff058080ff0180ffff02ff81f4ffff04ff02ffff04ffff02ff81f6ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fff8080808080808080ffff04ffff02ff81aeffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fff80808080808080ff8080808080ffff02ffff03ff05ffff01ff02ffff03ffff09ff11ff0b80ffff01ff0101ffff01ff02ff81beffff04ff02ffff04ff0dffff04ff0bff808080808080ff0180ff8080ff0180ff02ffff03ffff15ff0bff1780ffff01ff02ffff03ffff02ffff03ffff09ff17ff8080ffff01ff02ff4affff04ff02ffff04ffff10ffff0cff05ff17ffff10ff17ffff01018080ff8080ff80808080ffff01ff21ffff02ff4affff04ff02ffff04ffff10ffff0cff05ff17ffff10ff17ffff01018080ff8080ff80808080ffff02ff81f2ffff04ff02ffff04ffff10ffff0cff05ff17ffff10ff17ffff01018080ff8080ff808080808080ff0180ffff01ff02ff81feffff04ff02ffff04ff05ffff04ff0bffff04ffff10ff17ffff010180ffff04ffff0eff2fffff0cff05ff17ffff10ff17ffff0101808080ff80808080808080ffff01ff088080ff0180ffff01ff02ffff03ffff12ffff02ffff03ffff15ffff0101ff0b80ff80ffff01ff010180ff0180ffff02ffff03ffff15ff0bffff010a80ff80ffff01ff010180ff0180ffff09ff2fff058080ffff01ff0101ffff01ff088080ff018080ff0180ff018080";
const INSC_V5_HEX = "ff02ffff01ff02ffff03ffff09ffff02ff7effff04ff02ffff04ff82017fff80808080ff5f80ffff01ff02ffff03ffff09ff81bfff8080ffff01ff02ff7affff04ff02ffff04ffff02ff36ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ffff02ff82017fff8202ff80ff8080808080808080ff80808080ffff01ff02ffff03ffff09ff81bfffff010180ffff01ff02ff5affff04ff02ffff04ffff02ff22ffff04ff02ffff04ffff02ff82017fff8202ff80ff80808080ff80808080ffff01ff088080ff018080ff0180ffff01ff088080ff0180ffff04ffff01ffffffff4902ff33ff0401ffff0102ffff02ffff03ffff21ffff02ff26ffff04ff02ffff04ff05ff80808080ffff09ff05ffff013c80ffff09ff05ffff013d80ffff09ff05ffff013e80ffff09ff05ffff013f80ffff09ff05ffff014180ffff09ff05ffff014280ffff09ff05ffff01438080ffff01ff0101ffff01ff088080ff0180ffff02ffff03ffff09ff05ffff013d80ffff01ff0101ffff01ff02ffff03ffff09ff05ffff013f80ffff01ff0102ffff01ff02ffff03ffff09ff05ffff014180ffff01ff0104ff8080ff018080ff018080ff0180ff02ffff03ff05ffff01ff02ff7cffff04ff02ffff04ff0dffff04ffff0bff34ffff0bff78ff5880ffff0bff34ffff0bff34ffff0bff78ff2480ff0980ffff0bff34ff0bffff0bff78ff8080808080ff8080808080ffff010b80ff0180ffffffff02ffff03ff05ffff01ff02ff32ffff04ff02ffff04ff09ffff04ffff02ff22ffff04ff02ffff04ff0dff80808080ff8080808080ffff01ff01ffff80808080ff0180ff02ffff03ffff09ff09ff2880ffff01ff0880ffff01ff02ffff03ffff02ff2cffff04ff02ffff04ff09ff80808080ffff01ff04ffff04ffff10ffff02ffff03ffff02ff26ffff04ff02ffff04ff09ff80808080ffff01ff0101ff8080ff0180ff2380ffff19ffff02ff5cffff04ff02ffff04ff09ff80808080ff338080ffff04ff05ff1b8080ffff01ff088080ff018080ff0180ffff02ff5effff04ff02ffff04ff05ffff04ffff02ff7effff04ff02ffff04ff5fff80808080ffff04ffff02ff7effff04ff02ffff04ff2fff80808080ffff04ffff02ff7effff04ff02ffff04ff17ff80808080ffff04ffff02ff7effff04ff02ffff04ff0bff80808080ffff04ffff02ff7effff04ff02ffff04ff05ff80808080ff808080808080808080ffff02ffff03ffff21ff11ffff09ff19ffff01078080ffff01ff04ffff04ff20ffff01ff018080ff0d80ffff01ff088080ff0180ff02ffff03ffff09ff09ffff010180ffff01ff04ffff04ff20ffff01ff018080ff0d80ffff01ff088080ff0180ffffff21ffff09ff05ffff012b80ffff09ff05ffff012c80ffff09ff05ffff012d80ffff09ff05ffff012e80ffff09ff05ffff012f80ffff09ff05ffff013080ffff09ff05ffff013180ffff09ff05ffff01328080ff02ffff03ff5fffff01ff02ff2effff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff819fffff04ffff02ff36ffff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff81dfff8080808080808080ff808080808080808080ffff01ff01ff808080ff0180ffff02ffff03ffff09ff819fff2880ffff01ff02ffff03ffff09ff8202dfffff010180ffff01ff04ffff10ffff0101ff82013f80ffff04ffff04ff28ffff04ffff02ff2affff04ff02ffff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff82015fff8080808080808080ffff04ffff0101ffff04ffff04ff82015fff8080ff8080808080ff8201bf8080ffff01ff088080ff0180ffff01ff02ffff03ffff02ff2cffff04ff02ffff04ff819fff80808080ffff01ff04ff82013fffff04ff5fff8201bf8080ffff01ff088080ff018080ff0180ffff0bff34ffff0bff78ff3080ffff0bff34ffff0bff34ffff0bff78ff2480ff0580ffff0bff34ffff02ff7cffff04ff02ffff04ff07ffff04ffff0bff78ff7880ff8080808080ffff0bff78ff8080808080ff02ffff03ffff07ff0580ffff01ff0bffff0102ffff02ff7effff04ff02ffff04ff09ff80808080ffff02ff7effff04ff02ffff04ff0dff8080808080ffff01ff0bffff0101ff058080ff0180ff018080";
const DELEGATE_V5_HEX = "ff02ffff01ff02ffff03ffff02ff1affff04ff02ffff04ff05ffff04ff822fffff8080808080ffff01ff02ffff03ffff09ff2fff8080ffff01ff02ffff03ffff21ff8217ffff825fff80ffff01ff0880ffff01ff04ffff04ff14ffff04ff820bffffff01ff01808080ffff02ff16ffff04ff02ffff04ff05ffff04ff0bffff04ff8205ffffff04ffff02ff12ffff04ff02ffff04ff05ffff04ff0bffff04ff5fffff04ff81bfffff04ff82017fffff04ff8202ffffff04ff2fffff04ff820bffffff04ff8217ffffff04ff822fffffff04ff825fffff8080808080808080808080808080ff808080808080808080ff0180ffff01ff02ffff03ffff09ff2fffff010180ffff01ff02ffff03ffff21ff8217ffff825fff80ffff01ff0880ffff01ff02ffff03ffff09ff820bffff0580ffff01ff02ff16ffff04ff02ffff04ff05ffff04ff0bffff04ff8205ffffff04ffff02ff12ffff04ff02ffff04ff05ffff04ff0bffff04ff5fffff04ff81bfffff04ff82017fffff04ff8202ffffff04ff2fffff04ff820bffffff04ff8217ffffff04ff822fffffff04ff825fffff8080808080808080808080808080ff80808080808080ffff01ff088080ff018080ff0180ffff01ff02ffff03ffff09ff2fffff010280ffff01ff02ffff03ffff09ff820bffff1780ffff01ff02ffff03ffff15ff8217ffff8080ffff01ff02ffff03ff825fffffff01ff04ffff04ff14ffff04ff17ffff01ff01808080ffff04ffff04ff18ffff04ff825fffff808080ffff02ff16ffff04ff02ffff04ff05ffff04ff0bffff04ff8205ffffff04ffff02ff12ffff04ff02ffff04ff05ffff04ff0bffff04ff5fffff04ff81bfffff04ff82017fffff04ff8202ffffff04ff2fffff04ff820bffffff04ff8217ffffff04ff822fffffff04ff825fffff8080808080808080808080808080ff808080808080808080ffff01ff088080ff0180ffff01ff088080ff0180ffff01ff088080ff0180ffff01ff088080ff018080ff018080ff0180ffff01ff088080ff0180ffff04ffff01ffffff3d3fff333cffffff02ff1effff04ff02ffff04ffff04ffff018a58494135414354494f4effff04ff05ffff04ff0bffff04ff17ffff04ff2fffff04ff5fffff04ff81bfffff04ff82017fffff04ff8202ffffff04ff8205ffffff04ff820bffffff04ff8217ffff80808080808080808080808080ff80808080ff02ffff03ffff09ff0bff0580ffff01ff0101ffff01ff088080ff0180ffff04ffff04ff1cffff04ff2fff808080ffff04ffff04ff10ffff04ffff0bff17ff2f80ff808080ffff04ffff04ff18ffff04ffff0bff05ff2f80ff808080ffff04ffff04ffff0141ffff04ff0bff808080ffff04ffff04ffff0141ffff04ff05ff808080ff808080808080ff02ffff03ffff07ff0580ffff01ff0bffff0102ffff02ff1effff04ff02ffff04ff09ff80808080ffff02ff1effff04ff02ffff04ff0dff8080808080ffff01ff0bffff0101ff058080ff0180ff018080";

const settlementPhBytes = C.hexToBytes(X.SETTLEMENT_HASH);
const regMod = C.parse(C.hexToBytes(REG_V4_HEX));
const inscMod = C.parse(C.hexToBytes(INSC_V5_HEX));
const delegateMod = C.parse(C.hexToBytes(DELEGATE_V5_HEX));
if (X.hx(C.treeHash(regMod)) !== REG_MOD_HASH)
  throw new Error("registry puzzle hash mismatch");
if (X.hx(C.treeHash(inscMod)) !== INSC_MOD_HASH)
  throw new Error("inscription puzzle hash mismatch");
if (X.hx(C.treeHash(delegateMod)) !== DELEGATE_MOD_HASH)
  throw new Error("delegate puzzle hash mismatch");

export type VaultSnap = {
  walletId: string | null;
  name: string;
  address: string;
  addressIndex: number;
  ph: string;
  singletonPh: string | null;
  launcherId: string | null;
};
export type VaultCtx = VaultSnap & {
  phBytes: Uint8Array;
  singletonBytes: Uint8Array | null;
  delegatePh: string | null;
  delegateBytes: Uint8Array | null;
};
export type RegistryRecord = {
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
export type RegistryState = {
  launcherId: string;
  coinId: string;
  coin: { parent_coin_info: string; puzzle_hash: string; amount: number };
  state: RegistryRecord[];
  proof: { eve: true } | { grandparent: string; parentState: RegistryRecord[] };
};
export type Lot = {
  coinId: string;
  coin: { parent_coin_info: string; puzzle_hash: string; amount: number };
  ticker: string;
  tickerId: string;
  lot: string;
  deployId: string;
  ownerPh: string;
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
const errText = (e: unknown) =>
  e instanceof Error ? e.message : String(e);

export function normHex32(v: unknown): string | null {
  if (!v) return null;
  const str = String(v).trim().toLowerCase();
  if (/^(0x)?[0-9a-f]{64}$/.test(str))
    return str.startsWith("0x") ? str : `0x${str}`;
  try {
    const bin = atob(str.replace(/\s+/g, ""));
    if (bin.length === 32) {
      let out = "0x";
      for (let i = 0; i < 32; i++)
        out += bin.charCodeAt(i).toString(16).padStart(2, "0");
      return out;
    }
  } catch {
    /* not base64 */
  }
  return null;
}

function delegatePuzzleFor(vaultBytes: Uint8Array, singletonBytes: Uint8Array) {
  const curried = C.curry(delegateMod, [
    vaultBytes,
    singletonBytes,
    settlementPhBytes,
  ]);
  return {
    puzzleHash: X.hx(C.treeHash(curried)) as string,
    puzzleReveal: X.hx(C.serialize(curried)) as string,
    sexp: curried,
  };
}

export function makeVaultCtx(snap: VaultSnap): VaultCtx {
  const phBytes = C.addressToPuzzleHash(snap.address) as Uint8Array;
  const singletonPh = normHex32(snap.singletonPh);
  const singletonBytes = singletonPh ? C.hexToBytes(singletonPh) : null;
  const delegatePh = singletonBytes
    ? delegatePuzzleFor(phBytes, singletonBytes).puzzleHash
    : null;
  return {
    ...snap,
    ph: X.hx(phBytes),
    phBytes,
    singletonPh,
    singletonBytes,
    delegatePh,
    delegateBytes: delegatePh ? C.hexToBytes(delegatePh) : null,
  };
}
export function vaultSnapshot(ctx: VaultCtx): VaultSnap {
  return {
    walletId: ctx.walletId,
    name: ctx.name,
    address: ctx.address,
    addressIndex: ctx.addressIndex,
    ph: ctx.ph,
    singletonPh: ctx.singletonPh,
    launcherId: ctx.launcherId,
  };
}
function requireSingleton(ctx: VaultCtx): VaultCtx {
  if (!ctx.singletonPh || !ctx.delegatePh || !ctx.singletonBytes) {
    throw new Error(
      `Singleton puzzle hash not known yet for vault ${ctx.name} ${ctx.address} — reconnect wallet so the singleton is discovered from its launcher lineage.`,
    );
  }
  return ctx;
}
export function addressToPh(address: string): string {
  return X.hx(C.addressToPuzzleHash(address.trim()));
}
export function phToAddress(ph: string): string {
  return C.puzzleHashToAddress(C.hexToBytes(ph), "xch");
}
export function tickerIdOf(ticker: string): string {
  return X.hx(C.sha256(C.utf8Bytes(ticker)));
}

// ---------------- Coinset ----------------
async function coinsetRaw(path: string, body: unknown): Promise<Any> {
  const res = await fetch(COINSET + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  if (!res.ok || !json)
    throw new Error(`Coinset ${path} HTTP ${res.status}: ${text.slice(0, 200)}`);
  return json;
}
async function coinset(path: string, body: unknown): Promise<Any> {
  let last: unknown = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await coinsetRaw(path, body);
    } catch (e) {
      last = e;
      await sleep(800 * (attempt + 1));
    }
  }
  throw last;
}
export async function coinRecord(name: string): Promise<Any | null> {
  const res = await coinset("get_coin_record_by_name", { name });
  return res.coin_record ?? null;
}
async function coinRecordsByParent(parentId: string): Promise<Any[]> {
  const res = await coinset("get_coin_records_by_parent_ids", {
    parent_ids: [parentId],
    include_spent_coins: true,
  });
  return res.coin_records ?? [];
}
export async function vaultBalanceMojos(ph: string): Promise<number> {
  const res = await coinset("get_coin_records_by_puzzle_hash", {
    puzzle_hash: ph,
    include_spent_coins: false,
  });
  return (res.coin_records ?? [])
    .filter((r: Any) => !r.spent)
    .reduce((sum: number, r: Any) => sum + r.coin.amount, 0);
}
async function pushBundle(bundle: Any): Promise<Any> {
  const res = await coinsetRaw("push_tx", { spend_bundle: bundle });
  if (!res.success)
    throw new Error(`Coinset push_tx rejected: ${JSON.stringify(res)}`);
  return res;
}
async function pollConfirm(
  targetCoinId: string | null,
  spentCoinId: string | null,
): Promise<Any> {
  const id = spentCoinId ?? targetCoinId;
  if (!id) throw new Error("No coin to confirm.");
  for (let i = 0; i < 240; i++) {
    const rec = await coinRecord(id).catch(() => null);
    if (rec && (!spentCoinId || (rec.spent && rec.spent_block_index > 0)))
      return rec;
    await sleep(5000);
  }
  throw new Error(`Coin ${id} not confirmed after 20 minutes — check Explorer.`);
}

// ---------------- Cloud OAuth (only auth) ----------------
export const XIA_OAUTH_CLIENT_ID =
  (import.meta.env.VITE_XIA_OAUTH_CLIENT_ID as string | undefined) ?? "";
export const OAUTH_SCOPES =
  "wallet.read offer.create offer.read offer.accept offer.cancel " +
  "transfer.create wallet.sign signatureRequest.submit offline_access";
const OAUTH_AUTHORIZE_URL =
  (import.meta.env.VITE_CHIA_CLOUD_OAUTH_AUTHORIZE_URL as string | undefined) ?? "";
const OAUTH_TOKEN_URL =
  (import.meta.env.VITE_CHIA_CLOUD_OAUTH_TOKEN_URL as string | undefined) ?? "";
const OAUTH_REVOKE_URL =
  (import.meta.env.VITE_CHIA_CLOUD_OAUTH_REVOKE_URL as string | undefined) ?? "";
const OAUTH_PKCE_KEY = "xia.oauthPkce.v1";
const OAUTH_TOKENS_KEY = "xia.oauthTokens.v1";

export function oauthClientId(): string {
  return XIA_OAUTH_CLIENT_ID.trim();
}
export function oauthRedirectUri(): string {
  return `${window.location.origin}/oauth/callback`;
}

export type CloudAuth = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number | null;
};

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin);
}
const b64url = (bytes: Uint8Array) =>
  bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function storeTokens(auth: CloudAuth): void {
  try {
    window.sessionStorage.setItem(OAUTH_TOKENS_KEY, JSON.stringify(auth));
  } catch {
    /* session storage unavailable; tokens stay in memory */
  }
}
export function storedOAuth(): CloudAuth | null {
  try {
    const raw = window.sessionStorage.getItem(OAUTH_TOKENS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CloudAuth>;
    if (!parsed.accessToken) return null;
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken ?? null,
      expiresAt: parsed.expiresAt ?? null,
    };
  } catch {
    return null;
  }
}
export function clearStoredOAuth(): void {
  try {
    window.sessionStorage.removeItem(OAUTH_TOKENS_KEY);
    window.localStorage.removeItem(OAUTH_PKCE_KEY);
  } catch {
    /* ignore */
  }
}

function authFromTokenJson(json: Any): CloudAuth {
  const auth: CloudAuth = {
    accessToken: json.access_token as string,
    refreshToken: (json.refresh_token as string | undefined) ?? null,
    expiresAt:
      typeof json.expires_in === "number"
        ? Date.now() + json.expires_in * 1000
        : null,
  };
  storeTokens(auth);
  return auth;
}

async function tokenRequest(body: Record<string, string>): Promise<Any> {
  const res = await fetch(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  const json = (await res.json().catch(() => null)) as Any;
  if (!res.ok || !json?.access_token)
    throw new Error(
      `OAuth token request failed HTTP ${res.status}: ${JSON.stringify(json)}`,
    );
  return json;
}

// Refresh rotates the refresh token: store the new pair together,
// discard the old refresh token. Mutates auth in place so long
// actions holding the same object keep working.
export async function refreshOAuth(auth: CloudAuth): Promise<CloudAuth> {
  if (!auth.refreshToken)
    throw new Error("OAuth session expired — connect wallet again.");
  const json = await tokenRequest({
    grant_type: "refresh_token",
    client_id: oauthClientId(),
    refresh_token: auth.refreshToken,
  });
  const next = authFromTokenJson(json);
  auth.accessToken = next.accessToken;
  auth.refreshToken = next.refreshToken ?? auth.refreshToken;
  auth.expiresAt = next.expiresAt;
  storeTokens(auth);
  return auth;
}

export async function revokeOAuth(auth: CloudAuth): Promise<void> {
  const token = auth.refreshToken ?? auth.accessToken;
  clearStoredOAuth();
  if (!token || !oauthClientId()) return;
  try {
    await fetch(OAUTH_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: oauthClientId(),
        token,
      }).toString(),
    });
  } catch {
    /* local disconnect already done; revoke is best-effort */
  }
}

async function cloudGraphQL(
  auth: CloudAuth,
  query: string,
  variables?: Any,
  retried = false,
): Promise<{ status: number; json: Any; text: string }> {
  if (
    !retried &&
    auth.expiresAt !== null &&
    auth.expiresAt < Date.now() + 30_000 &&
    auth.refreshToken
  ) {
    await refreshOAuth(auth).catch(() => undefined);
  }
  const payload: Any = { query };
  if (variables) payload.variables = variables;
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json; charset=utf-8",
      Authorization: `Bearer ${auth.accessToken}`,
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let json: Any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  if (res.status === 401 && !retried && auth.refreshToken) {
    await refreshOAuth(auth);
    return cloudGraphQL(auth, query, variables, true);
  }
  return { status: res.status, json, text };
}

// Connect: build the authorize URL (PKCE S256 + state kept in
// localStorage for the popup callback) and open it in a popup — no
// wallet-select popup, no key form.
export async function startOAuth(): Promise<string> {
  const clientId = oauthClientId();
  if (!clientId) throw new Error("OAuth client id not configured.");
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  const challenge = b64url(new Uint8Array(digest));
  const state = b64url(crypto.getRandomValues(new Uint8Array(24)));
  const redirectUri = oauthRedirectUri();
  try {
    window.localStorage.setItem(
      OAUTH_PKCE_KEY,
      JSON.stringify({
        verifier,
        state,
        redirectUri,
        returnTo: window.location.pathname,
      }),
    );
  } catch {
    /* session storage unavailable */
  }
  const url = new URL(OAUTH_AUTHORIZE_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", OAUTH_SCOPES);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

// /oauth/callback route: verify state, surface authorize errors,
// exchange the one-time code, then restore the app path.
export async function finishOAuthFromUrl(): Promise<CloudAuth | null> {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code");
  const error = params.get("error");
  const onCallback = window.location.pathname.endsWith("/oauth/callback");
  if (!code && !error) return null;
  if (!onCallback && !code && !error) return null;
  let saved: Any = null;
  try {
    saved = JSON.parse(window.localStorage.getItem(OAUTH_PKCE_KEY) ?? "null");
  } catch {
    saved = null;
  }
  const restorePath = () => {
    try {
      window.localStorage.removeItem(OAUTH_PKCE_KEY);
    } catch {
      /* ignore */
    }
    const back =
      typeof saved?.returnTo === "string" && saved.returnTo
        ? saved.returnTo
        : "/";
    window.history.replaceState(null, "", back);
  };
  if (error) {
    restorePath();
    throw new Error(
      `Wallet connection was not approved (${error}). Connect again to retry.`,
    );
  }
  if (!saved || params.get("state") !== saved.state) {
    restorePath();
    throw new Error("OAuth state mismatch — connect wallet again.");
  }
  try {
    const json = await tokenRequest({
      grant_type: "authorization_code",
      client_id: oauthClientId(),
      code: code as string,
      redirect_uri: saved.redirectUri,
      code_verifier: saved.verifier,
    });
    const auth = authFromTokenJson(json);
    restorePath();
    return auth;
  } catch (e) {
    restorePath();
    throw e;
  }
}

// ---------------- Vault discovery ----------------
const VIEWER_QUERY =
  "query XIA { viewer { id wallets(first: 20) { edges { node { " +
  "id name state vaultAddresses { index address label } " +
  "custodyConfig { vaultCustodyConfig { vaultLauncherId } } } } } } }";
const VIEWER_QUERY_BASIC =
  "query XIA { viewer { id wallets(first: 20) { edges { node { " +
  "id name state vaultAddresses { index address label } } } } } }";

export async function loadVaults(auth: CloudAuth): Promise<VaultSnap[]> {
  let res = await cloudGraphQL(auth, VIEWER_QUERY);
  if (res.json?.errors && /custody|launcher/i.test(JSON.stringify(res.json.errors)))
    res = await cloudGraphQL(auth, VIEWER_QUERY_BASIC);
  const viewer = res.json?.data?.viewer;
  if (!viewer)
    throw new Error(
      `Chia Cloud Wallet not accepted HTTP ${res.status}: ${JSON.stringify(res.json ?? res.text).slice(0, 300)}`,
    );
  const list: VaultSnap[] = [];
  for (const edge of viewer.wallets?.edges ?? []) {
    const node = edge.node ?? {};
    const launcherId = normHex32(
      node.custodyConfig?.vaultCustodyConfig?.vaultLauncherId,
    );
    const addrs = [...(node.vaultAddresses ?? [])].sort(
      (a: Any, b: Any) => Number(a.index || 0) - Number(b.index || 0),
    );
    for (const a of addrs) {
      if (!a.address) continue;
      const snap: VaultSnap = {
        walletId: node.id,
        name: node.name || "Vault",
        address: a.address,
        addressIndex: Number(a.index || 0),
        ph: "",
        singletonPh: null,
        launcherId,
      };
      snap.ph = makeVaultCtx(snap).ph;
      list.push(snap);
    }
  }
  if (list.length === 0)
    throw new Error("Connected account sees 0 vaults — create a vault in Cloud Wallet first.");
  return list;
}

async function walkSingletonLineage(launcherId: string): Promise<string> {
  const launcher = await coinRecord(launcherId);
  if (!launcher) throw new Error(`Vault launcher coin ${launcherId} not found on Coinset.`);
  let parentId = launcherId;
  for (let depth = 0; depth < 500; depth++) {
    const children = await coinRecordsByParent(parentId);
    const ones = children.filter((r: Any) => r.coin.amount === 1);
    if (ones.length === 0)
      throw new Error(`No 1-mojo singleton descendant of ${parentId} on Coinset.`);
    const child = ones[0];
    const childId = X.coinIdOf(child.coin) as string;
    if (!child.spent) return child.coin.puzzle_hash.toLowerCase();
    parentId = childId;
  }
  throw new Error("Vault singleton lineage too deep.");
}

export async function discoverSingleton(
  auth: CloudAuth,
  ctx: VaultCtx,
): Promise<VaultCtx> {
  if (ctx.singletonPh) return ctx;
  let launcherId = ctx.launcherId;
  if (!launcherId) {
    const res = await cloudGraphQL(
      auth,
      "query XIA($address: String!) { vaultLauncherIdForAddress(address: $address) }",
      { address: ctx.address },
    );
    launcherId = normHex32(res.json?.data?.vaultLauncherIdForAddress);
    if (!launcherId)
      throw new Error(
        `Vault launcher not found for ${ctx.address} — send any XCH from this vault once, then reconnect.`,
      );
  }
  const singletonPh = await walkSingletonLineage(launcherId);
  return makeVaultCtx({ ...vaultSnapshot(ctx), launcherId, singletonPh });
}

// ---------------- Puzzles ----------------
function stateSExp(state: RegistryRecord[]) {
  return C.toSExp(
    state.map((r) => [
      C.hexToBytes(r.tickerId),
      BigInt(r.lot),
      C.hexToBytes(r.deployId),
      BigInt(r.remaining),
      BigInt(r.total),
      C.hexToBytes(r.deployer),
      BigInt(r.price),
      BigInt(r.max),
      (r.counts || []).map((c) => [C.hexToBytes(c[0]), BigInt(c[1])]),
    ]),
  );
}
export function registryPuzzle(launcherId: string, state: RegistryRecord[]) {
  const curried = C.curry(regMod, [
    C.hexToBytes(REG_MOD_HASH),
    C.hexToBytes(INSC_MOD_HASH),
    C.hexToBytes(launcherId),
    stateSExp(state),
  ]);
  return {
    puzzleHash: X.hx(C.treeHash(curried)) as string,
    puzzleReveal: X.hx(C.serialize(curried)) as string,
  };
}
export function inscriptionPuzzle(
  tickerId: string,
  lot: bigint,
  deployId: string,
  ownerPh: string,
) {
  const curried = C.curry(inscMod, [
    C.hexToBytes(INSC_MOD_HASH),
    C.hexToBytes(tickerId),
    C.intAtom(lot).atom,
    C.hexToBytes(deployId),
    C.hexToBytes(ownerPh),
  ]);
  return {
    puzzleHash: X.hx(C.treeHash(curried)) as string,
    puzzleReveal: X.hx(C.serialize(curried)) as string,
  };
}
function proofSExp(proof: RegistryState["proof"]) {
  if (!proof || "eve" in proof) return C.toSExp([1, null, null]);
  return C.toSExp([0, C.hexToBytes(proof.grandparent), stateSExp(proof.parentState)]);
}
function registrySpend(reg: RegistryState, mode: number, opArgs: Any) {
  const puzzle = registryPuzzle(reg.launcherId, reg.state);
  if (puzzle.puzzleHash !== reg.coin.puzzle_hash.toLowerCase())
    throw new Error(
      `Registry coin puzzle hash does not match indexed state: coin ${reg.coin.puzzle_hash} computed ${puzzle.puzzleHash}. Refresh and retry.`,
    );
  const solution = C.toSExp([mode, proofSExp(reg.proof), opArgs]);
  return {
    coin: reg.coin,
    puzzle_reveal: puzzle.puzzleReveal,
    solution: X.hx(C.serialize(solution)) as string,
  };
}
function childRegistry(reg: RegistryState, newState: RegistryRecord[]): RegistryState {
  const puzzle = registryPuzzle(reg.launcherId, newState);
  const coin = {
    parent_coin_info: reg.coinId,
    puzzle_hash: puzzle.puzzleHash,
    amount: 1,
  };
  return {
    launcherId: reg.launcherId,
    coin,
    coinId: X.coinIdOf(coin),
    state: newState,
    proof: { grandparent: reg.coin.parent_coin_info, parentState: reg.state },
  };
}
function settlementSpend(coin: Any, payment: Any) {
  return {
    coin,
    puzzle_reveal: `0x${X.SETTLEMENT_HEX}`,
    solution: X.hx(C.serialize(C.toSExp([payment.sexp]))) as string,
  };
}
function fundSettlement(
  makerCoinId: string,
  offered: bigint,
  returnAmount: bigint,
  nonceBytes: Uint8Array,
  ctx: VaultCtx,
) {
  const coin = {
    parent_coin_info: makerCoinId,
    puzzle_hash: X.SETTLEMENT_HASH,
    amount: Number(offered),
  };
  const payment = X.notarizedPayment(nonceBytes, [
    { phBytes: ctx.phBytes, amount: returnAmount, memos: [ctx.phBytes] },
  ]);
  return {
    spend: settlementSpend(coin, payment),
    label: "settlement",
    expectCreates: [{ ph: ctx.ph, amount: returnAmount, hint: ctx.ph }],
  };
}
const conditionHex = (opcode: number, argHex: string) =>
  X.hx(C.serialize(C.toSExp([opcode, C.hexToBytes(argHex)]))) as string;

// ---------------- BLS aggregate (buy) ----------------
const BP = BigInt(
  "0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaaab",
);
type Fp2 = [bigint, bigint];
const bmod = (a: bigint) => ((a % BP) + BP) % BP;
const bmul = (a: bigint, b: bigint) => bmod(a * b);
function bpow(a: bigint, e: bigint) {
  let r = 1n;
  a = bmod(a);
  while (e > 0n) {
    if (e & 1n) r = bmul(r, a);
    a = bmul(a, a);
    e >>= 1n;
  }
  return r;
}
const binv = (a: bigint) => bpow(a, BP - 2n);
function bsqrt(a: bigint) {
  const r = bpow(a, (BP + 1n) / 4n);
  return bmul(r, r) === bmod(a) ? r : null;
}
const a2 = (x: Fp2, y: Fp2): Fp2 => [bmod(x[0] + y[0]), bmod(x[1] + y[1])];
const sub2 = (x: Fp2, y: Fp2): Fp2 => [bmod(x[0] - y[0]), bmod(x[1] - y[1])];
const m2 = (x: Fp2, y: Fp2): Fp2 => [
  bmod(bmul(x[0], y[0]) - bmul(x[1], y[1])),
  bmod(bmul(x[0], y[1]) + bmul(x[1], y[0])),
];
const sq2 = (x: Fp2): Fp2 => [
  bmul(bmod(x[0] + x[1]), bmod(x[0] - x[1])),
  bmul(2n, bmul(x[0], x[1])),
];
const div2 = (x: Fp2, y: Fp2): Fp2 =>
  m2(x, [bmul(y[0], binv(bmod(bmul(y[0], y[0]) + bmul(y[1], y[1])))),
    bmod(-bmul(y[1], binv(bmod(bmul(y[0], y[0]) + bmul(y[1], y[1])))))]);
const eq2 = (x: Fp2, y: Fp2) => x[0] === y[0] && x[1] === y[1];
const neg2 = (x: Fp2): Fp2 => [bmod(-x[0]), bmod(-x[1])];
function sqrt2(a: Fp2): Fp2 | null {
  if (a[1] === 0n) {
    const r = bsqrt(a[0]);
    if (r !== null) return [r, 0n];
    const r2 = bsqrt(bmod(-a[0]));
    return r2 === null ? null : [0n, r2];
  }
  let alpha = bsqrt(bmod(bmul(a[0], a[0]) + bmul(a[1], a[1])));
  if (alpha === null) return null;
  for (let i = 0; i < 2; i++) {
    const x0 = bsqrt(bmul(bmod(a[0] + alpha), binv(2n)));
    if (x0 !== null && x0 !== 0n) {
      const cand: Fp2 = [x0, bmul(a[1], binv(bmul(2n, x0)))];
      if (eq2(sq2(cand), a)) return cand;
    }
    alpha = bmod(-alpha);
  }
  return null;
}
function g2Decompress(bytes: Uint8Array) {
  if (bytes.length !== 96) throw new Error("Signature must be 96 bytes.");
  if (!((bytes[0] ?? 0) & 0x80)) throw new Error("Signature not compressed.");
  if ((bytes[0] ?? 0) & 0x40) return null;
  const sort = !!((bytes[0] ?? 0) & 0x20);
  const x1b = Uint8Array.from(bytes.slice(0, 48));
  x1b[0] = (x1b[0] ?? 0) & 0x1f;
  const toBig = (b: Uint8Array) => {
    let v = 0n;
    for (const byte of b) v = (v << 8n) | BigInt(byte);
    return v;
  };
  const x: Fp2 = [toBig(bytes.slice(48, 96)), toBig(x1b)];
  if (x[0] >= BP || x[1] >= BP) throw new Error("Signature x out of field.");
  let y = sqrt2(a2(m2(sq2(x), x), [4n, 4n]));
  if (y === null) throw new Error("Signature point not on curve.");
  const half = (BP - 1n) / 2n;
  const largest = y[1] > half || (y[1] === 0n && y[0] > half);
  if (largest !== sort) y = neg2(y);
  return { x, y };
}
function g2Compress(pt: { x: Fp2; y: Fp2 } | null) {
  const out = new Uint8Array(96);
  if (pt === null) {
    out[0] = 0xc0;
    return out;
  }
  const put = (v: bigint, off: number) => {
    for (let i = 47; i >= 0; i--) {
      out[off + i] = Number(v & 255n);
      v >>= 8n;
    }
  };
  put(pt.x[1], 0);
  put(pt.x[0], 48);
  const half = (BP - 1n) / 2n;
  out[0] = (out[0] ?? 0) | 0x80;
  if (pt.y[1] > half || (pt.y[1] === 0n && pt.y[0] > half))
    out[0] = (out[0] ?? 0) | 0x20;
  return out;
}
function g2Add(
  p: { x: Fp2; y: Fp2 } | null,
  q: { x: Fp2; y: Fp2 } | null,
) {
  if (p === null) return q;
  if (q === null) return p;
  let lam: Fp2;
  if (eq2(p.x, q.x)) {
    if (eq2(p.y, neg2(q.y))) return null;
    lam = div2(m2([3n, 0n], sq2(p.x)), m2([2n, 0n], p.y));
  } else {
    lam = div2(sub2(q.y, p.y), sub2(q.x, p.x));
  }
  const x3 = sub2(sub2(sq2(lam), p.x), q.x);
  return { x: x3, y: sub2(m2(lam, sub2(p.x, x3)), p.y) };
}
function blsAggregate(hexes: string[]): string {
  let acc: { x: Fp2; y: Fp2 } | null = null;
  for (const h of hexes) acc = g2Add(acc, g2Decompress(C.hexToBytes(h)));
  return `0x${C.bytesToHex(g2Compress(acc))}`;
}

// ---------------- Compose + checks (proven v5) ----------------
function hintHex(cond: Any): string | null {
  const a = cond.args[2];
  if (!a || !a.pair) return null;
  const first = a.pair[0];
  return first && !first.pair ? `0x${C.bytesToHex(first.atom)}` : null;
}
function hasCreate(conds: Any[], ph: string, amount: bigint, hint?: string) {
  return conds.some(
    (c) =>
      c.opcode === 51 &&
      XC.condArgHex(c, 0) === ph &&
      XC.condArgInt(c, 1) === amount &&
      (hint === undefined || hintHex(c) === hint),
  );
}
type ExtraItem = {
  spend: Any;
  label: string;
  expectCreates?: { ph: string; amount: bigint; hint?: string }[];
  expectAnnMsg?: string;
  allowSig?: boolean;
  vaultPh?: string;
};
type Plan = {
  offered: bigint;
  extraConditions: { opcode: number; argHex: string }[];
  ctx: VaultCtx;
  mode?: "offer";
  targetCoinId: string | null;
  spentCoinId?: string | null;
  allowUnsatisfied?: string[];
  fee?: bigint;
  expectedFee?: bigint;
  preSpends?: ExtraItem[];
  aggregateWith?: string;
  buildExtra: (makerCoinId: string) => ExtraItem[];
};

function compose(plan: Plan, makerSpends: Any[], cloudSig: string) {
  const checks: { name: string; ok: boolean; detail: string }[] = [];
  const check = (name: string, ok: boolean, detail = "") => {
    checks.push({ name, ok: !!ok, detail });
    return !!ok;
  };
  const ctx = plan.ctx;
  if (!makerSpends?.length) throw new Error("No maker spends in Cloud offer.");
  const perSpend = makerSpends.map((sp, i) =>
    XC.makerSpendConditions(sp, i, ctx.ph),
  );
  const makerConds: Any[] = perSpend.flatMap((p: Any) => p.conds);
  const create = makerConds.find(
    (c) =>
      c.opcode === 51 &&
      XC.condArgHex(c, 0) === X.SETTLEMENT_HASH &&
      XC.condArgInt(c, 1) === plan.offered,
  );
  check(`Maker creates settlement coin ${plan.offered} mojos`, !!create);
  if (!create) throw new Error("Settlement coin creation not found in maker spend.");
  const makerCoin = makerSpends[create.spendIndex].coin;
  const makerCoinId = X.coinIdOf(makerCoin) as string;
  check(
    "Maker coin is selected vault coin",
    makerCoin.puzzle_hash.toLowerCase() === ctx.ph,
    makerCoinId,
  );
  for (const ec of plan.extraConditions) {
    const found = makerConds.find(
      (c) =>
        c.opcode === ec.opcode &&
        XC.condArgHex(c, 0) === ec.argHex &&
        c.spendIndex === create.spendIndex,
    );
    check(`extraCondition ${ec.opcode} on maker spend`, !!found, ec.argHex);
  }
  const reserveFee = makerConds
    .filter(
      (c) =>
        c.opcode === 52 &&
        makerSpends[c.spendIndex].coin.puzzle_hash.toLowerCase() === ctx.ph,
    )
    .reduce((s: bigint, c: Any) => s + (XC.condArgInt(c, 0) || 0n), 0n);
  check("Maker RESERVE_FEE", reserveFee === (plan.fee ?? FEE), String(reserveFee));
  const allEvaluated = perSpend.every((p: Any) => p.source === "CLVM evaluated");
  const recv = makerConds.filter((c) => c.opcode === 67).length;
  const send = makerConds.filter((c) => c.opcode === 66).length;
  if (allEvaluated && recv > 0)
    check("Vault RECEIVE_MESSAGE matched", send >= recv, `${recv}/${send}`);
  check(
    "Cloud signature present",
    /^0x[0-9a-f]{192}$/i.test(cloudSig) && !/^0x0+$/.test(cloudSig),
  );

  const extra = plan.buildExtra(makerCoinId);
  const pre = plan.preSpends ?? [];
  const allSpends = [
    ...makerSpends,
    ...pre.map((p) => p.spend),
    ...extra.map((p) => p.spend),
  ];
  let inputs = 0n;
  let outputs = 0n;
  const unknown: string[] = [];
  for (const sp of makerSpends) inputs += BigInt(sp.coin.amount);
  for (const c of makerConds)
    if (c.opcode === 51) outputs += XC.condArgInt(c, 1) || 0n;
  perSpend.forEach((p: Any, i: number) => {
    if (p.unknownOutputs != null) outputs += p.unknownOutputs;
    if (p.unknown) unknown.push(`maker #${i}`);
  });
  const items = [
    ...pre.map((item) => ({ item, isPre: true })),
    ...extra.map((item) => ({ item, isPre: false })),
  ];
  const itemResults = items.map(({ item, isPre }, idx) => {
    if (!isPre) {
      try {
        return {
          conds: XC.conditionsOfSpend(item.spend),
          source: "CLVM evaluated",
          unknownOutputs: null as bigint | null,
          unknown: false,
        };
      } catch (e) {
        throw new Error(`${item.label} spend CLVM check failed: ${errText(e)}`);
      }
    }
    return XC.makerSpendConditions(item.spend, idx, item.vaultPh || ctx.ph);
  });
  const allItemsEvaluated = itemResults.every(
    (r: Any) => r.source === "CLVM evaluated",
  );
  items.forEach(({ item }, idx) => {
    inputs += BigInt(item.spend.coin.amount);
    const conds: Any[] = itemResults[idx].conds;
    if (itemResults[idx].unknownOutputs != null)
      outputs += itemResults[idx].unknownOutputs;
    if (itemResults[idx].unknown) unknown.push(item.label);
    for (const c of conds)
      if (c.opcode === 51) outputs += XC.condArgInt(c, 1) || 0n;
    for (const ec of item.expectCreates ?? [])
      check(
        `${item.label} creates ${ec.amount} to ${ec.ph}`,
        hasCreate(conds, ec.ph, ec.amount, ec.hint),
      );
    if (item.expectAnnMsg) {
      const ann = conds.find((c) => c.opcode === 60);
      check(
        `${item.label} announcement matches`,
        !!ann && XC.condArgHex(ann, 0) === item.expectAnnMsg,
      );
    }
    const revealHash = X.hx(
      C.treeHash(C.parse(C.hexToBytes(item.spend.puzzle_reveal))),
    );
    check(
      `${item.label} reveal hash = coin puzzle hash`,
      revealHash === item.spend.coin.puzzle_hash.toLowerCase(),
    );
    if (!item.allowSig) {
      const sigs = conds.filter((c) => c.opcode >= 43 && c.opcode <= 50);
      check(`${item.label} needs no signature`, sigs.length === 0);
    }
  });
  const seen = new Set<string>();
  const dups: string[] = [];
  for (const sp of allSpends) {
    const id = X.coinIdOf(sp.coin);
    if (seen.has(id)) dups.push(id);
    seen.add(id);
  }
  check("No duplicate coin spends", dups.length === 0, dups.join(","));
  const coinAnn = new Set<string>();
  const puzzleAnn = new Set<string>();
  const coinIds = new Set<string>();
  const puzzleHashes = new Set<string>();
  const allConds: { cond: Any; coin: Any; label: string }[] = [];
  makerSpends.forEach((sp, i) => {
    coinIds.add(X.coinIdOf(sp.coin));
    puzzleHashes.add(sp.coin.puzzle_hash.toLowerCase());
    for (const cond of perSpend[i].conds)
      allConds.push({ cond, coin: sp.coin, label: `maker #${i}` });
  });
  items.forEach(({ item }, idx) => {
    coinIds.add(X.coinIdOf(item.spend.coin));
    puzzleHashes.add(item.spend.coin.puzzle_hash.toLowerCase());
    for (const cond of itemResults[idx].conds)
      allConds.push({ cond, coin: item.spend.coin, label: item.label });
  });
  for (const e of allConds) {
    if (e.cond.opcode === 60)
      coinAnn.add(
        X.hx(
          C.sha256(
            C.concatBytes([
              C.hexToBytes(X.coinIdOf(e.coin)),
              C.hexToBytes(XC.condArgHex(e.cond, 0)),
            ]),
          ),
        ),
      );
    if (e.cond.opcode === 62)
      puzzleAnn.add(
        X.hx(
          C.sha256(
            C.concatBytes([
              C.hexToBytes(e.coin.puzzle_hash.toLowerCase()),
              C.hexToBytes(XC.condArgHex(e.cond, 0)),
            ]),
          ),
        ),
      );
  }
  const allowUnsat = new Set(plan.allowUnsatisfied ?? []);
  const unsat: string[] = [];
  for (const e of allConds) {
    const arg = XC.condArgHex(e.cond, 0);
    if (e.cond.opcode === 61 && !coinAnn.has(arg)) unsat.push(`${e.label} 61`);
    if (e.cond.opcode === 63 && !puzzleAnn.has(arg) && !allowUnsat.has(arg))
      unsat.push(`${e.label} 63`);
    if (e.cond.opcode === 64 && !coinIds.has(arg)) unsat.push(`${e.label} 64`);
    if (e.cond.opcode === 65 && !puzzleHashes.has(arg) && !allowUnsat.has(arg))
      unsat.push(`${e.label} 65`);
  }
  if (allEvaluated && allItemsEvaluated)
    check("Announcements/concurrent satisfied", unsat.length === 0, unsat.join("; "));
  const fee = inputs - outputs;
  const expectedFee = plan.expectedFee ?? plan.fee ?? FEE;
  check(
    `Bundle balance fee = ${expectedFee}`,
    unknown.length === 0 && fee === expectedFee,
    `inputs ${inputs} outputs ${outputs} fee ${fee}`,
  );
  return {
    bundle: {
      coin_spends: allSpends,
      aggregated_signature: plan.aggregateWith
        ? blsAggregate([cloudSig, plan.aggregateWith])
        : cloudSig,
    },
    checks,
    allOk: checks.every((c) => c.ok),
    makerCoinId,
  };
}

function adler32(bytes: Uint8Array) {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}
export function encodeOffer(bundle: Any): string {
  const parts: Uint8Array[] = [];
  const count = bundle.coin_spends.length;
  const head = new Uint8Array(4);
  head[0] = (count >>> 24) & 255;
  head[1] = (count >>> 16) & 255;
  head[2] = (count >>> 8) & 255;
  head[3] = count & 255;
  parts.push(head);
  for (const sp of bundle.coin_spends) {
    parts.push(C.hexToBytes(sp.coin.parent_coin_info));
    parts.push(C.hexToBytes(sp.coin.puzzle_hash));
    let amt = BigInt(sp.coin.amount);
    const amtBytes = new Uint8Array(8);
    for (let i = 7; i >= 0; i--) {
      amtBytes[i] = Number(amt & 255n);
      amt >>= 8n;
    }
    parts.push(amtBytes);
    parts.push(C.hexToBytes(sp.puzzle_reveal));
    parts.push(C.hexToBytes(sp.solution));
  }
  parts.push(C.hexToBytes(bundle.aggregated_signature));
  const raw = C.concatBytes(parts) as Uint8Array;
  const dict = W.XIAOfferDecode.dictionaryFor(6) as Uint8Array;
  const dictId = adler32(dict);
  const rawAdler = adler32(raw);
  const zlib: Uint8Array[] = [
    new Uint8Array([
      0x78, 0xbb,
      (dictId >>> 24) & 255, (dictId >>> 16) & 255,
      (dictId >>> 8) & 255, dictId & 255,
    ]),
  ];
  let at = 0;
  while (at < raw.length || at === 0) {
    const chunk = Math.min(65535, raw.length - at);
    const bh = new Uint8Array(5);
    bh[0] = at + chunk >= raw.length ? 1 : 0;
    bh[1] = chunk & 255;
    bh[2] = (chunk >> 8) & 255;
    const nlen = chunk ^ 0xffff;
    bh[3] = nlen & 255;
    bh[4] = (nlen >> 8) & 255;
    zlib.push(bh, raw.slice(at, at + chunk));
    at += chunk;
    if (bh[0] === 1) break;
  }
  zlib.push(
    new Uint8Array([
      (rawAdler >>> 24) & 255, (rawAdler >>> 16) & 255,
      (rawAdler >>> 8) & 255, rawAdler & 255,
    ]),
  );
  const payload = C.concatBytes([new Uint8Array([0, 6]), ...zlib]);
  return C.puzzleHashToAddress(payload, "offer");
}
export async function decodeOffer(offer: string): Promise<Any> {
  return XC.decodeOfferString(offer.replace(/\s+/g, ""));
}

// ---------------- Action plans ----------------
function deployPlan(
  reg: RegistryState,
  ctx: VaultCtx,
  ticker: string,
  lot: bigint,
  supply: bigint,
  price: bigint,
  max: bigint,
): Plan {
  if (!/^[A-Z][A-Z0-9]{0,9}$/.test(ticker))
    throw new Error("Ticker must be 1-10 chars A-Z0-9, first A-Z.");
  if (lot < 100n) throw new Error("Mint lot must be at least 100.");
  if (supply < 1000n) throw new Error("Max supply must be at least 1,000.");
  if (supply % lot !== 0n) throw new Error("Max supply must be a multiple of mint lot.");
  const totalLots = supply / lot;
  if (max > totalLots) throw new Error(`Max per wallet must be at most ${totalLots} lots.`);
  if (reg.state.some((r) => r.ticker === ticker))
    throw new Error(`${ticker} already deployed.`);
  const tickerId = C.sha256(C.utf8Bytes(ticker)) as Uint8Array;
  const deployId = C.sha256(
    C.concatBytes([tickerId, ctx.phBytes, C.hexToBytes(reg.coinId)]),
  ) as Uint8Array;
  const record: RegistryRecord = {
    ticker,
    tickerId: X.hx(tickerId),
    lot: lot.toString(),
    deployId: X.hx(deployId),
    remaining: totalLots.toString(),
    total: totalLots.toString(),
    deployer: ctx.ph,
    price: price.toString(),
    max: max.toString(),
    counts: [],
  };
  const child = childRegistry(reg, [...reg.state, record]);
  const msg = C.treeHash(
    C.toSExp([
      C.utf8Bytes("XIA4DEPLOY"), tickerId, deployId, lot, supply,
      ctx.phBytes, price, max,
    ]),
  );
  const annId = X.hx(
    C.sha256(C.concatBytes([C.hexToBytes(reg.coinId), msg])),
  ) as string;
  const spend = registrySpend(
    reg,
    0,
    C.toSExp([C.utf8Bytes(ticker), ticker.length, lot, supply, ctx.phBytes, price, max]),
  );
  const offered = FEE;
  return {
    offered,
    ctx,
    extraConditions: [
      { opcode: 61, argHex: annId },
      { opcode: 64, argHex: reg.coinId },
    ],
    targetCoinId: child.coinId,
    buildExtra: (makerCoinId) => [
      fundSettlement(
        makerCoinId, offered, offered,
        C.treeHash(C.toSExp([C.utf8Bytes("XIA4DEPLOYFUND"), C.hexToBytes(reg.coinId)])),
        ctx,
      ),
      {
        spend,
        label: "registry deploy",
        expectAnnMsg: X.hx(msg),
        expectCreates: [
          { ph: child.coin.puzzle_hash, amount: 1n, hint: reg.launcherId },
        ],
      },
    ],
  };
}

// Bulk mint: quantity registry spends chained in one bundle. Each
// spend creates the next registry coin, one inscription lot to the
// delegate owner, and (paid mint) the exact mint price to the
// deployer. Maker extraConditions assert every mint announcement
// and every registry coin, so the Cloud signature funds only this
// exact bulk mint. Offered covers quantity x (price + 1 mojo) plus
// the fee settlement return.
function mintPlan(
  reg: RegistryState,
  ctx: VaultCtx,
  ticker: string,
  quantity: number,
): Plan {
  requireSingleton(ctx);
  const delegatePh = ctx.delegatePh as string;
  let current = reg;
  const spends: ExtraItem[] = [];
  const extraConditions: Plan["extraConditions"] = [];
  let totalPrice = 0n;
  let lastInscCoinId = "";
  for (let i = 0; i < quantity; i++) {
    const record = current.state.find((r) => r.ticker === ticker);
    if (!record) throw new Error(`${ticker} not deployed in registry.`);
    const remaining = BigInt(record.remaining);
    if (remaining <= 0n) throw new Error(`${ticker} minted out.`);
    const price = BigInt(record.price);
    const max = BigInt(record.max);
    const counts = (record.counts || []).map(
      (c) => [c[0], c[1]] as [string, string],
    );
    if (max > 0n) {
      const mine = counts.find((c) => c[0] === delegatePh);
      const myCount = mine ? BigInt(mine[1]) : 0n;
      if (myCount >= max)
        throw new Error(
          `Max per wallet reached: ${myCount} / ${max} lots of ${ticker}.`,
        );
      if (mine) mine[1] = (myCount + 1n).toString();
      else counts.push([delegatePh, "1"]);
    }
    const newRecord: RegistryRecord = {
      ...record,
      remaining: (remaining - 1n).toString(),
      counts,
    };
    const newState = current.state.map((r) =>
      r.tickerId === record.tickerId ? newRecord : r,
    );
    const child = childRegistry(current, newState);
    const insc = inscriptionPuzzle(
      record.tickerId, BigInt(record.lot), record.deployId, delegatePh,
    );
    const inscCoin = {
      parent_coin_info: current.coinId,
      puzzle_hash: insc.puzzleHash,
      amount: 1,
    };
    lastInscCoinId = X.coinIdOf(inscCoin);
    const msg = C.treeHash(
      C.toSExp([
        C.utf8Bytes("XIA4MINT"), C.hexToBytes(record.tickerId),
        C.hexToBytes(record.deployId), BigInt(record.lot),
        ctx.delegateBytes, price, max, C.hexToBytes(record.deployer),
      ]),
    );
    const annId = X.hx(
      C.sha256(C.concatBytes([C.hexToBytes(current.coinId), msg])),
    ) as string;
    extraConditions.push(
      { opcode: 61, argHex: annId },
      { opcode: 64, argHex: current.coinId },
    );
    const expectCreates: ExtraItem["expectCreates"] = [
      { ph: child.coin.puzzle_hash, amount: 1n, hint: current.launcherId },
      { ph: insc.puzzleHash, amount: 1n, hint: delegatePh },
    ];
    if (price > 0n)
      expectCreates.push({ ph: record.deployer, amount: price, hint: record.deployer });
    spends.push({
      spend: registrySpend(
        current, 1,
        C.toSExp([C.hexToBytes(record.tickerId), ctx.delegateBytes]),
      ),
      label: `registry mint ${i + 1}`,
      expectAnnMsg: X.hx(msg),
      expectCreates,
    });
    totalPrice += price;
    current = child;
  }
  const offered = totalPrice + BigInt(quantity) + FEE;
  return {
    offered,
    ctx,
    extraConditions,
    targetCoinId: lastInscCoinId,
    buildExtra: (makerCoinId) => [
      fundSettlement(
        makerCoinId, offered, FEE,
        C.treeHash(
          C.toSExp([C.utf8Bytes("XIA4MINTFUND"), C.hexToBytes(reg.coinId)]),
        ),
        ctx,
      ),
      ...spends,
    ],
  };
}

function requestedAnnFor(inscCoinId: string, price: bigint, sellerPh: string) {
  const nonce = C.treeHash(C.toSExp([C.hexToBytes(inscCoinId)]));
  const payment = X.notarizedPayment(nonce, [
    { phBytes: C.hexToBytes(sellerPh), amount: price, memos: [C.hexToBytes(sellerPh)] },
  ]);
  return {
    nonce,
    payment,
    annId: X.announcementId(
      settlementPhBytes, C.hexToBytes(payment.messageHash),
    ) as string,
  };
}
function actionMsgFor(opts: {
  ctx: VaultCtx;
  inscCoinId: string;
  tickerId: string;
  deployId: string;
  lot: string;
  action: number;
  recipientPh: string;
  price: bigint;
  requestedAnnId: string | null;
}) {
  return C.treeHash(
    C.toSExp([
      C.utf8Bytes("XIA5ACTION"), opts.ctx.phBytes, opts.ctx.singletonBytes,
      C.hexToBytes(opts.inscCoinId), C.hexToBytes(opts.tickerId),
      C.hexToBytes(opts.deployId), BigInt(opts.lot), opts.action,
      C.hexToBytes(opts.recipientPh), opts.price, opts.ctx.phBytes,
      opts.requestedAnnId ? C.hexToBytes(opts.requestedAnnId) : 0,
    ]),
  ) as Uint8Array;
}

// Delegate action: 0 transfer, 1 burn, 2 sell. Inscription spend is
// unsigned and valid only inside the exact Cloud-approved maker
// bundle (60/62/61/64 binding vault, singleton, coin, ticker,
// deploy, lot, action, recipient, price, requested payment).
function delegatePlan(
  lot: Lot,
  ctx: VaultCtx,
  action: 0 | 1 | 2,
  recipientPh: string,
  price: bigint,
): Plan & { descendantCoinId: string | null; requestedAnnId: string | null } {
  requireSingleton(ctx);
  const insc = inscriptionPuzzle(
    lot.tickerId, BigInt(lot.lot), lot.deployId, ctx.delegatePh as string,
  );
  if (insc.puzzleHash !== lot.coin.puzzle_hash.toLowerCase())
    throw new Error(
      `Lot coin is not delegate-owned by vault ${ctx.address} — select the vault that owns this lot.`,
    );
  const requested =
    action === 2 ? requestedAnnFor(lot.coinId, price, ctx.ph) : null;
  const recipient =
    action === 1 ? ctx.ph : action === 2 ? X.SETTLEMENT_HASH : recipientPh;
  const msg = actionMsgFor({
    ctx, inscCoinId: lot.coinId, tickerId: lot.tickerId,
    deployId: lot.deployId, lot: lot.lot, action,
    recipientPh: recipient, price,
    requestedAnnId: requested?.annId ?? null,
  });
  const msgHex = X.hx(msg) as string;
  const descendant =
    action === 1
      ? null
      : inscriptionPuzzle(lot.tickerId, BigInt(lot.lot), lot.deployId, recipient);
  const descendantCoin = descendant
    ? { parent_coin_info: lot.coinId, puzzle_hash: descendant.puzzleHash, amount: 1 }
    : null;
  const offered = FEE;
  const buildSpend = (makerCoinId: string) => {
    const delegate = delegatePuzzleFor(
      ctx.phBytes, ctx.singletonBytes as Uint8Array,
    );
    const ownerSolution = C.toSExp([
      action, C.hexToBytes(lot.coinId), C.hexToBytes(lot.tickerId),
      C.hexToBytes(lot.deployId), BigInt(lot.lot),
      C.hexToBytes(makerCoinId), C.hexToBytes(recipient), price,
      ctx.phBytes, requested ? C.hexToBytes(requested.annId) : 0,
    ]);
    const solution = C.toSExp([action === 1 ? 1 : 0, delegate.sexp, ownerSolution]);
    return {
      coin: lot.coin,
      puzzle_reveal: insc.puzzleReveal,
      solution: X.hx(C.serialize(solution)) as string,
    };
  };
  return {
    offered,
    ctx,
    mode: action === 2 ? "offer" : undefined,
    extraConditions: [
      { opcode: 60, argHex: msgHex },
      { opcode: 62, argHex: msgHex },
      {
        opcode: 61,
        argHex: X.hx(C.sha256(C.concatBytes([C.hexToBytes(lot.coinId), msg]))),
      },
      { opcode: 64, argHex: lot.coinId },
    ],
    targetCoinId: descendantCoin ? X.coinIdOf(descendantCoin) : null,
    spentCoinId: action === 1 ? lot.coinId : null,
    allowUnsatisfied: requested ? [requested.annId] : [],
    descendantCoinId: descendantCoin ? X.coinIdOf(descendantCoin) : null,
    requestedAnnId: requested?.annId ?? null,
    buildExtra: (makerCoinId) => {
      const items: ExtraItem[] = [];
      if (action !== 2) {
        items.push(
          fundSettlement(
            makerCoinId, offered, action === 1 ? offered + 1n : offered,
            C.treeHash(
              C.toSExp([
                C.utf8Bytes("XIA5ACTIONFUND"), C.hexToBytes(lot.coinId),
                C.hexToBytes(msgHex),
              ]),
            ),
            ctx,
          ),
        );
      }
      items.push({
        spend: buildSpend(makerCoinId),
        label: "inscription delegate",
        expectCreates: descendant
          ? [{ ph: descendant.puzzleHash, amount: 1n, hint: recipient }]
          : [],
      });
      return items;
    },
  };
}

// ---------------- Buy: validate seller offer, taker compose ----------------
function curryArgsOf(prog: Any): Any[] {
  if (!prog.pair) throw new Error("Puzzle reveal is not curried.");
  const items: Any[] = [];
  let node = prog;
  while (node.pair) {
    items.push(node.pair[0]);
    node = node.pair[1];
  }
  if (items.length !== 3) throw new Error("Puzzle reveal is not curry form.");
  const args: Any[] = [];
  let env = items[2];
  while (env.pair) {
    const envItems: Any[] = [];
    let n = env;
    while (n.pair) {
      envItems.push(n.pair[0]);
      n = n.pair[1];
    }
    if (envItems.length !== 3 || !envItems[1].pair) break;
    args.push(envItems[1].pair[1]);
    env = envItems[2];
  }
  return args;
}
function curryModHashOf(prog: Any): string {
  if (!prog.pair) throw new Error("Puzzle reveal is not curried.");
  const items: Any[] = [];
  let node = prog;
  while (node.pair) {
    items.push(node.pair[0]);
    node = node.pair[1];
  }
  if (items.length !== 3 || !items[1].pair)
    throw new Error("Puzzle reveal is not curry form.");
  return X.hx(C.treeHash(items[1].pair[1]));
}
function sexpList(sexp: Any): Any[] {
  const out: Any[] = [];
  let node = sexp;
  while (node?.pair) {
    out.push(node.pair[0]);
    node = node.pair[1];
  }
  return out;
}
const sexpInt = (sexp: Any): bigint => XC.condArgInt({ args: [sexp] }, 0);

async function buyPlan(
  offerText: string,
  price: bigint,
  sellerPh: string,
  ctx: VaultCtx,
): Promise<Plan & { makerCoinId: string }> {
  requireSingleton(ctx);
  const decoded = await decodeOffer(offerText);
  const makerSpends: Any[] = decoded.coin_spends;
  let inscSpend: Any = null;
  let inscConds: Any[] = [];
  for (const sp of makerSpends) {
    if (BigInt(sp.coin.amount) !== 1n) continue;
    try {
      const conds = XC.conditionsOfSpend(sp);
      if (
        conds.some((c: Any) => c.opcode === 63) &&
        conds.some((c: Any) => c.opcode === 51 && XC.condArgInt(c, 1) === 1n)
      ) {
        inscSpend = sp;
        inscConds = conds;
      }
    } catch {
      /* singleton/vault spends may not evaluate */
    }
  }
  if (!inscSpend) throw new Error("No inscription maker spend in offer.");
  const args = curryArgsOf(C.parse(C.hexToBytes(inscSpend.puzzle_reveal)));
  if (
    args.length !== 5 || args[0].pair ||
    `0x${C.bytesToHex(args[0].atom)}` !== INSC_MOD_HASH
  )
    throw new Error("Maker spend is not inscription puzzle.");
  const tickerId = X.hx(args[1].atom) as string;
  const deployId = X.hx(args[3].atom) as string;
  const lotAmt = sexpInt(args[2]);
  const ownerPh = `0x${C.bytesToHex(args[4].atom)}`;
  const makerCoinId = X.coinIdOf(inscSpend.coin) as string;
  const solution = sexpList(C.parse(C.hexToBytes(inscSpend.solution)));
  if (solution.length !== 3 || sexpInt(solution[0]) !== 0n)
    throw new Error("Inscription solution is not transfer mode.");
  const ownerPuzzle = solution[1];
  if (X.hx(C.treeHash(ownerPuzzle)) !== ownerPh)
    throw new Error("Owner puzzle hash mismatch in offer.");
  if (curryModHashOf(ownerPuzzle) !== DELEGATE_MOD_HASH)
    throw new Error("Owner puzzle is not delegate puzzle.");
  const dArgs = curryArgsOf(ownerPuzzle);
  if (dArgs.length !== 3) throw new Error("Delegate puzzle args must be 3.");
  const sellerVault = X.hx(dArgs[0].atom) as string;
  const sellerSingleton = X.hx(dArgs[1].atom) as string;
  if (`0x${C.bytesToHex(dArgs[2].atom)}` !== X.SETTLEMENT_HASH)
    throw new Error("Delegate settlement puzzle mismatch.");
  if (ctx.ph === sellerVault || ctx.singletonPh === sellerSingleton)
    throw new Error(
      "Self-buy blocked: selected vault is the seller vault. Select a second vault to buy.",
    );
  if (sellerVault !== sellerPh.toLowerCase())
    throw new Error("Seller does not match offer delegate vault.");
  const os = sexpList(solution[2]);
  if (os.length !== 10) throw new Error("Delegate solution must have 10 fields.");
  if (sexpInt(os[0]) !== 2n) throw new Error("Delegate action is not sell.");
  if (`0x${C.bytesToHex(os[1].atom)}` !== makerCoinId)
    throw new Error("Delegate inscription coin mismatch.");
  if (
    `0x${C.bytesToHex(os[2].atom)}` !== tickerId ||
    `0x${C.bytesToHex(os[3].atom)}` !== deployId ||
    sexpInt(os[4]) !== lotAmt
  )
    throw new Error("Delegate ticker/deploy/lot mismatch.");
  if (`0x${C.bytesToHex(os[6].atom)}` !== X.SETTLEMENT_HASH)
    throw new Error("Delegate recipient is not settlement.");
  if (sexpInt(os[7]) !== price)
    throw new Error(`Price does not match offer: offer ${sexpInt(os[7])} mojos.`);
  if (`0x${C.bytesToHex(os[8].atom)}` !== sellerPh.toLowerCase())
    throw new Error("Delegate seller mismatch.");
  const requested = requestedAnnFor(makerCoinId, price, sellerPh);
  if (`0x${C.bytesToHex(os[9].atom)}` !== requested.annId)
    throw new Error("Requested announcement mismatch in offer.");
  const osMaker = `0x${C.bytesToHex(os[5].atom)}`;
  const listedPh = XC.condArgHex(
    inscConds.find((c) => c.opcode === 51 && XC.condArgInt(c, 1) === 1n),
    0,
  ) as string;
  const expectListed = inscriptionPuzzle(
    tickerId, lotAmt, deployId, X.SETTLEMENT_HASH,
  ).puzzleHash;
  if (listedPh !== expectListed) throw new Error("Listed descendant puzzle mismatch.");
  const listedCoin = {
    parent_coin_info: makerCoinId,
    puzzle_hash: listedPh,
    amount: 1,
  };
  const listedCoinId = X.coinIdOf(listedCoin) as string;
  let sellerMaker: Any = null;
  let sellerMakerConds: Any[] = [];
  let singletonSpend: Any = null;
  for (const sp of makerSpends) {
    if (X.coinIdOf(sp.coin) === osMaker) {
      sellerMaker = sp;
      sellerMakerConds = XC.makerSpendConditions(sp, 0, sellerPh).conds;
    }
    if (sp.coin.puzzle_hash.toLowerCase() === sellerSingleton)
      singletonSpend = sp;
  }
  if (!sellerMaker) throw new Error("Seller maker coin not in offer.");
  if (!singletonSpend) throw new Error("Seller singleton spend not in offer.");
  const msg = actionMsgFor({
    ctx: { ...ctx, phBytes: C.hexToBytes(sellerVault), singletonBytes: C.hexToBytes(sellerSingleton) },
    inscCoinId: makerCoinId, tickerId, deployId, lot: lotAmt.toString(),
    action: 2, recipientPh: X.SETTLEMENT_HASH, price,
    requestedAnnId: requested.annId,
  });
  const msgHex = X.hx(msg) as string;
  const makerHas = (opcode: number, argHex: string) =>
    sellerMakerConds.some(
      (c) => c.opcode === opcode && XC.condArgHex(c, 0) === argHex,
    );
  const ann61 = X.hx(
    C.sha256(C.concatBytes([C.hexToBytes(makerCoinId), msg])),
  ) as string;
  if (!makerHas(60, msgHex) || !makerHas(62, msgHex) ||
      !makerHas(61, ann61) || !makerHas(64, makerCoinId))
    throw new Error("Seller maker extraConditions missing in offer.");
  const settleCreate = sellerMakerConds.find(
    (c) => c.opcode === 51 && XC.condArgHex(c, 0) === X.SETTLEMENT_HASH,
  );
  if (!settleCreate) throw new Error("Seller maker creates no settlement coin.");
  const sellerOffered = XC.condArgInt(settleCreate, 1) as bigint;
  const sellerReserve = sellerMakerConds
    .filter((c) => c.opcode === 52)
    .reduce((s: bigint, c: Any) => s + (XC.condArgInt(c, 0) || 0n), 0n);
  const nonce = X.offerNonce(makerSpends.map((sp) => X.coinIdOf(sp.coin)));
  const offeredPayment = X.notarizedPayment(nonce, [
    { phBytes: ctx.delegateBytes, amount: 1n, memos: [ctx.delegateBytes] },
  ]);
  const offeredAnnId = X.announcementId(
    C.hexToBytes(listedPh), C.hexToBytes(offeredPayment.messageHash),
  ) as string;
  const listedInsc = inscriptionPuzzle(tickerId, lotAmt, deployId, X.SETTLEMENT_HASH);
  const listedSpend = {
    coin: listedCoin,
    puzzle_reveal: listedInsc.puzzleReveal,
    solution: X.hx(
      C.serialize(
        C.toSExp([
          0, C.parse(C.hexToBytes(`0x${X.SETTLEMENT_HEX}`)),
          C.toSExp([offeredPayment.sexp]),
        ]),
      ),
    ) as string,
  };
  const descendant = inscriptionPuzzle(
    tickerId, lotAmt, deployId, ctx.delegatePh as string,
  );
  const descendantCoin = {
    parent_coin_info: listedCoinId,
    puzzle_hash: descendant.puzzleHash,
    amount: 1,
  };
  return {
    offered: price,
    ctx,
    makerCoinId,
    extraConditions: [
      { opcode: 63, argHex: offeredAnnId },
      { opcode: 64, argHex: listedCoinId },
      { opcode: 64, argHex: makerCoinId },
    ],
    targetCoinId: X.coinIdOf(descendantCoin),
    expectedFee: FEE + sellerReserve,
    aggregateWith: decoded.aggregated_signature,
    preSpends: makerSpends.map((sp, i) => ({
      spend: sp,
      label: `seller maker #${i}`,
      allowSig: true,
      vaultPh: sellerPh,
    })),
    buildExtra: (makerCoinId2) => {
      const settlementCoin = {
        parent_coin_info: makerCoinId2,
        puzzle_hash: X.SETTLEMENT_HASH,
        amount: Number(price),
      };
      const returnCoin = {
        parent_coin_info: osMaker,
        puzzle_hash: X.SETTLEMENT_HASH,
        amount: Number(sellerOffered),
      };
      const returnPayment = X.notarizedPayment(
        C.treeHash(
          C.toSExp([C.utf8Bytes("XIA5SELLRETURN"), C.hexToBytes(makerCoinId)]),
        ),
        [{ phBytes: C.hexToBytes(sellerPh), amount: sellerOffered, memos: [C.hexToBytes(sellerPh)] }],
      );
      return [
        {
          spend: listedSpend,
          label: "listed inscription",
          expectCreates: [
            { ph: descendant.puzzleHash, amount: 1n, hint: ctx.delegatePh as string },
          ],
        },
        {
          spend: settlementSpend(settlementCoin, requested.payment),
          label: "settlement pay seller",
          expectCreates: [{ ph: sellerPh, amount: price, hint: sellerPh }],
        },
        {
          spend: settlementSpend(returnCoin, returnPayment),
          label: "settlement return seller offered",
          expectCreates: [
            { ph: sellerPh, amount: sellerOffered, hint: sellerPh },
          ],
        },
      ];
    },
  };
}

// ---------------- Cloud flow ----------------
function approveUrlFor(srId: string) {
  const canonical = srId.startsWith("SignatureRequest_")
    ? srId
    : srId.includes(":") || srId.includes("_")
      ? srId
      : `SignatureRequest_${srId}`;
  return `https://vault.chia.net/signature-requests/${encodeURIComponent(canonical)}`;
}
async function pollOffer(
  auth: CloudAuth,
  srId: string,
): Promise<{ offerText: string; cloudOfferId: string | null }> {
  const query =
    "query XIA($id: ID!) { signatureRequest(id: $id) { id status " +
    "transaction { id state offer { bech32 offerId } } } }";
  let delay = 3000;
  for (;;) {
    try {
      const res = await cloudGraphQL(auth, query, { id: srId });
      const sr = res.json?.data?.signatureRequest;
      const gqlErr = res.json?.errors?.[0]?.message as string | undefined;
      if (
        res.status === 401 || res.status === 403 ||
        (gqlErr && /unauthor|invalid.*(key|signature)/i.test(gqlErr))
      )
        throw new Error(`Chia Cloud Wallet not accepted HTTP ${res.status}${gqlErr ? `: ${gqlErr}` : ""}`);
      const offer = sr?.transaction?.offer;
      if (offer?.bech32)
        return {
          offerText: String(offer.bech32).replace(/\s+/g, ""),
          cloudOfferId: offer.offerId ? String(offer.offerId) : null,
        };
      if (["CANCELLED", "REJECTED", "FAILED"].includes(String(sr?.status).toUpperCase()))
        throw new Error(`Cloud signature request ${sr.status}.`);
    } catch (e) {
      if (/not accepted|signature request/i.test(errText(e))) throw e;
      // transient: keep polling while user approves in Vault
    }
    await sleep(delay);
    delay = Math.min(delay * 1.5, 15000);
  }
}

export type FlowResult = {
  height: number;
  txId: string | null;
  offer: string | null;
  targetCoinId: string | null;
  cloudOfferId?: string | null;
};

async function runPlan(
  auth: CloudAuth,
  plan: Plan,
  popup: Window | null,
): Promise<FlowResult> {
  const ctx = plan.ctx;
  if (ctx.addressIndex !== 0)
    throw new Error(
      "Selected vault address is not the default address — spending needs Cloud VAULT_MULTI_ADDRESS. Use a separate vault wallet (default address).",
    );
  if (!ctx.walletId) throw new Error("Vault wallet id missing — reconnect wallet.");
  // Snapshot the exact estimate being signed. The footer may load
  // a newer estimate while approval is open; compose must check
  // this plan against the fee in its signed offer, not that one.
  plan.fee = FEE;
  const input: Any = {
    walletId: ctx.walletId,
    offered: [{ amount: plan.offered.toString() }],
    requested: [],
    fee: plan.fee.toString(),
    autoSubmit: false,
    splitInputCoins: false,
  };
  if (plan.extraConditions.length)
    input.extraConditions = plan.extraConditions.map((ec) =>
      conditionHex(ec.opcode, ec.argHex),
    );
  const mutation =
    "mutation XIA($input: CreateOfferInput!) { createOffer(input: $input) { " +
    "signatureRequest { id status } offer { bech32 offerId } } }";
  const res = await cloudGraphQL(auth, mutation, { input });
  const data = res.json?.data?.createOffer;
  if (!data?.signatureRequest?.id) {
    if (popup && !popup.closed) popup.close();
    throw new Error(
      `createOffer rejected HTTP ${res.status}: ${JSON.stringify(res.json ?? res.text).slice(0, 400)}`,
    );
  }
  const approveUrl = approveUrlFor(data.signatureRequest.id);
  let opened = false;
  if (popup && !popup.closed) {
    try {
      popup.location.href = approveUrl;
      popup.focus();
      opened = true;
    } catch {
      /* fallback below */
    }
  }
  if (!opened) window.open(approveUrl, "_blank");
  const { offerText, cloudOfferId } = await pollOffer(
    auth,
    data.signatureRequest.id,
  );
  const signedCloudOfferId =
    cloudOfferId ?? (data.offer?.offerId ? String(data.offer.offerId) : null);
  const decoded = await decodeOffer(offerText);
  const result = compose(plan, decoded.coin_spends, decoded.aggregated_signature);
  if (!result.allOk) {
    const failed = result.checks.filter((c) => !c.ok)
      .map((c) => `${c.name} ${c.detail}`).join("; ");
    throw new Error(`Bundle checks failed, not pushed: ${failed}`);
  }
  if (plan.mode === "offer") {
    return {
      height: 0,
      txId: null,
      offer: encodeOffer(result.bundle),
      targetCoinId: plan.targetCoinId,
      cloudOfferId: signedCloudOfferId,
    };
  }
  try {
    await pushBundle(result.bundle);
  } catch (e) {
    if (!/mempool|already/i.test(errText(e))) {
      const done = await coinRecord(
        (plan.spentCoinId ?? plan.targetCoinId) as string,
      ).catch(() => null);
      if (!done || (plan.spentCoinId && !done.spent)) throw e;
    }
  }
  const rec = await pollConfirm(plan.targetCoinId, plan.spentCoinId ?? null);
  return {
    height: plan.spentCoinId ? rec.spent_block_index : rec.confirmed_block_index,
    txId: plan.spentCoinId ?? plan.targetCoinId,
    offer: null,
    targetCoinId: plan.targetCoinId,
    cloudOfferId: signedCloudOfferId,
  };
}

// ---------------- Public actions ----------------
export async function cloudDeploy(
  auth: CloudAuth, ctx: VaultCtx, reg: RegistryState,
  args: { ticker: string; lot: bigint; supply: bigint; price: bigint; max: bigint },
  popup: Window | null,
) {
  await refreshFeeEstimate();
  const plan = deployPlan(reg, ctx, args.ticker, args.lot, args.supply, args.price, args.max);
  const rec = await coinRecord(reg.coinId);
  if (!rec) throw new Error("Registry coin not found — refresh and retry.");
  if (rec.spent) throw new Error("Registry coin already spent — refresh and retry deploy.");
  return runPlan(auth, plan, popup);
}
export async function cloudMint(
  auth: CloudAuth, ctx: VaultCtx, reg: RegistryState,
  ticker: string, quantity: number, popup: Window | null,
) {
  await refreshFeeEstimate();
  const plan = mintPlan(reg, ctx, ticker, quantity);
  const rec = await coinRecord(reg.coinId);
  if (!rec?.spent && rec) return runPlan(auth, plan, popup);
  throw new Error("Registry coin already spent — refresh and retry mint.");
}
export async function cloudTransfer(
  auth: CloudAuth, ctx: VaultCtx, lot: Lot, recipientPh: string,
  popup: Window | null,
) {
  await refreshFeeEstimate();
  return runPlan(auth, delegatePlan(lot, ctx, 0, recipientPh, 0n), popup);
}
export async function cloudBurn(
  auth: CloudAuth, ctx: VaultCtx, lot: Lot, popup: Window | null,
) {
  await refreshFeeEstimate();
  return runPlan(auth, delegatePlan(lot, ctx, 1, ctx.ph, 0n), popup);
}
export async function cloudSell(
  auth: CloudAuth, ctx: VaultCtx, lot: Lot, price: bigint,
  popup: Window | null,
) {
  if (price <= 0n) throw new Error("Sell price must be above 0.");
  await refreshFeeEstimate();
  return runPlan(auth, delegatePlan(lot, ctx, 2, X.SETTLEMENT_HASH, price), popup);
}
export async function cloudBuy(
  auth: CloudAuth, ctx: VaultCtx, offerText: string, price: bigint,
  sellerPh: string, popup: Window | null,
) {
  await refreshFeeEstimate();
  const plan = await buyPlan(offerText, price, sellerPh, ctx);
  const rec = await coinRecord(plan.makerCoinId);
  if (!rec) throw new Error("Maker inscription coin not found.");
  if (rec.spent) throw new Error("Offer already taken or cancelled — refresh.");
  return runPlan(auth, plan, popup);
}
// Cancel = transfer the lot back to own delegate owner. The maker
// inscription coin is spent, so the signed sell offer can never
// settle. Real on-chain cancel, same as Chia offer cancel by
// spending the offered coin.
export async function cloudCancel(
  auth: CloudAuth, ctx: VaultCtx, lot: Lot, popup: Window | null,
) {
  requireSingleton(ctx);
  await refreshFeeEstimate();
  return runPlan(
    auth, delegatePlan(lot, ctx, 0, ctx.delegatePh as string, 0n), popup,
  );
}
// ---------------- Bids: reverse offer ----------------
// Place Bid is the buyer mirror of Sell: Cloud signs an offer
// whose maker coin creates a settlement coin for the bid price
// and whose extraConditions bind the exact purchase (ticker,
// deploy, lot, price, buyer vault, singleton and delegate owner)
// plus the offered announcement a listed inscription coin must
// emit to pay one lot to the buyer delegate. Nothing is pushed;
// the signed bid waits in the order book. Accept Bid composes
// seller sell spends + buyer bid spends + listed inscription +
// settlements into one bundle, exactly like Instant Buy.
export type BidToken = { tickerId: string; deployId: string; lot: string };

function bidTerms(
  buyerPh: string,
  buyerSingletonPh: string,
  token: BidToken,
  price: bigint,
) {
  const delegate = delegatePuzzleFor(
    C.hexToBytes(buyerPh),
    C.hexToBytes(buyerSingletonPh),
  );
  const listedPh = inscriptionPuzzle(
    token.tickerId, BigInt(token.lot), token.deployId, X.SETTLEMENT_HASH,
  ).puzzleHash;
  const msg = C.treeHash(
    C.toSExp([
      C.utf8Bytes("XIA5BID"), C.hexToBytes(buyerPh),
      C.hexToBytes(buyerSingletonPh), C.hexToBytes(token.tickerId),
      C.hexToBytes(token.deployId), BigInt(token.lot), price,
      C.hexToBytes(delegate.puzzleHash),
    ]),
  ) as Uint8Array;
  const offeredPayment = X.notarizedPayment(
    C.treeHash(C.toSExp([C.utf8Bytes("XIA5BIDNONCE"), msg])),
    [{
      phBytes: C.hexToBytes(delegate.puzzleHash),
      amount: 1n,
      memos: [C.hexToBytes(delegate.puzzleHash)],
    }],
  );
  const offeredAnnId = X.announcementId(
    C.hexToBytes(listedPh), C.hexToBytes(offeredPayment.messageHash),
  ) as string;
  return {
    delegatePh: delegate.puzzleHash as string,
    listedPh,
    msgHex: X.hx(msg) as string,
    offeredPayment,
    offeredAnnId,
  };
}

function bidPlan(ctx: VaultCtx, token: BidToken, price: bigint): Plan {
  requireSingleton(ctx);
  if (price <= 0n) throw new Error("Bid price must be above 0.");
  const terms = bidTerms(ctx.ph, ctx.singletonPh as string, token, price);
  if (terms.delegatePh !== ctx.delegatePh)
    throw new Error("Delegate owner mismatch for selected vault.");
  return {
    offered: price,
    ctx,
    mode: "offer",
    extraConditions: [
      { opcode: 60, argHex: terms.msgHex },
      { opcode: 62, argHex: terms.msgHex },
      { opcode: 63, argHex: terms.offeredAnnId },
      { opcode: 65, argHex: terms.listedPh },
    ],
    targetCoinId: null,
    // The listed coin does not exist until a seller accepts, so
    // its announcement / concurrent-puzzle assertions are the
    // one part allowed unsatisfied in the waiting bid offer.
    allowUnsatisfied: [terms.offeredAnnId, terms.listedPh],
    buildExtra: () => [],
  };
}

async function validateBidOffer(
  offerText: string,
  buyerPh: string,
  token: BidToken,
  price: bigint,
) {
  const decoded = await decodeOffer(offerText);
  const spends: Any[] = decoded.coin_spends;
  const buyer = buyerPh.toLowerCase();
  const singletonSpends = spends.filter(
    (sp) => sp.coin.puzzle_hash.toLowerCase() !== buyer,
  );
  if (singletonSpends.length !== 1)
    throw new Error("Bid offer must carry exactly one singleton spend.");
  const buyerSingletonPh =
    singletonSpends[0].coin.puzzle_hash.toLowerCase() as string;
  const terms = bidTerms(buyer, buyerSingletonPh, token, price);
  let maker: Any = null;
  let makerConds: Any[] = [];
  let reserve = 0n;
  for (const sp of spends) {
    if (sp.coin.puzzle_hash.toLowerCase() !== buyer) continue;
    const conds = XC.makerSpendConditions(sp, 0, buyer).conds as Any[];
    reserve += conds
      .filter((c) => c.opcode === 52)
      .reduce((sum: bigint, c: Any) => sum + (XC.condArgInt(c, 0) || 0n), 0n);
    const has = (opcode: number, argHex: string) =>
      conds.some(
        (c) => c.opcode === opcode && XC.condArgHex(c, 0) === argHex,
      );
    const settle = conds.find(
      (c) =>
        c.opcode === 51 &&
        XC.condArgHex(c, 0) === X.SETTLEMENT_HASH &&
        XC.condArgInt(c, 1) === price,
    );
    if (
      settle &&
      has(60, terms.msgHex) && has(62, terms.msgHex) &&
      has(63, terms.offeredAnnId) && has(65, terms.listedPh)
    ) {
      maker = sp;
      makerConds = conds;
    }
  }
  if (!maker)
    throw new Error(
      "Bid offer does not match this ticker, lot, price and buyer vault.",
    );
  if (reserve < 0n) throw new Error("Bid offer carries an invalid fee reserve.");
  if (!/^0x[0-9a-f]{192}$/i.test(decoded.aggregated_signature))
    throw new Error("Bid offer signature missing.");
  return {
    spends,
    signature: decoded.aggregated_signature as string,
    makerCoinId: X.coinIdOf(maker.coin) as string,
    buyerSingletonPh,
    reserve,
    ...terms,
  };
}

export async function cloudPlaceBid(
  auth: CloudAuth, ctx: VaultCtx, token: BidToken, price: bigint,
  popup: Window | null,
) {
  await refreshFeeEstimate();
  return runPlan(auth, bidPlan(ctx, token, price), popup);
}

// Cancel Bid is Cloud cancelOffer on chain: the offered maker
// coin is spent back to the vault, so the signed bid can never
// settle. Off-chain-only cancel is never used here.
export async function cloudCancelBid(
  auth: CloudAuth, ctx: VaultCtx, cloudOfferId: string,
  popup: Window | null,
): Promise<FlowResult> {
  await refreshFeeEstimate();
  if (!ctx.walletId) throw new Error("Vault wallet id missing — reconnect wallet.");
  if (!cloudOfferId)
    throw new Error(
      "This bid has no Cloud offer id stored, so it cannot be cancelled on chain from here.",
    );
  const offerId = cloudOfferId.startsWith("Offer_")
    ? cloudOfferId
    : `Offer_${cloudOfferId.replace(/^Offer[:_]/, "")}`;
  const mutation =
    "mutation XIA($input: CancelOfferInput!) { cancelOffer(input: $input) { " +
    "signatureRequest { id status } } }";
  const res = await cloudGraphQL(auth, mutation, {
    input: {
      walletId: ctx.walletId,
      offerId,
      fee: FEE.toString(),
      autoSubmit: true,
    },
  });
  const sr = res.json?.data?.cancelOffer?.signatureRequest;
  if (!sr?.id) {
    if (popup && !popup.closed) popup.close();
    throw new Error(
      `cancelOffer rejected HTTP ${res.status}: ${JSON.stringify(res.json ?? res.text).slice(0, 400)}`,
    );
  }
  const approveUrl = approveUrlFor(sr.id);
  let opened = false;
  if (popup && !popup.closed) {
    try {
      popup.location.href = approveUrl;
      popup.focus();
      opened = true;
    } catch {
      /* fallback */
    }
  }
  if (!opened) window.open(approveUrl, "_blank");
  const query =
    "query XIA($id: ID!) { signatureRequest(id: $id) { id status " +
    "transaction { id state } } }";
  let delay = 3000;
  for (let i = 0; i < 160; i++) {
    const poll = await cloudGraphQL(auth, query, { id: sr.id }).catch(() => null);
    const req = poll?.json?.data?.signatureRequest;
    const state = String(req?.transaction?.state ?? "").toUpperCase();
    const status = String(req?.status ?? "").toUpperCase();
    if (state === "SETTLED")
      return { height: 0, txId: req?.transaction?.id ?? null, offer: null, targetCoinId: null };
    if (["INVALID", "CANCELLED", "REJECTED", "FAILED"].includes(state) ||
        ["CANCELLED", "REJECTED", "FAILED"].includes(status))
      throw new Error(`Cancel bid ${state || status}.`);
    await sleep(delay);
    delay = Math.min(delay * 1.5, 15000);
  }
  throw new Error("Cancel bid still not settled — check Vault, then refresh.");
}

// Accept Bid: validate the waiting bid, sign the seller sell
// action for the chosen lot (one Vault approval), then compose
// and push the full settlement bundle locally.
export async function cloudAcceptBid(
  auth: CloudAuth, ctx: VaultCtx, lot: Lot, token: BidToken,
  bidOfferText: string, price: bigint, buyerPh: string,
  popup: Window | null,
): Promise<FlowResult> {
  requireSingleton(ctx);
  if (buyerPh.toLowerCase() === ctx.ph)
    throw new Error("You cannot accept your own bid.");
  if (
    lot.tickerId !== token.tickerId || lot.deployId !== token.deployId ||
    lot.lot !== token.lot
  )
    throw new Error("That lot does not match this bid.");
  await refreshFeeEstimate();
  const bid = await validateBidOffer(bidOfferText, buyerPh, token, price);
  for (const sp of bid.spends) {
    const rec = await coinRecord(X.coinIdOf(sp.coin));
    if (!rec) throw new Error("Bid maker coin not found — bid may be stale.");
    if (rec.spent)
      throw new Error("Bid already taken or cancelled — refresh.");
  }
  const lotRec = await coinRecord(lot.coinId);
  if (!lotRec) throw new Error("Lot coin not found — refresh.");
  if (lotRec.spent) throw new Error("Lot coin already spent — refresh.");
  const sellPlan = delegatePlan(lot, ctx, 2, X.SETTLEMENT_HASH, price);
  const sell = await runPlan(auth, sellPlan, popup);
  if (!sell.offer) throw new Error("Sell signature missing for accept bid.");
  const sellDecoded = await decodeOffer(sell.offer);
  const sellSpends: Any[] = sellDecoded.coin_spends;
  let sellMakerCoinId = "";
  let sellOffered = 0n;
  for (const sp of sellSpends) {
    if (sp.coin.puzzle_hash.toLowerCase() !== ctx.ph) continue;
    const conds = XC.makerSpendConditions(sp, 0, ctx.ph).conds as Any[];
    const settle = conds.find(
      (c) => c.opcode === 51 && XC.condArgHex(c, 0) === X.SETTLEMENT_HASH,
    );
    if (settle) {
      sellMakerCoinId = X.coinIdOf(sp.coin);
      sellOffered = XC.condArgInt(settle, 1) as bigint;
    }
  }
  if (!sellMakerCoinId) throw new Error("Seller maker coin not in sell offer.");
  const listedInsc = inscriptionPuzzle(
    token.tickerId, BigInt(token.lot), token.deployId, X.SETTLEMENT_HASH,
  );
  const listedCoin = {
    parent_coin_info: lot.coinId,
    puzzle_hash: listedInsc.puzzleHash,
    amount: 1,
  };
  const listedCoinId = X.coinIdOf(listedCoin) as string;
  const descendant = inscriptionPuzzle(
    token.tickerId, BigInt(token.lot), token.deployId, bid.delegatePh,
  );
  const descendantCoin = {
    parent_coin_info: listedCoinId,
    puzzle_hash: descendant.puzzleHash,
    amount: 1,
  };
  const descendantCoinId = X.coinIdOf(descendantCoin) as string;
  const requested = requestedAnnFor(lot.coinId, price, ctx.ph);
  const plan: Plan = {
    offered: sellOffered,
    ctx,
    extraConditions: sellPlan.extraConditions,
    targetCoinId: descendantCoinId,
    expectedFee: FEE + bid.reserve,
    aggregateWith: bid.signature,
    preSpends: bid.spends.map((sp, i) => ({
      spend: sp,
      label: `bid maker #${i}`,
      allowSig: true,
      vaultPh: buyerPh.toLowerCase(),
    })),
    buildExtra: () => {
      const payCoin = {
        parent_coin_info: bid.makerCoinId,
        puzzle_hash: X.SETTLEMENT_HASH,
        amount: Number(price),
      };
      const returnCoin = {
        parent_coin_info: sellMakerCoinId,
        puzzle_hash: X.SETTLEMENT_HASH,
        amount: Number(sellOffered),
      };
      const returnPayment = X.notarizedPayment(
        C.treeHash(
          C.toSExp([C.utf8Bytes("XIA5SELLRETURN"), C.hexToBytes(lot.coinId)]),
        ),
        [{
          phBytes: ctx.phBytes,
          amount: sellOffered,
          memos: [ctx.phBytes],
        }],
      );
      return [
        {
          spend: {
            coin: listedCoin,
            puzzle_reveal: listedInsc.puzzleReveal,
            solution: X.hx(
              C.serialize(
                C.toSExp([
                  0, C.parse(C.hexToBytes(`0x${X.SETTLEMENT_HEX}`)),
                  C.toSExp([bid.offeredPayment.sexp]),
                ]),
              ),
            ) as string,
          },
          label: "listed inscription",
          expectCreates: [
            { ph: descendant.puzzleHash, amount: 1n, hint: bid.delegatePh },
          ],
        },
        {
          spend: settlementSpend(payCoin, requested.payment),
          label: "settlement pay seller",
          expectCreates: [{ ph: ctx.ph, amount: price, hint: ctx.ph }],
        },
        {
          spend: settlementSpend(returnCoin, returnPayment),
          label: "settlement return seller offered",
          expectCreates: [
            { ph: ctx.ph, amount: sellOffered, hint: ctx.ph },
          ],
        },
      ];
    },
  };
  const result = compose(plan, sellSpends, sellDecoded.aggregated_signature);
  if (!result.allOk) {
    const failed = result.checks.filter((c) => !c.ok)
      .map((c) => `${c.name} ${c.detail}`).join("; ");
    throw new Error(`Accept bid bundle checks failed, not pushed: ${failed}`);
  }
  try {
    await pushBundle(result.bundle);
  } catch (e) {
    if (!/mempool|already/i.test(errText(e))) {
      const done = await coinRecord(descendantCoinId).catch(() => null);
      if (!done) throw e;
    }
  }
  const rec = await pollConfirm(descendantCoinId, null);
  return {
    height: rec.confirmed_block_index,
    txId: descendantCoinId,
    offer: null,
    targetCoinId: descendantCoinId,
  };
}
export async function cloudSendXch(
  auth: CloudAuth, ctx: VaultCtx, toAddress: string, amountMojos: bigint,
  popup: Window | null,
): Promise<FlowResult> {
  await refreshFeeEstimate();
  if (!ctx.walletId) throw new Error("Vault wallet id missing — reconnect wallet.");
  const mutation =
    "mutation XIA($input: CreateTransactionInput!) { createTransaction(input: $input) { " +
    "signatureRequest { id status transaction { id state } } } }";
  const res = await cloudGraphQL(auth, mutation, {
    input: {
      walletId: ctx.walletId,
      address: toAddress,
      amount: amountMojos.toString(),
      fee: FEE.toString(),
      autoSubmit: true,
    },
  });
  const sr = res.json?.data?.createTransaction?.signatureRequest;
  if (!sr?.id) {
    if (popup && !popup.closed) popup.close();
    throw new Error(
      `createTransaction rejected HTTP ${res.status}: ${JSON.stringify(res.json ?? res.text).slice(0, 400)}`,
    );
  }
  const approveUrl = approveUrlFor(sr.id);
  let opened = false;
  if (popup && !popup.closed) {
    try {
      popup.location.href = approveUrl;
      popup.focus();
      opened = true;
    } catch {
      /* fallback */
    }
  }
  if (!opened) window.open(approveUrl, "_blank");
  const query =
    "query XIA($id: ID!) { signatureRequest(id: $id) { id status " +
    "transaction { id state } } }";
  let delay = 3000;
  for (;;) {
    const poll = await cloudGraphQL(auth, query, { id: sr.id }).catch(() => null);
    const req = poll?.json?.data?.signatureRequest;
    const state = String(req?.transaction?.state ?? "").toUpperCase();
    if (state === "SETTLED" || state === "MEMPOOL" || state === "PENDING") {
      // Height from Coinset peak is filled by caller refresh; use 0
      // here and let the pending row resolve with current height.
      return { height: 0, txId: req?.transaction?.id ?? null, offer: null, targetCoinId: null };
    }
    if (["INVALID", "CANCELLED", "REJECTED", "FAILED"].includes(state) ||
        ["CANCELLED", "REJECTED", "FAILED"].includes(String(req?.status).toUpperCase()))
      throw new Error(`Send ${state || req?.status}.`);
    await sleep(delay);
    delay = Math.min(delay * 1.5, 15000);
  }
}

// Simulation helpers (used by local verification, no network):
// compose a plan against synthetic maker spends whose puzzle is a
// quoted condition list, proving CLVM/balance/announcement checks.
export const __sim = {
  deployPlan, mintPlan, delegatePlan, buyPlan, bidPlan, validateBidOffer, compose, encodeOffer,
  decodeOffer, inscriptionPuzzle, registryPuzzle, requestedAnnFor,
  C, X, XC,
};
