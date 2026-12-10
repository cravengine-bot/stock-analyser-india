// "Big move" picks (Dec 2026), chosen by LightGBM models from the big-movers lab (scripts/lab-*.{mjs,py}).
// The SAME feature code runs in the lab, the morning scanner and on the phone, so the model sees identical clues.
//  · Swing: buy at the next open, Target 1 = +5%, stop = −8%, hold up to 15 sessions.
//  · Intraday: buy when the price breaks the 9:15–9:30 high between 9:30 and 11:30, Target 1 = +0.75%, stop = −1.25%.
import { cpr, intradayScore, swingScore } from './strategy.js';
import { intradayScoreV4 } from './signals4.js';

// Hit rates = share of picks that reached entry and then Target 1 in the two untouched test periods of the wide lab
// (10 Dec 2026, ab-results/wide-6ee2c11.json; models trained on all liquid Nifty 500 stocks).
export const BIG = {
  swing: { targetPct: 5, stopPct: 8, hold: 15, topN: 3, hit: '59–67%', hitLow: 59 },
  intraday: { targetPct: 0.75, stopPct: 1.25, topN: 3, from: 570, until: 690, hit: '59–61%', hitLow: 59, bestHit: '53–59%', bestHitLow: 53 },
};

const emaUp = (bars) => { const m = {}; const k = 2 / 21; let e = bars[0]?.c; bars.forEach((b, j) => { const prev = e; e = b.c * k + e * (1 - k); m[b.date] = j > 20 && b.c > e && e >= prev; }); return m; };
/** Market context from Nifty 50 daily bars and India VIX by date */
export function marketCtx(nifty, vixByDate = {}) {
  return { nifty, niftyIdx: Object.fromEntries(nifty.map((b, j) => [b.date, j])), niftyUp: emaUp(nifty), niftyByDate: Object.fromEntries(nifty.map((b) => [b.date, b.c])), vixByDate };
}
const nRet = (M, d, n) => { const j = M.niftyIdx[d]; return j >= n ? 100 * (M.nifty[j].c / M.nifty[j - n].c - 1) : 0; };

