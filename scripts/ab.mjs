// 5-minute lab (7 Dec 2026). Goal set by the owner: a suggested stock must reach its entry AND then Target 1.
// WIN = entry filled AND Target 1 hit before the stop (by 3:15 PM). Unfilled picks count as losses.
// Real Upstox 5-minute candles (~19 months) + NSE daily history for 97 Nifty 100 stocks. No look-ahead:
//  · "night" features use only data up to the previous close;
//  · "9:30" features add the 9:15–9:30 candle (known at 9:30, before any entry).
// Entry styles (buy; sells mirrored): open930 = buy at 9:30, orb = buy when price breaks the first 15-minute high
// (9:30–11:30), dip = today's plan entry (baseline). Target 1 = entry ± k·ATR, stop = entry ∓ s·ATR (daily ATR).
// Settings are chosen on the development period; the LOCKED last 126 sessions only confirm them.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { nseHistory, nseIndexHistory } from '../src/engine/nse.js';
import { addIndicators } from '../src/engine/indicators.js';
import { cpr, ewmaVariance, fastRange, intradayPlanFrom, intradayScore } from '../src/engine/strategy.js';
import { intradayScoreV4, pivots } from '../src/engine/signals4.js';
import { metaFeatures, metaFit, metaPredict } from '../src/engine/meta.js';
import { costPct } from '../src/engine/costs.js';
import universe from './nifty100.json' with { type: 'json' };

const LAB_DAYS = +(process.env.LAB_DAYS || 400), HOLDOUT = 126, CHUNKS = 14;
const KS = [0.2, 0.3, 0.45, 0.6, 0.8], SS = [0.3, 0.5, 0.8], STYLES = ['open930', 'orb', 'dip'];
const COST = costPct('intraday');
const MODEL_KS = [0.2, 0.3, 0.45], MODEL_SS = [0.5, 0.8];
const errors = [], note = [], log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
async function pool(items, n, fn) {
  let k = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (k < items.length) { const it = items[k++]; try { await fn(it); } catch (e) { errors.push(`${it}: ${e.message}`); } } }));
}
const emaUp = (bars) => { const m = {}; const k = 2 / 21; let e = bars[0]?.c; bars.forEach((b, j) => { const prev = e; e = b.c * k + e * (1 - k); m[b.date] = j > 20 && b.c > e && e >= prev; }); return m; };

// ---------------------------------------------------------------- Upstox
const TOKEN = process.env.UPSTOX_TOKEN;
if (!TOKEN) throw new Error('UPSTOX_TOKEN not set');
const all = JSON.parse(zlib.gunzipSync(Buffer.from(await (await fetch('https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz')).arrayBuffer())).toString());
const KEYS = Object.fromEntries(all.filter((x) => x.segment === 'NSE_EQ').map((x) => [x.trading_symbol, x.instrument_key]));
async function m5History(key, from, to) {
  const out = {};
  for (let a = new Date(from + 'T00:00:00Z'); a <= new Date(to + 'T00:00:00Z'); a = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 1))) {
    const s = a.toISOString().slice(0, 10), e = new Date(Math.min(Date.parse(to), Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 0))).toISOString().slice(0, 10);
    let j = null;
    for (let tr = 0; tr < 4 && !j; tr++) {
      const r = await fetch(`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(key)}/minutes/5/${e}/${s}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${TOKEN}` } });
      if (r.status === 429) { await new Promise((z) => setTimeout(z, 2000 * (tr + 1))); continue; }
      if (!r.ok) { if (note.length < 8) note.push(`${key} ${s}: HTTP ${r.status}`); break; }
      j = await r.json();
    }
    for (const c of j?.data?.candles || []) {
      const d = new Date(Date.parse(c[0]) + 19800000), day = d.toISOString().slice(0, 10);
      (out[day] ||= []).push({ m: d.getUTCHours() * 60 + d.getUTCMinutes(), o: c[1], h: c[2], l: c[3], c: c[4], v: c[5] || 0 });
    }
  }
  for (const k of Object.keys(out)) out[k].sort((x, y) => x.m - y.m);
  return out;
}

