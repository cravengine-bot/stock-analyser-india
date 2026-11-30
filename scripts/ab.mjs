// A/B test: v3 engine vs v4 engine on real NSE daily history (Nifty 100), no look-ahead.
// Reports trades, win rate, average R, profit factor for each, split into two halves
// (older / newer) so we can see the result holds out of sample.
import fs from 'node:fs';
import { nseHistory, nseIndexHistory } from '../src/engine/nse.js';
import { addIndicators } from '../src/engine/indicators.js';
import { backtestIntraday, backtestSwing, intradayScore, prepareSwingContext, swingScore } from '../src/engine/strategy.js';
import { intradayScoreV4, pivots, swingScoreV4 } from '../src/engine/signals4.js';
import universe from './nifty100.json' with { type: 'json' };

const CHUNKS = +(process.env.CHUNKS || 14); // 3 months each
const DAYS = +(process.env.DAYS || 800);

async function pool(items, n, fn) {
  let k = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (k < items.length) { const it = items[k++]; try { await fn(it); } catch (e) { console.error(it, e.message); errors.push(`${it}: ${e.message}`); } } }));
}

const stat = (tr) => {
  const n = tr.length, w = tr.filter((t) => t.r > 0).length;
  const gw = tr.filter((t) => t.r > 0).reduce((s, t) => s + t.r, 0), gl = -tr.filter((t) => t.r < 0).reduce((s, t) => s + t.r, 0);
  return { trades: n, winRate: n ? +(100 * w / n).toFixed(1) : 0, avgR: n ? +(tr.reduce((s, t) => s + t.r, 0) / n).toFixed(3) : 0, pf: gl ? +(gw / gl).toFixed(2) : null, totalR: +tr.reduce((s, t) => s + t.r, 0).toFixed(1) };
};

const nifty = await nseIndexHistory('Nifty 50', 5);
let vixByDate = null;
try { const vx = await nseIndexHistory('India VIX', 5); if (vx.length > 100) vixByDate = Object.fromEntries(vx.map((b) => [b.date, b.c])); } catch (e) { console.error('VIX', e.message); }
const niftyByDate = Object.fromEntries(nifty.map((b) => [b.date, b.c]));
// Market regime per day: Nifty above its rising 20-day EMA
const niftyUp = {};
{ const k = 2 / 21; let e = nifty[0]?.c; nifty.forEach((b, j) => { const prev = e; e = b.c * k + e * (1 - k); niftyUp[b.date] = j > 20 && b.c > e && e >= prev; }); }
console.log('nifty bars', nifty.length, 'vix', vixByDate ? Object.keys(vixByDate).length : 0);

const all = { i3: [], mix: [], mixReg: [], mixV3s: [], v4all: [], mixQ62: [] };
let stocks = 0;
const errors = [], short = [];
await pool(Object.keys(universe.stocks), 2, async (sym) => {
  const bars = await nseHistory(sym, CHUNKS, { adjust: true });
  if (bars.length < 400) { short.push(`${sym}:${bars.length}`); return; }
  const I = addIndicators(bars);
  const P = pivots(bars);
  const sctx = prepareSwingContext(bars, nifty);
  const vixAt = (i) => (vixByDate ? vixByDate[bars[i].date] : undefined);
  const push = (key, res) => { for (const t of res.list || []) all[key].push({ ...t, sym }); };
  const memo = {};
  const v4 = (i) => (memo[i] ??= intradayScoreV4(bars, I, i, { P, niftyByDate, vix: vixAt(i) }));
  const regUp = (i) => niftyUp[bars[i].date] === true;
  const base = (i) => { const sc = v4(i); return regUp(i) && sc.quality >= 62 ? sc : { ...sc, dir: 0 }; };
  const run = (key, scorer, o = {}) => push(key, backtestIntraday(bars, I, { keepList: true, days: DAYS, scorer, ...o }));
  const v3m = {};
  const v3 = (i) => (v3m[i] ??= intradayScore(bars, I, i));
  // longs: v4 + quality 62 + Nifty uptrend (current app). Shorts: variants below.
  const mixed = (shortOk) => (i) => { const sc = v4(i); if (sc.dir > 0) return base(i); if (sc.dir < 0) return shortOk(sc, i) ? sc : { ...sc, dir: 0 }; return sc; };
  run('i3', v3);
  run('mix', mixed(() => true));
  run('mixReg', mixed((sc, i) => !regUp(i)));
  run('mixQ62', mixed((sc) => sc.quality >= 62));
  run('mixV3s', (i) => { const a = base(i); if (a.dir > 0) return a; const b = v3(i); return b.dir < 0 ? b : { ...a, dir: 0 }; });
  run('v4all', v4);
  const sv3 = (i) => swingScore(bars, I, i, { weekly: sctx.weekly, wEma: sctx.wEma, niftyByDate });
  stocks++;
});

const dates = [...new Set(Object.values(all).flat().map((t) => t.date))].sort();
const mid = dates[Math.floor(dates.length / 2)];
const out = { stocks, errors: errors.slice(0, 10), short, from: dates[0], mid, to: dates[dates.length - 1], results: {} };
for (const [k, tr] of Object.entries(all)) {
  out.results[k] = { all: stat(tr), older: stat(tr.filter((t) => t.date < mid)), newer: stat(tr.filter((t) => t.date >= mid)) };
}
console.log(JSON.stringify(out, null, 2));
fs.writeFileSync('ab-result.json', JSON.stringify(out, null, 2));
