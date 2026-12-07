// Trading costs for NSE equity, used to show profit AFTER costs.
// Rates as of Dec 2026 for a typical discount broker; verify against your broker's charges page, they change.
//  Intraday (MIS): brokerage 0.03% or ₹20 per order (lower), STT 0.025% on the sell side, NSE transaction 0.00297% per side,
//  SEBI ₹10 per crore per side, stamp duty 0.003% on the buy side, GST 18% on brokerage + transaction + SEBI.
//  Delivery (swing): brokerage ₹20 per order (assumed; many brokers charge 0), STT 0.1% on each side, stamp 0.015% on buy,
//  DP charge about ₹15.34 + GST per sell.
//  Slippage: 0.02% per side assumed for liquid stocks (₹10 crore+ a day).
export const COSTS_AS_OF = 'Dec 2026';
export const SLIPPAGE = 0.0002;

/** Rupee costs of one round trip (buy + sell) of `qty` shares at `price`. kind: 'intraday' | 'swing' */
export function roundTripCost(price, qty, kind = 'intraday') {
  const v = price * qty;
  if (!(v > 0)) return 0;
  const intra = kind === 'intraday';
  const brokerage = intra ? 2 * Math.min(20, 0.0003 * v) : 2 * 20;
  const txn = 2 * 0.0000297 * v, sebi = 2 * 0.000001 * v;
  const stt = intra ? 0.00025 * v : 0.002 * v;
  const stamp = intra ? 0.00003 * v : 0.00015 * v;
  const gst = 0.18 * (brokerage + txn + sebi);
  const dp = intra ? 0 : 15.34 * 1.18;
  const slip = 2 * SLIPPAGE * v;
  return brokerage + txn + sebi + stt + stamp + gst + dp + slip;
}

/** Cost as a share of the trade value when the size is unknown (worst-case % brokerage). Used for track-record net R. */
export function costPct(kind = 'intraday') {
  return kind === 'intraday' ? 0.0006 + 0.0000594 + 0.000002 + 0.00025 + 0.00003 + 0.18 * 0.0006614 + 2 * SLIPPAGE : 0.0006 + 0.0000594 + 0.000002 + 0.002 + 0.00015 + 0.18 * 0.0006614 + 2 * SLIPPAGE;
}

/** Cost of one trade in R (units of risk) */
export const costR = (entry, stop, kind = 'intraday') => (entry > 0 && Math.abs(entry - stop) > 0 ? (costPct(kind) * entry) / Math.abs(entry - stop) : 0);

/** Shares for a given rupee risk, and what Target 1 nets after costs */
export function sizePlan(plan, riskRs, kind = 'intraday') {
  if (!plan || plan.entry == null || plan.stop == null || !(riskRs > 0)) return null;
  const perShare = Math.abs(plan.entry - plan.stop);
  if (!(perShare > 0)) return null;
  const qty = Math.floor(riskRs / perShare);
  if (qty < 1) return { qty: 0, perShare };
  const cost = roundTripCost(plan.entry, qty, kind);
  const t1 = plan.targets?.[0];
  const gross = t1 != null ? Math.abs(t1 - plan.entry) * qty : null;
  return { qty, perShare, capital: plan.entry * qty, cost, costR: cost / (perShare * qty), grossT1: gross, netT1: gross != null ? gross - cost : null, netLoss: perShare * qty + cost };
}