// ---------------------------------------------------------------- market context
const nifty = await nseIndexHistory('Nifty 50', 5);
const niftyByDate = Object.fromEntries(nifty.map((b) => [b.date, b.c]));
const niftyUp = emaUp(nifty);
let vixByDate = {};
try { vixByDate = Object.fromEntries((await nseIndexHistory('India VIX', 5)).map((b) => [b.date, b.c])); } catch (e) { errors.push(`VIX ${e.message}`); }
const labFrom = nifty[Math.max(0, nifty.length - LAB_DAYS)].date, labTo = nifty[nifty.length - 1].date;
const N5 = await m5History('NSE_INDEX|Nifty 50', labFrom, labTo);
const niftyPrev = {}; nifty.forEach((b, j) => { if (j) niftyPrev[b.date] = nifty[j - 1].c; });
const nifty930 = (d) => { const f = (N5[d] || []).filter((b) => b.m >= 555 && b.m < 570); return f.length && niftyPrev[d] ? (100 * (f[f.length - 1].c / niftyPrev[d] - 1)) : 0; };
log('lab', labFrom, labTo, 'nifty 5m days', Object.keys(N5).length);

// ---------------------------------------------------------------- simulation on one day's 5-minute candles
// returns, for each (k, s): [code, r] where code 1 = Target 1 first, 0 = stop first, 2 = closed at 3:15, -1 = no fill
function simulate(day, side, style, atr, plan) {
  const buy = side === 'BUY', first = day.filter((b) => b.m >= 555 && b.m < 570);
  if (first.length < 2) return null;
  const h15 = Math.max(...first.map((b) => b.h)), l15 = Math.min(...first.map((b) => b.l));
  let k0 = -1, fill = null;
  if (style === 'open930') { k0 = day.findIndex((b) => b.m >= 570); if (k0 >= 0) fill = day[k0].o; }
  else if (style === 'orb') {
    const lvl = buy ? h15 : l15;
    k0 = day.findIndex((b) => b.m >= 570 && b.m < 690 && (buy ? b.h > lvl : b.l < lvl));
    if (k0 >= 0) fill = buy ? Math.max(lvl, day[k0].o) : Math.min(lvl, day[k0].o);
  } else if (style === 'dip') {
    if (!plan) return null;
    k0 = day.findIndex((b) => b.m >= 570 && b.m < 690 && (buy ? b.l <= plan.entry : b.h >= plan.entry));
    if (k0 >= 0) fill = buy ? Math.min(plan.entry, day[k0].o) : Math.max(plan.entry, day[k0].o);
  }
  const res = [];
  for (const k of KS) for (const s of SS) {
    if (fill == null) { res.push([-1, 0]); continue; }
    const t1 = buy ? fill + k * atr : fill - k * atr, stop = buy ? fill - s * atr : fill + s * atr;
    let code = 2, r = null;
    // the fill bar itself: only count moves after the fill (conservative: stop first if both inside that bar)
    for (let j = k0; j < day.length && day[j].m < 915; j++) {
      const b = day[j];
      if (buy ? b.l <= stop : b.h >= stop) { code = 0; r = -1; break; }
      if (buy ? b.h >= t1 : b.l <= t1) { code = 1; r = k / s; break; }
    }
    if (r == null) { const last = day.filter((b) => b.m < 915).pop() || day[day.length - 1]; r = ((buy ? last.c - fill : fill - last.c) / (s * atr)); }
    res.push([code, +r.toFixed(3), +((COST * fill) / (s * atr)).toFixed(3)]);
  }
  return res;
}

