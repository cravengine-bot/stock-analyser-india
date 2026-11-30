// v4 analysis: new indicators + grouped scoring (no double-counting).
//  · Volume profile (point of control / value area)   · RSI & MACD divergence
//  · Market structure (HH/HL vs LH/LL, break of structure) · Anchored VWAP
//  · Squeeze momentum (Bollinger inside Keltner, and the direction it fires)
//  · Delivery %, relative strength vs Nifty, India VIX filter
// Every function looks only at data up to index i (no look-ahead), so it is safe inside backtests.
import { cpr } from './strategy';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** Swing pivots, each confirmed only `w` bars later. */
export function pivots(bars, w = 3) {
  const n = bars.length, hi = new Array(n).fill(false), lo = new Array(n).fill(false);
  for (let k = w; k < n - w; k++) {
    let isH = true, isL = true;
    for (let j = k - w; j <= k + w; j++) {
      if (j === k) continue;
      if (bars[j].h >= bars[k].h) isH = false;
      if (bars[j].l <= bars[k].l) isL = false;
    }
    hi[k] = isH; lo[k] = isL;
  }
  return { hi, lo, w };
}

function lastPivots(P, i, kind, count, lookback = 120) {
  const out = [];
  for (let k = i - P.w; k >= Math.max(0, i - lookback) && out.length < count; k--) if (P[kind][k]) out.push(k);
  return out; // newest first
}

/** Market structure: +1 higher highs & higher lows, −1 lower highs & lower lows, 0 mixed; plus break of structure */
export function marketStructure(bars, P, i) {
  const H = lastPivots(P, i, 'hi', 2), L = lastPivots(P, i, 'lo', 2);
  if (H.length < 2 || L.length < 2) return { trend: 0, bos: 0, label: 'Not enough swings' };
  const hh = bars[H[0]].h > bars[H[1]].h, hl = bars[L[0]].l > bars[L[1]].l;
  const lh = bars[H[0]].h < bars[H[1]].h, ll = bars[L[0]].l < bars[L[1]].l;
  const trend = hh && hl ? 1 : lh && ll ? -1 : 0;
  const c = bars[i].c;
  const bos = c > bars[H[0]].h ? 1 : c < bars[L[0]].l ? -1 : 0; // close beyond the last swing point
  const label = trend > 0 ? 'Higher highs & higher lows' : trend < 0 ? 'Lower highs & lower lows' : 'Mixed swings';
  return { trend, bos, label: label + (bos > 0 ? ' · broke above last swing high' : bos < 0 ? ' · broke below last swing low' : ''), lastHigh: bars[H[0]].h, lastLow: bars[L[0]].l };
}

/** Regular divergence between price and RSI/MACD at the two most recent swing points */
export function divergence(bars, I, P, i) {
  const H = lastPivots(P, i, 'hi', 2, 60), L = lastPivots(P, i, 'lo', 2, 60);
  let bear = 0, bull = 0;
  if (H.length === 2) {
    const [a, b] = H; // a newest
    if (bars[a].h > bars[b].h && (I.rsi[a] < I.rsi[b] - 2 || I.macdHist[a] < I.macdHist[b])) bear = 1;
  }
  if (L.length === 2) {
    const [a, b] = L;
    if (bars[a].l < bars[b].l && (I.rsi[a] > I.rsi[b] + 2 || I.macdHist[a] > I.macdHist[b])) bull = 1;
  }
  // only fresh divergences (newest pivot within the last 10 bars) matter
  const freshH = H.length && i - H[0] <= 10, freshL = L.length && i - L[0] <= 10;
  const s = (bull && freshL ? 1 : 0) - (bear && freshH ? 1 : 0);
  return { s, label: s > 0 ? 'Bullish divergence (price lower low, momentum higher low)' : s < 0 ? 'Bearish divergence (price higher high, momentum lower high)' : 'No fresh divergence' };
}

