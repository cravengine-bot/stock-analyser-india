// Big-movers lab, step 1: build datasets (7 Dec 2026). Owner's goal: picks must reach entry AND a Target 1
// that is a real profit. Targets here are % of the entry price so the profit is visible.
// Intraday: Upstox 5-minute candles (~19 months), Nifty 100. Swing: NSE daily candles (~5 years), Nifty 100.
// No look-ahead: night features use the previous close; 9:30 features add only the 9:15–9:30 candle.
// Output: lab-intraday.jsonl, lab-swing.jsonl (one row per stock-day-side with features and outcomes).
import fs from 'node:fs';
import zlib from 'node:zlib';
import { nseHistory, nseIndexHistory } from '../src/engine/nse.js';
import { addIndicators } from '../src/engine/indicators.js';
import { cpr, intradayScore, prepareSwingContext, swingScore } from '../src/engine/strategy.js';
import { intradayScoreV4, pivots } from '../src/engine/signals4.js';
import universe from './nifty100.json' with { type: 'json' };

const LAB_DAYS = 400, CHUNKS = +(process.env.CHUNKS || 22);
export const I_TARGETS = [0.75, 1, 1.5, 2, 3], I_STOPS = ['range', 0.75, 1.25];
export const S_TARGETS = [3, 5, 8, 10], S_STOPS = [3, 5, 8], S_HOLD = 15;
// round-trip costs as % of price (see src/engine/costs.js): intraday ~0.15%, delivery ~0.35% incl. slippage
const I_COST = 0.15, S_COST = 0.35;
const errors = [], log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
async function pool(items, n, fn) {
  let k = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (k < items.length) { const it = items[k++]; try { await fn(it); } catch (e) { errors.push(`${it}: ${e.message}`); } } }));
}
const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);
const emaUp = (bars) => { const m = {}; const k = 2 / 21; let e = bars[0]?.c; bars.forEach((b, j) => { const prev = e; e = b.c * k + e * (1 - k); m[b.date] = j > 20 && b.c > e && e >= prev; }); return m; };

// ---------------------------------------------------------------- Upstox
const TOKEN = process.env.UPSTOX_TOKEN;
const allKeys = JSON.parse(zlib.gunzipSync(Buffer.from(await (await fetch('https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz')).arrayBuffer())).toString());
const KEYS = Object.fromEntries(allKeys.filter((x) => x.segment === 'NSE_EQ').map((x) => [x.trading_symbol, x.instrument_key]));
async function m5History(key, from, to) {
  const out = {};
  if (!TOKEN) return out;
  for (let a = new Date(from + 'T00:00:00Z'); a <= new Date(to + 'T00:00:00Z'); a = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 1))) {
    const s = a.toISOString().slice(0, 10), e = new Date(Math.min(Date.parse(to), Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 0))).toISOString().slice(0, 10);
    let j = null;
    for (let tr = 0; tr < 4 && !j; tr++) {
      const r = await fetch(`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(key)}/minutes/5/${e}/${s}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${TOKEN}` } });
      if (r.status === 429) { await new Promise((z) => setTimeout(z, 2000 * (tr + 1))); continue; }
      if (!r.ok) break;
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
const nifty = await nseIndexHistory('Nifty 50', 8);
const niftyByDate = Object.fromEntries(nifty.map((b) => [b.date, b.c]));
const niftyIdx = Object.fromEntries(nifty.map((b, j) => [b.date, j]));
const niftyUp = emaUp(nifty);
let vixByDate = {};
try { vixByDate = Object.fromEntries((await nseIndexHistory('India VIX', 8)).map((b) => [b.date, b.c])); } catch (e) { errors.push(`VIX ${e.message}`); }
const labFrom = nifty[Math.max(0, nifty.length - LAB_DAYS)].date, labTo = nifty[nifty.length - 1].date;
const N5 = await m5History('NSE_INDEX|Nifty 50', labFrom, labTo);
const nRet = (d, n) => { const j = niftyIdx[d]; return j >= n ? 100 * (nifty[j].c / nifty[j - n].c - 1) : 0; };
log('intraday lab', labFrom, labTo, 'nifty days', nifty.length);