// ---------------------------------------------------------------- build the dataset
const ROWS = []; // { date, sym, side, fN, f9, out: { style: res } }
let stocks = 0;
await pool(Object.keys(universe.stocks), 3, async (sym) => {
  const key = KEYS[sym]; if (!key) { errors.push(`${sym}: no Upstox key`); return; }
  const bars = await nseHistory(sym, CHUNKS, { adjust: true });
  if (bars.length < 400) { errors.push(`${sym}: ${bars.length} bars`); return; }
  const H = await m5History(key, labFrom, labTo);
  const I = addIndicators(bars), P = pivots(bars), ev = ewmaVariance(bars);
  const vol15 = []; // first-15-minute volume history for this stock
  for (let k = 1; k < bars.length; k++) {
    const d = bars[k].date, day = H[d];
    if (d < labFrom || !day || day.length < 50) continue;
    const i = k - 1, atr = I.atr[i]; if (!(atr > 0)) continue;
    const first = day.filter((b) => b.m >= 555 && b.m < 570); if (first.length < 2) continue;
    const C = cpr(bars[i].h, bars[i].l, bars[i].c), o = first[0].o, c15 = first[first.length - 1].c;
    const v15 = first.reduce((a, b) => a + b.v, 0), vAvg = vol15.length ? vol15.slice(-10).reduce((a, b) => a + b, 0) / Math.min(10, vol15.length) : v15;
    vol15.push(v15);
    const vix = vixByDate[bars[i].date], up = niftyUp[bars[i].date] === true;
    const v4 = intradayScoreV4(bars, I, i, { P, niftyByDate, vix }), v3 = intradayScore(bars, I, i);
    const f9 = {
      gap: (o - bars[i].c) / atr, r15: (c15 - o) / atr, range15: (Math.max(...first.map((b) => b.h)) - Math.min(...first.map((b) => b.l))) / atr,
      vsBC: (c15 - C.BC) / atr, vsTC: (c15 - C.TC) / atr, vsPrevH: (c15 - bars[i].h) / atr, vsPrevL: (c15 - bars[i].l) / atr,
      vol15: Math.min(6, v15 / (vAvg || 1)), nifty930: nifty930(d),
    };
    for (const side of ['BUY', 'SELL']) {
      const sc = side === 'BUY' ? v4 : v3, buy = side === 'BUY';
      const synth = { entry: bars[i].c, stop: buy ? bars[i].c - 0.5 * atr : bars[i].c + 0.5 * atr, targets: [buy ? bars[i].c + 0.45 * atr : bars[i].c - 0.45 * atr] };
      const fN = metaFeatures(bars, I, i, sc, synth, { niftyUp: up, vix });
      fN.score = (sc.score || 0) / 100; fN.dirMatch = sc.dir === (buy ? 1 : -1) ? 1 : 0;
      let plan = null;
      if (sc.dir === (buy ? 1 : -1)) { const p = intradayPlanFrom(sc, fastRange(bars, I, i, ev), atr, bars[i].c, { prevHigh: bars[i].h }); if (p?.entry != null && p.side === side) plan = p; }
      const out = {};
      for (const st of STYLES) { const r = simulate(day, side, st, atr, plan); if (r) out[st] = r; }
      ROWS.push({ date: d, sym, side, fN, f9, out, q: sc.quality, sigDir: sc.dir, oldOk: !!plan && (buy ? up && sc.quality >= 62 : true) });
    }
  }
  stocks++;
  if (stocks % 10 === 0) log('stocks', stocks, 'rows', ROWS.length);
});
log('rows', ROWS.length, 'errors', errors.length);

// ---------------------------------------------------------------- evaluation
const dates = [...new Set(ROWS.map((r) => r.date))].sort();
const lock = dates[Math.max(0, dates.length - HOLDOUT)];
const dev = dates.filter((d) => d < lock), mid = dev[Math.floor(dev.length / 2)];
const per = (d) => (d < mid ? 'older' : d < lock ? 'newer' : 'locked');
const combos = KS.flatMap((k) => SS.map((s) => ({ k, s })));
const score = (rows, style, ci) => {
  let n = 0, win = 0, fills = 0, sumR = 0, sumNet = 0;
  for (const r of rows) {
    const o = r.out[style]?.[ci]; if (!o) continue;
    n++;
    if (o[0] >= 0) { fills++; sumR += o[1]; sumNet += o[1] - o[2]; }
    if (o[0] === 1) win++;
  }
  return n ? { picks: n, WIN: +((100 * win) / n).toFixed(1), fill: +((100 * fills) / n).toFixed(1), avgR: +(sumR / n).toFixed(3), netR: +(sumNet / n).toFixed(3) } : { picks: 0 };
};
const byPer = (rows, style, ci) => Object.fromEntries(['older', 'newer', 'locked'].map((p) => [p, score(rows.filter((r) => per(r.date) === p), style, ci)]));