/** Volume profile over the last `lookback` bars: point of control and 70% value area */
export function volumeProfile(bars, i, lookback = 60, bins = 30) {
  const d = bars.slice(Math.max(0, i - lookback + 1), i + 1);
  let lo = Infinity, hi = -Infinity;
  for (const b of d) { lo = Math.min(lo, b.l); hi = Math.max(hi, b.h); }
  if (!(hi > lo)) return null;
  const step = (hi - lo) / bins, vol = new Array(bins).fill(0);
  for (const b of d) {
    const a = Math.floor((b.l - lo) / step), z = Math.min(bins - 1, Math.floor((b.h - lo) / step));
    const per = (b.v || 0) / (z - a + 1);
    for (let k = a; k <= z; k++) vol[k] += per;
  }
  let poc = 0;
  for (let k = 1; k < bins; k++) if (vol[k] > vol[poc]) poc = k;
  const total = vol.reduce((s, x) => s + x, 0);
  let inVa = vol[poc], up = poc, dn = poc;
  while (inVa < 0.7 * total && (up < bins - 1 || dn > 0)) {
    const nu = up < bins - 1 ? vol[up + 1] : -1, nd = dn > 0 ? vol[dn - 1] : -1;
    if (nu >= nd) { up++; inVa += nu; } else { dn--; inVa += nd; }
  }
  return { poc: lo + (poc + 0.5) * step, vah: lo + (up + 1) * step, val: lo + dn * step };
}

/** VWAP anchored at a past bar (e.g. the last swing low) */
export function anchoredVWAP(bars, from, i) {
  let pv = 0, vv = 0;
  for (let k = Math.max(0, from); k <= i; k++) { const b = bars[k]; pv += ((b.h + b.l + b.c) / 3) * (b.v || 0); vv += b.v || 0; }
  return vv ? pv / vv : NaN;
}

/** Squeeze: Bollinger bands inside Keltner channels; "fires" when they expand again */
export function squeeze(I, i) {
  const inSq = (k) => I.bbUp[k] < I.kcUp[k] && I.bbLow[k] > I.kcLow[k];
  const was = inSq(i - 1) || inSq(i - 2), now = inSq(i);
  const mom = I.close[i] - (I.dcUp[i] + I.dcLow[i]) / 2 - (I.sma20[i] - I.close[i]) * 0; // price vs Donchian mid
  const dir = Math.sign(I.close[i] - (I.dcUp[i] + I.dcLow[i]) / 2 + (I.close[i] - I.sma20[i]));
  return { on: now, fired: was && !now ? dir : 0, label: now ? 'Squeeze on — volatility compressed, big move building' : was ? `Squeeze fired ${dir > 0 ? 'upward' : 'downward'}` : 'No squeeze', mom };
}

// ---------------------------------------------------------------- grouped scoring
// Each group's checks are averaged first, then groups are combined with fixed weights,
// so ten similar trend indicators can't outvote everything else.
function grouped(checks, groupWeights) {
  const groups = {};
  for (const c of checks) (groups[c.group] ||= []).push(c);
  let num = 0, den = 0;
  const groupScores = {};
  for (const [g, list] of Object.entries(groups)) {
    const w = list.reduce((s, x) => s + x.w, 0);
    const gs = w ? list.reduce((s, x) => s + x.s * x.w, 0) / w : 0;
    groupScores[g] = gs;
    num += gs * (groupWeights[g] ?? 1); den += groupWeights[g] ?? 1;
  }
  return { score: den ? num / den : 0, groupScores };
}

/**
 * Intraday v4 score for the NEXT session from data up to day i.
 * ctx: { P (pivots), tf15, live, niftyByDate, deliveryPct, deliveryAvg, vix }
 */