// ---------------------------------------------------------------- intraday outcome on 5-minute candles
// code: 1 = Target 1 first, 0 = stop first, 2 = closed 3:15, -1 = never entered. pnl = % of entry, before costs.
function intraday(day, side, entryStyle) {
  const buy = side === 'BUY', first = day.filter((b) => b.m >= 555 && b.m < 570);
  if (first.length < 2) return null;
  const h15 = Math.max(...first.map((b) => b.h)), l15 = Math.min(...first.map((b) => b.l));
  let k0 = -1, fill = null;
  if (entryStyle === 'open930') { k0 = day.findIndex((b) => b.m >= 570); if (k0 >= 0) fill = day[k0].o; }
  else {
    const lvl = buy ? h15 : l15;
    k0 = day.findIndex((b) => b.m >= 570 && b.m < 690 && (buy ? b.h > lvl : b.l < lvl));
    if (k0 >= 0) fill = buy ? Math.max(lvl, day[k0].o) : Math.min(lvl, day[k0].o);
  }
  const res = [];
  for (const T of I_TARGETS) for (const S of I_STOPS) {
    if (fill == null) { res.push([-1, 0]); continue; }
    const stopPct = S === 'range' ? Math.max(0.3, (100 * (buy ? fill - l15 : h15 - fill)) / fill) : S;
    const t1 = buy ? fill * (1 + T / 100) : fill * (1 - T / 100), stop = buy ? fill * (1 - stopPct / 100) : fill * (1 + stopPct / 100);
    let code = 2, pnl = null;
    for (let j = k0; j < day.length && day[j].m < 915; j++) {
      const b = day[j];
      if (buy ? b.l <= stop : b.h >= stop) { code = 0; pnl = -stopPct; break; }
      if (buy ? b.h >= t1 : b.l <= t1) { code = 1; pnl = T; break; }
    }
    if (pnl == null) { const last = day.filter((b) => b.m < 915).pop() || day[day.length - 1]; pnl = (100 * (buy ? last.c - fill : fill - last.c)) / fill; }
    res.push([code, r3(pnl - I_COST)]);
  }
  return res;
}
// swing outcome on daily candles: entry at next open (always filled) or breakout above today's high within 3 sessions
function swing(bars, i, entryStyle) {
  let k = i + 1, fill = null;
  if (entryStyle === 'nextOpen') fill = bars[k]?.o;
  else { for (; k <= Math.min(i + 3, bars.length - 1); k++) if (bars[k].h > bars[i].h) { fill = Math.max(bars[i].h, bars[k].o); break; } }
  if (!bars[i + S_HOLD + 3]) return null; // not enough future yet
  const res = [];
  for (const T of S_TARGETS) for (const S of S_STOPS) {
    if (fill == null) { res.push([-1, 0]); continue; }
    const t1 = fill * (1 + T / 100), stop = fill * (1 - S / 100);
    let code = 2, pnl = null, j = k;
    for (; j <= Math.min(k + S_HOLD, bars.length - 1); j++) {
      if (bars[j].l <= stop) { code = 0; pnl = -S; break; } // stop first on a day that touched both
      if (bars[j].h >= t1) { code = 1; pnl = T; break; }
    }
    if (pnl == null) pnl = (100 * (bars[Math.min(k + S_HOLD, bars.length - 1)].c - fill)) / fill;
    res.push([code, r3(pnl - S_COST)]);
  }
  return res;
}
function nightFeatures(bars, I, i) {
  const b = bars[i], atr = I.atr[i] || b.c * 0.02, ret = (n) => (i >= n ? 100 * (b.c / bars[i - n].c - 1) : 0);
  const hi52 = Math.max(...bars.slice(Math.max(0, i - 250), i + 1).map((x) => x.h)), lo52 = Math.min(...bars.slice(Math.max(0, i - 250), i + 1).map((x) => x.l));
  const v5 = bars.slice(i - 4, i + 1).reduce((a, x) => a + x.v, 0) / 5, v50 = bars.slice(Math.max(0, i - 49), i + 1).reduce((a, x) => a + x.v, 0) / Math.min(50, i + 1);
  return {
    r1: ret(1), r5: ret(5), r20: ret(20), r60: ret(60), r120: ret(120),
    rs20: ret(20) - nRet(b.date, 20), rs60: ret(60) - nRet(b.date, 60), n5: nRet(b.date, 5), n20: nRet(b.date, 20), nUp: niftyUp[b.date] ? 1 : 0,
    atrPct: (100 * atr) / b.c, rsi: I.rsi[i], adx: I.adx?.[i], e20: (b.c - I.ema21[i]) / atr, e50: (b.c - I.ema50[i]) / atr, e200: (b.c - I.ema200[i]) / atr,
    hi52: (100 * (b.c - hi52)) / b.c, lo52: (100 * (b.c - lo52)) / b.c, dc20: (b.c - I.dcUp[i]) / atr, v5_50: v5 / (v50 || 1), vNow: b.v / (I.volSma20[i] || 1),
    rangePos: b.h > b.l ? (b.c - b.l) / (b.h - b.l) : 0.5, body: (b.c - b.o) / atr, vix: vixByDate[b.date] ?? 15, dow: new Date(b.date).getUTCDay(),
    price: Math.log10(b.c),
  };
}