const out = { stocks, rows: ROWS.length, errors: errors.slice(0, 15), note, labFrom, mid, lockedFrom: lock, labTo, costPct: COST, grids: {}, models: [], best: null };
// 1. plain grids: every stock-day (no selection) and today's rule candidates
for (const side of ['BUY', 'SELL']) for (const st of STYLES) {
  const rows = ROWS.filter((r) => r.side === side && r.out[st]);
  const cand = rows.filter((r) => r.oldOk);
  out.grids[`${side}/${st}`] = combos.map((c, ci) => ({ ...c, all: byPer(rows, st, ci).locked, rule: byPer(cand, st, ci) }));
}
// 2. models: P(WIN) from night or 9:30 features; each day take the top-N by probability, above a cut-off chosen on the newer half
const feats = (r, live) => (live ? { ...r.fN, ...r.f9 } : r.fN);
for (const side of ['BUY', 'SELL']) for (const st of ['open930', 'orb']) for (const live of [false, true]) {
  const rows = ROWS.filter((r) => r.side === side && r.out[st]);
  for (let ci = 0; ci < combos.length; ci++) {
    if (!MODEL_KS.includes(combos[ci].k) || !MODEL_SS.includes(combos[ci].s)) continue;
    const train = rows.filter((r) => per(r.date) === 'older');
    if (train.length < 500) continue;
    const m = metaFit(train.map((r) => ({ f: feats(r, live), y: r.out[st][ci][0] === 1 ? 1 : 0 })), { iters: 150 });
    for (const r of rows) r.p = metaPredict(m, feats(r, live));
    const pick = (subset, thr, topN) => {
      const byDay = {};
      for (const r of subset) if (r.p >= thr) (byDay[r.date] ||= []).push(r);
      return Object.values(byDay).flatMap((a) => a.sort((x, y) => y.p - x.p).slice(0, topN));
    };
    const newer = rows.filter((r) => per(r.date) === 'newer'), locked = rows.filter((r) => per(r.date) === 'locked');
    const ps = newer.map((r) => r.p).sort((a, b) => b - a);
    let bestCut = null;
    for (const keep of [0.005, 0.01, 0.02, 0.05, 0.1]) {
      const thr = ps[Math.floor(ps.length * keep)] ?? 1;
      const sel = pick(newer, thr, 3), s = score(sel, st, ci);
      if (s.picks < 40) continue;
      if (!bestCut || s.WIN > bestCut.s.WIN) bestCut = { keep, thr, s };
    }
    if (!bestCut) continue;
    const res = { side, style: st, live, ...combos[ci], keep: bestCut.keep, thr: +bestCut.thr.toFixed(4),
      newer: bestCut.s, locked: score(pick(locked, bestCut.thr, 3), st, ci), lockedTop1: score(pick(locked, bestCut.thr, 1), st, ci),
      lockedDays: new Set(pick(locked, bestCut.thr, 3).map((r) => r.date)).size };
    out.models.push(res);
  }
}
// 3. best: highest WIN in the newer half with netR ≥ 0 there; report the locked check (never used to choose)
const ok = out.models.filter((m) => m.newer.netR >= 0 && m.newer.picks >= 40).sort((a, b) => b.newer.WIN - a.newer.WIN);
out.ranked = ok.slice(0, 25);
out.best = ok[0] || null;
// final models (all development data) for the top 3 so the scanner/app can use them
out.final = [];
for (const b of ok.slice(0, 3)) {
  const ci = combos.findIndex((c) => c.k === b.k && c.s === b.s);
  const rows = ROWS.filter((r) => r.side === b.side && r.out[b.style] && r.date < lock);
  const m = metaFit(rows.map((r) => ({ f: feats(r, b.live), y: r.out[b.style][ci][0] === 1 ? 1 : 0 })), { iters: 300 });
  const ps = rows.map((r) => metaPredict(m, feats(r, b.live))).sort((x, y) => y - x);
  out.final.push({ side: b.side, style: b.style, live: b.live, k: b.k, s: b.s, model: { ...m, threshold: +ps[Math.floor(ps.length * b.keep)].toFixed(4), keep: b.keep } });
}
fs.writeFileSync('ab-result.json', JSON.stringify(out));
log(JSON.stringify({ best: out.best, top: out.ranked.slice(0, 10) }, null, 1));