export function intradayScoreV4(bars, I, i, ctx = {}) {
  const b = bars[i], c = b.c, C = cpr(b.h, b.l, b.c);
  const P = ctx.P || pivots(bars);
  const checks = [];
  const add = (group, name, s, w, why) => checks.push({ group, name, s, w, why });
  // Trend
  const e21 = I.ema21[i], e50 = I.ema50[i];
  add('Trend', 'Daily trend (EMA 21/50)', c > e21 && e21 > e50 ? 1 : c < e21 && e21 < e50 ? -1 : 0, 1.5, c > e21 && e21 > e50 ? 'Price above rising short-term averages' : c < e21 && e21 < e50 ? 'Price below falling short-term averages' : 'Averages mixed');
  add('Trend', 'Supertrend', I.stDir[i], 1.2, I.stDir[i] > 0 ? 'Supertrend green' : 'Supertrend red');
  const ms = marketStructure(bars, P, i);
  add('Trend', 'Market structure', ms.trend + 0.5 * ms.bos, 1.2, ms.label);
  const adxOk = I.adx[i] > 20;
  add('Trend', 'ADX direction', adxOk ? (I.pdi[i] > I.mdi[i] ? 1 : -1) : 0, 0.8, adxOk ? `Trend strength ${I.adx[i].toFixed(0)}, ${I.pdi[i] > I.mdi[i] ? 'buyers' : 'sellers'} in control` : 'No clear trend (ADX < 20)');
  // Momentum
  const mh = I.macdHist[i], mhp = I.macdHist[i - 1];
  add('Momentum', 'MACD momentum', mh > 0 && mh > mhp ? 1 : mh < 0 && mh < mhp ? -1 : 0, 1, mh > 0 ? (mh > mhp ? 'Positive and rising' : 'Positive but fading') : mh < mhp ? 'Negative and falling' : 'Negative but improving');
  const r = I.rsi[i];
  add('Momentum', 'RSI (14)', r >= 55 && r <= 72 ? 1 : r >= 28 && r <= 45 ? -1 : r > 78 ? -0.5 : r < 22 ? 0.5 : 0, 1, `RSI ${r.toFixed(0)}`);
  const dv = divergence(bars, I, P, i);
  add('Momentum', 'Divergence', dv.s, 1.2, dv.label);
  const sq = squeeze(I, i);
  if (sq.fired) add('Momentum', 'Squeeze momentum', sq.fired, 1, sq.label);
  if (ctx.niftyByDate) {
    const d0 = bars[i - 20]?.date, n0 = ctx.niftyByDate[d0], n1 = ctx.niftyByDate[b.date];
    if (n0 && n1) { const rs = (c / bars[i - 20].c) / (n1 / n0) - 1; add('Momentum', 'Relative strength vs Nifty (1M)', rs > 0.02 ? 1 : rs < -0.02 ? -1 : 0, 1, `${rs >= 0 ? 'Ahead of' : 'Behind'} Nifty by ${(Math.abs(rs) * 100).toFixed(1)}% over a month`); }
  }
  // Levels (where price sits)
  add('Levels', 'Close vs CPR', c > C.TC ? 1 : c < C.BC ? -1 : 0, 1, c > C.TC ? 'Closed above the central pivot range' : c < C.BC ? 'Closed below the central pivot range' : 'Closed inside CPR');
  const clv = (c - b.l) / (b.h - b.l || 1);
  add('Levels', 'Closing strength', clv > 0.7 ? 1 : clv < 0.3 ? -1 : 0, 1, `Closed in the ${clv > 0.7 ? 'top' : clv < 0.3 ? 'bottom' : 'middle'} of the day's range`);
  add('Levels', '20-day VWAP', isFinite(I.vwap20[i]) ? (c > I.vwap20[i] ? 1 : -1) : 0, 0.8, c > I.vwap20[i] ? 'Above volume-weighted average' : 'Below volume-weighted average');
  const vp = volumeProfile(bars, i);
  if (vp) add('Levels', 'Volume profile', c > vp.vah ? 1 : c < vp.val ? -1 : c > vp.poc ? 0.5 : -0.5, 1, c > vp.vah ? 'Above the 60-day value area (acceptance higher)' : c < vp.val ? 'Below the 60-day value area' : `Inside value area, ${c > vp.poc ? 'above' : 'below'} the point of control ₹${vp.poc.toFixed(1)}`);
  const swingLow = lastPivots(P, i, 'lo', 1)[0];
  if (swingLow != null) { const av = anchoredVWAP(bars, swingLow, i); add('Levels', 'Anchored VWAP (from last swing low)', c > av ? 1 : -1, 0.8, `${c > av ? 'Above' : 'Below'} VWAP anchored at the last swing low (₹${av.toFixed(1)})`); }
  // Volume / participation
  const vr = b.v / (I.volSma20[i] || 1), dayDir = c > bars[i - 1].c ? 1 : -1;
  add('Volume', 'Volume confirmation', vr > 1.3 ? dayDir : 0, 1, `${vr.toFixed(1)}× average volume${vr > 1.3 ? ` on an ${dayDir > 0 ? 'up' : 'down'} day` : ''}`);
  if (isFinite(ctx.deliveryPct)) {
    const hi = ctx.deliveryPct > Math.max(45, (ctx.deliveryAvg || 40) * 1.15);
    add('Volume', 'Delivery %', hi ? dayDir : ctx.deliveryPct < 25 ? -0.3 * dayDir : 0, 1, `${ctx.deliveryPct.toFixed(0)}% delivered${ctx.deliveryAvg ? ` (avg ${ctx.deliveryAvg.toFixed(0)}%)` : ''}${hi ? ' — genuine buying/selling' : ctx.deliveryPct < 25 ? ' — mostly intraday churn' : ''}`);
  }
  // Intraday chart / live
  if (ctx.tf15) {
    const t = ctx.tf15, s = t.close > t.ema20 && t.close > t.vwap ? 1 : t.close < t.ema20 && t.close < t.vwap ? -1 : 0;
    add('Intraday', '15-min chart (last session)', s, 1.2, s > 0 ? 'Above 15-min EMA20 and VWAP' : s < 0 ? 'Below 15-min EMA20 and VWAP' : 'Mixed on 15-min');
  }
  if (ctx.live && isFinite(ctx.live.open)) {
    const g = ctx.live.open > C.TC ? 1 : ctx.live.open < C.BC ? -1 : 0;
    add('Intraday', 'Open vs CPR (today)', g, 1.3, g > 0 ? 'Opened above CPR' : g < 0 ? 'Opened below CPR' : 'Opened inside CPR');
    if (isFinite(ctx.live.orbHigh)) { const o = ctx.live.price > ctx.live.orbHigh ? 1 : ctx.live.price < ctx.live.orbLow ? -1 : 0; add('Intraday', '15-min opening range', o, 1.3, o > 0 ? 'Broke above opening range' : o < 0 ? 'Broke below opening range' : 'Inside opening range'); }
  }
  const { score, groupScores } = grouped(checks, { Trend: 1.3, Momentum: 1.1, Levels: 1.0, Volume: 0.7, Intraday: 1.2 });
  const dir = Math.sign(score);
  const voted = checks.filter((x) => x.s !== 0);
  const agree = voted.length ? voted.filter((x) => Math.sign(x.s) === dir).length / voted.length : 0;
  const groupsAgree = Object.values(groupScores).filter((g) => Math.sign(g) === dir && Math.abs(g) > 0.15).length;
  const narrow = C.widthPct < 0.25;
  let quality = 100 * (0.5 * Math.abs(score) + 0.3 * agree + 0.2 * (groupsAgree / Math.max(1, Object.keys(groupScores).length)));
  if (narrow) quality += 4;
  if (sq.on) quality += 3;
  if (I.atr[i] / c < 0.006) quality -= 10;
  // India VIX filter: demand cleaner setups on high-fear days
  const vixPenalty = ctx.vix > 22 ? 10 : ctx.vix > 18 ? 4 : 0;
  quality = clamp(quality - vixPenalty, 0, 100);
  const trade = Math.abs(score) >= 0.22 && quality >= 55;
  return { score: score * 100, quality, agree, dir: trade ? dir : 0, checks, groupScores, cpr: C, narrowCpr: narrow, structure: ms, divergence: dv, volumeProfile: vp, squeeze: sq, vixPenalty, version: 4 };
}