// ---------------------------------------------------------------- build
const IN = fs.createWriteStream('lab-intraday.jsonl'), SW = fs.createWriteStream('lab-swing.jsonl');
let nI = 0, nS = 0, stocks = 0;
await pool(Object.keys(universe.stocks), 3, async (sym) => {
  const bars = await nseHistory(sym, CHUNKS, { adjust: true });
  if (bars.length < 400) { errors.push(`${sym}: ${bars.length} bars`); return; }
  const I = addIndicators(bars), P = pivots(bars), sctx = prepareSwingContext(bars, nifty);
  // swing rows: every 2nd day from bar 260 (keeps the file small; neighbouring days are near-duplicates)
  for (let i = 260; i < bars.length - 1; i += 2) {
    const f = nightFeatures(bars, I, i);
    const sc = swingScore(bars, I, i, { weekly: sctx.weekly, wEma: sctx.wEma, niftyByDate });
    f.swScore = sc.score / 100; f.swQ = sc.quality / 100;
    for (const c of sc.checks) f[`s:${c.name}`] = c.s;
    const out = {};
    for (const st of ['nextOpen', 'breakout']) { const r = swing(bars, i, st); if (r) out[st] = r; }
    SW.write(JSON.stringify({ d: bars[i].date, sym, f, out, done: !!out.nextOpen }) + '\n'); nS++;
  }
  // intraday rows (needs Upstox)
  const key = KEYS[sym];
  if (key && TOKEN) {
    const H = await m5History(key, labFrom, labTo);
    const vol15 = [];
    for (let k = 1; k < bars.length; k++) {
      const d = bars[k].date, day = H[d];
      if (d < labFrom || !day || day.length < 50) continue;
      const i = k - 1, atr = I.atr[i]; if (!(atr > 0)) continue;
      const first = day.filter((b) => b.m >= 555 && b.m < 570); if (first.length < 2) continue;
      const C = cpr(bars[i].h, bars[i].l, bars[i].c), o = first[0].o, c15 = first[first.length - 1].c;
      const h15 = Math.max(...first.map((b) => b.h)), l15 = Math.min(...first.map((b) => b.l));
      const v15 = first.reduce((a, b) => a + b.v, 0), vAvg = vol15.length ? vol15.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, vol15.length) : v15;
      vol15.push(v15);
      const nf = N5[d]?.filter((b) => b.m >= 555 && b.m < 570) || [];
      const f = {
        ...nightFeatures(bars, I, i),
        gap: (100 * (o - bars[i].c)) / bars[i].c, r15: (100 * (c15 - o)) / o, range15: (100 * (h15 - l15)) / o, c15pos: h15 > l15 ? (c15 - l15) / (h15 - l15) : 0.5,
        vsBC: (100 * (c15 - C.BC)) / c15, vsTC: (100 * (c15 - C.TC)) / c15, vsPrevH: (100 * (c15 - bars[i].h)) / c15, vsPrevL: (100 * (c15 - bars[i].l)) / c15,
        rvol15: Math.min(10, v15 / (vAvg || 1)), cprW: (100 * Math.abs(C.TC - C.BC)) / bars[i].c,
        nGap: nf.length && niftyByDate[bars[i].date] ? 100 * (nf[0].o / niftyByDate[bars[i].date] - 1) : 0,
        n15: nf.length ? 100 * (nf[nf.length - 1].c / nf[0].o - 1) : 0,
      };
      const v4 = intradayScoreV4(bars, I, i, { P, niftyByDate, vix: vixByDate[bars[i].date] }), v3 = intradayScore(bars, I, i);
      f.v4 = v4.score / 100; f.v4q = v4.quality / 100; f.v3 = v3.score / 100;
      for (const side of ['BUY', 'SELL']) {
        const out = {};
        for (const st of ['orb', 'open930']) { const r = intraday(day, side, st); if (r) out[st] = r; }
        IN.write(JSON.stringify({ d, sym, side, f, out }) + '\n'); nI++;
      }
    }
  }
  stocks++;
  if (stocks % 10 === 0) log('stocks', stocks, 'intraday rows', nI, 'swing rows', nS);
});
await new Promise((r) => IN.end(r)); await new Promise((r) => SW.end(r));
fs.writeFileSync('lab-meta.json', JSON.stringify({ stocks, nI, nS, errors: errors.slice(0, 20), labFrom, labTo, I_TARGETS, I_STOPS, S_TARGETS, S_STOPS, S_HOLD, I_COST, S_COST }));
log('done', stocks, nI, nS, errors.length);