/** Clues known at the previous close */
export function nightFeatures(bars, I, i, M) {
  const b = bars[i], atr = I.atr[i] || b.c * 0.02, ret = (n) => (i >= n ? 100 * (b.c / bars[i - n].c - 1) : 0);
  const hi52 = Math.max(...bars.slice(Math.max(0, i - 250), i + 1).map((x) => x.h)), lo52 = Math.min(...bars.slice(Math.max(0, i - 250), i + 1).map((x) => x.l));
  const v5 = bars.slice(i - 4, i + 1).reduce((a, x) => a + x.v, 0) / 5, v50 = bars.slice(Math.max(0, i - 49), i + 1).reduce((a, x) => a + x.v, 0) / Math.min(50, i + 1);
  return {
    r1: ret(1), r5: ret(5), r20: ret(20), r60: ret(60), r120: ret(120),
    rs20: ret(20) - nRet(M, b.date, 20), rs60: ret(60) - nRet(M, b.date, 60), n5: nRet(M, b.date, 5), n20: nRet(M, b.date, 20), nUp: M.niftyUp[b.date] ? 1 : 0,
    atrPct: (100 * atr) / b.c, rsi: I.rsi[i], adx: I.adx?.[i], e20: (b.c - I.ema21[i]) / atr, e50: (b.c - I.ema50[i]) / atr, e200: (b.c - I.ema200[i]) / atr,
    hi52: (100 * (b.c - hi52)) / b.c, lo52: (100 * (b.c - lo52)) / b.c, dc20: (b.c - I.dcUp[i]) / atr, v5_50: v5 / (v50 || 1), vNow: b.v / (I.volSma20[i] || 1),
    rangePos: b.h > b.l ? (b.c - b.l) / (b.h - b.l) : 0.5, body: (b.c - b.o) / atr, vix: M.vixByDate[b.date] ?? 15, dow: new Date(b.date).getUTCDay(),
    price: Math.log10(b.c),
  };
}
/** Swing clues: night clues + the swing rule checks */
export function swingFeatures(bars, I, i, M, sctx) {
  const f = nightFeatures(bars, I, i, M);
  const sc = swingScore(bars, I, i, { weekly: sctx.weekly, wEma: sctx.wEma, niftyByDate: M.niftyByDate });
  f.swScore = sc.score / 100; f.swQ = sc.quality / 100;
  for (const c of sc.checks) f[`s:${c.name}`] = c.s;
  return f;
}
/** Intraday clues known the night before (completed at 9:30 by intraday930) */
export function intradayNight(bars, I, i, M, P) {
  const f = nightFeatures(bars, I, i, M);
  const v4 = intradayScoreV4(bars, I, i, { P, niftyByDate: M.niftyByDate, vix: M.vixByDate[bars[i].date] }), v3 = intradayScore(bars, I, i);
  const C = cpr(bars[i].h, bars[i].l, bars[i].c);
  return { f, v4: v4.score / 100, v4q: v4.quality / 100, v3: v3.score / 100, prev: { c: bars[i].c, h: bars[i].h, l: bars[i].l, date: bars[i].date }, BC: C.BC, TC: C.TC };
}
/** Full intraday clues at 9:30. first = the stock's 5-minute candles 9:15–9:30, nFirst = Nifty's, vol15Avg = average 9:15–9:30 volume (last 20 sessions) */
export function intraday930(N, first, vol15Avg, nFirst, niftyPrevClose) {
  const o = first[0].o, c15 = first[first.length - 1].c, h15 = Math.max(...first.map((b) => b.h)), l15 = Math.min(...first.map((b) => b.l));
  const v15 = first.reduce((a, b) => a + (b.v || 0), 0), p = N.prev;
  return {
    ...N.f,
    gap: (100 * (o - p.c)) / p.c, r15: (100 * (c15 - o)) / o, range15: (100 * (h15 - l15)) / o, c15pos: h15 > l15 ? (c15 - l15) / (h15 - l15) : 0.5,
    vsBC: (100 * (c15 - N.BC)) / c15, vsTC: (100 * (c15 - N.TC)) / c15, vsPrevH: (100 * (c15 - p.h)) / c15, vsPrevL: (100 * (c15 - p.l)) / c15,
    rvol15: Math.min(10, v15 / (vol15Avg || v15 || 1)), cprW: (100 * Math.abs(N.TC - N.BC)) / p.c,
    nGap: nFirst?.length && niftyPrevClose ? 100 * (nFirst[0].o / niftyPrevClose - 1) : 0,
    n15: nFirst?.length ? 100 * (nFirst[nFirst.length - 1].c / nFirst[0].o - 1) : 0,
    v4: N.v4, v4q: N.v4q, v3: N.v3,
  };
}

/** LightGBM model (compact form from scripts/lab-export.py) → probability */
export function predictTrees(model, f) {
  if (!model?.trees) return null;
  const x = model.features.map((n) => { const v = f[n]; return v == null || !Number.isFinite(v) ? NaN : v; });
  let s = 0;
  for (const t of model.trees) {
    if (!t.nodes.length) { s += t.leaves[0]; continue; }
    let k = 0; // node arrays: [feature, threshold, left, right, defaultLeft, missingType] ; leaves are negative indexes ~leaf
    for (;;) {
      if (k < 0) { s += t.leaves[~k]; break; }
      const [fi, thr, L, R, dl, mt] = t.nodes[k];
      let v = x[fi];
      if (Number.isNaN(v) && mt !== 2) v = 0; // missing type None/Zero: NaN counts as 0
      const goLeft = Number.isNaN(v) ? dl === 1 : (mt === 1 && v === 0 ? dl === 1 : v <= thr);
      k = goLeft ? L : R;
    }
  }
  return 1 / (1 + Math.exp(-s));
}

/** 9:15–9:30 candles of one day (5-minute bars with m = minutes after midnight IST) */
export const first15 = (bars5) => bars5.filter((b) => b.m >= 555 && b.m < 570);