/** Swing v4: v3 checks + structure, divergence, volume profile, delivery trend; grouped */
export function swingScoreV4(bars, I, i, ctx = {}, base) {
  // base = v3 swingScore result (re-used for its checks and sentiment)
  const P = ctx.P || pivots(bars);
  const checks = base.checks.filter((x) => x.group !== 'Sentiment').map((x) => ({ ...x, group: /trend|Ichimoku|ADX|52-week/i.test(x.name) ? 'Trend' : /strength/i.test(x.name) ? 'Strength' : /volume|Accumulation/i.test(x.name) ? 'Volume' : 'Momentum' }));
  const ms = marketStructure(bars, P, i);
  checks.push({ group: 'Trend', name: 'Market structure', s: ms.trend + 0.5 * ms.bos, w: 1.2, why: ms.label });
  const dv = divergence(bars, I, P, i);
  checks.push({ group: 'Momentum', name: 'Divergence', s: dv.s, w: 1.2, why: dv.label });
  const vp = volumeProfile(bars, i, 120);
  if (vp) checks.push({ group: 'Strength', name: 'Volume profile (6M)', s: bars[i].c > vp.vah ? 1 : bars[i].c < vp.val ? -1 : 0, w: 0.8, why: `Value area ₹${vp.val.toFixed(0)}–${vp.vah.toFixed(0)}, point of control ₹${vp.poc.toFixed(0)}` });
  if (isFinite(ctx.deliveryTrend)) checks.push({ group: 'Volume', name: 'Delivery trend', s: ctx.deliveryTrend > 0.05 ? 1 : ctx.deliveryTrend < -0.05 ? -1 : 0, w: 1, why: `Delivery % ${ctx.deliveryTrend > 0 ? 'rising' : 'falling'} over the last weeks` });
  if (ctx.bulkDeal) checks.push({ group: 'Volume', name: 'Bulk / block deals', s: ctx.bulkDeal, w: 1, why: ctx.bulkDeal > 0 ? 'Large buyers in bulk/block deals' : 'Large sellers in bulk/block deals' });
  if (ctx.foSignal) checks.push({ group: 'Volume', name: 'F&O open interest', s: ctx.foSignal.s, w: 1, why: ctx.foSignal.label });
  const { score: tech, groupScores } = grouped(checks, { Trend: 1.4, Momentum: 1.0, Strength: 1.1, Volume: 0.9 });
  const sentiment = base.sentiment / 100;
  const hasSent = base.checks.some((x) => x.group === 'Sentiment');
  const combined = hasSent ? 0.7 * tech + 0.3 * sentiment : tech;
  const dir = Math.sign(combined);
  const all = [...checks, ...base.checks.filter((x) => x.group === 'Sentiment')];
  const voted = all.filter((x) => x.s !== 0);
  const agree = voted.length ? voted.filter((x) => Math.sign(x.s) === dir).length / voted.length : 0;
  let quality = clamp(100 * (0.6 * Math.abs(combined) + 0.4 * agree), 0, 100);
  if (ctx.vix > 22) quality -= 8;
  if (base.earningsSoon) quality = Math.min(quality, 40);
  return { ...base, score: combined * 100, tech: tech * 100, quality: clamp(quality, 0, 100), agree, dir, checks: all, groupScores, structure: ms, divergence: dv, volumeProfile: vp, version: 4 };
}
