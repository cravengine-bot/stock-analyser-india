// A/B test: accuracy batch (7 Dec 2026). Real NSE daily history (Nifty 100), no look-ahead.
// Current app rule = v4 buys (quality 62 + Nifty uptrend) + v3 sells. Variants change ONE thing each.
// WIN = Target 1 hit before the stop on the next session (the app's track-record rule); stop counted first on ambiguous days.
// Data split: development period (older + newer halves) and a LOCKED test period = the last 126 sessions (~6 months),
// which is never used to choose settings, only to confirm them.
import fs from 'node:fs';
import { nseHistory, nseIndexHistory } from '../src/engine/nse.js';
import { addIndicators } from '../src/engine/indicators.js';
import { backtestIntraday, cpr, intradayScore } from '../src/engine/strategy.js';
import { intradayScoreV4, pivots } from '../src/engine/signals4.js';
import universe from './nifty100.json' with { type: 'json' };

const CHUNKS = +(process.env.CHUNKS || 14);
const DAYS = +(process.env.DAYS || 800);
const HOLDOUT = 126;
const SECTOR_NSE = {
  Technology: 'Nifty IT', 'Financial Services': 'Nifty Bank', 'Consumer Cyclical': 'Nifty Auto', Healthcare: 'Nifty Pharma', 'Consumer Defensive': 'Nifty FMCG',
  'Basic Materials': 'Nifty Metal', Energy: 'Nifty Energy', Utilities: 'Nifty Energy', 'Real Estate': 'Nifty Realty', Industrials: 'Nifty Infrastructure', 'Communication Services': 'Nifty Media',
};
const errors = [], short = [];
async function pool(items, n, fn) {
  let k = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (k < items.length) { const it = items[k++]; try { await fn(it); } catch (e) { errors.push(`${it}: ${e.message}`); } } }));
}
const emaUp = (bars) => { const m = {}; const k = 2 / 21; let e = bars[0]?.c; bars.forEach((b, j) => { const prev = e; e = b.c * k + e * (1 - k); m[b.date] = j > 20 && b.c > e && e >= prev; }); return m; };
const stat = (tr) => {
  const n = tr.length; if (!n) return { trades: 0 };
  const win = tr.filter((t) => t.hit === 'T1').length, pos = tr.filter((t) => t.r > 0).length;
  const gw = tr.filter((t) => t.r > 0).reduce((s, t) => s + t.r, 0), gl = -tr.filter((t) => t.r < 0).reduce((s, t) => s + t.r, 0);
  return { trades: n, WIN: +(100 * win / n).toFixed(1), profitable: +(100 * pos / n).toFixed(1), avgR: +(tr.reduce((s, t) => s + t.r, 0) / n).toFixed(3), pf: gl ? +(gw / gl).toFixed(2) : null };
};

const nifty = await nseIndexHistory('Nifty 50', 5);
const niftyByDate = Object.fromEntries(nifty.map((b) => [b.date, b.c]));
const niftyUp = emaUp(nifty);
let vixByDate = null;
try { const vx = await nseIndexHistory('India VIX', 5); if (vx.length > 100) vixByDate = Object.fromEntries(vx.map((b) => [b.date, b.c])); } catch (e) { errors.push(`VIX ${e.message}`); }
const sectorUp = {};
for (const name of [...new Set(Object.values(SECTOR_NSE))]) { try { sectorUp[name] = emaUp(await nseIndexHistory(name, 5)); } catch (e) { errors.push(`${name}: ${e.message}`); } }

const VARIANTS = {
  base: {}, noStretch: { targetMode: 'noStretch' }, closer: { targetMode: 'closer' }, near: { targetMode: 'near' },
  sectorGate: {}, gapRule: {}, structStop: {}, closerSector: { targetMode: 'closer' },
};
const all = Object.fromEntries(Object.keys(VARIANTS).map((k) => [k, []]));
let stocks = 0;
await pool(Object.entries(universe.stocks), 2, async ([sym, sector]) => {
  const bars = await nseHistory(sym, CHUNKS, { adjust: true });
  if (bars.length < 400) { short.push(`${sym}:${bars.length}`); return; }
  const I = addIndicators(bars), P = pivots(bars);
  const vixAt = (i) => (vixByDate ? vixByDate[bars[i].date] : undefined);
  const m4 = {}, m3 = {};
  const v4 = (i) => (m4[i] ??= intradayScoreV4(bars, I, i, { P, niftyByDate, vix: vixAt(i) }));
  const v3 = (i) => (m3[i] ??= intradayScore(bars, I, i));
  const app = (i) => { const a = v4(i); if (a.dir > 0) return niftyUp[bars[i].date] === true && a.quality >= 62 ? a : { ...a, dir: 0 }; const b = v3(i); return b.dir < 0 ? b : { ...a, dir: 0 }; };
  const sUp = sectorUp[SECTOR_NSE[sector]] || {};
  const sectorScorer = (i) => { const sc = app(i); return sc.dir > 0 && sUp[bars[i].date] === false ? { ...sc, dir: 0 } : sc; };
  // gap rule: skip a buy when the next session opens below the CPR bottom (known at 9:15)
  const gapVariant = (plan, b, I2, i, d) => (d.o < cpr(b[i].h, b[i].l, b[i].c).BC ? null : plan);
  // structural stop: stop just under the CPR bottom (where the setup is proven wrong); skip if that risk is over 1 ATR
  const structVariant = (plan, b, I2, i) => { const C = cpr(b[i].h, b[i].l, b[i].c); const stop = C.BC - 0.1 * I2.atr[i]; return plan.entry - stop > I2.atr[i] || stop >= plan.entry ? null : { ...plan, stop }; };
  for (const [k, o] of Object.entries(VARIANTS)) {
    const scorer = k === 'sectorGate' || k === 'closerSector' ? sectorScorer : app;
    const variant = k === 'gapRule' ? gapVariant : k === 'structStop' ? structVariant : undefined;
    const res = backtestIntraday(bars, I, { keepList: true, days: DAYS, scorer, variant, ...o });
    for (const t of res.list || []) all[k].push({ ...t, sym });
  }
  stocks++;
});

const dates = [...new Set(Object.values(all).flat().map((t) => t.date))].sort();
const lock = dates[Math.max(0, dates.length - HOLDOUT)];
const devDates = dates.filter((d) => d < lock), mid = devDates[Math.floor(devDates.length / 2)];
const split = (tr) => ({ devOlder: stat(tr.filter((t) => t.date < mid)), devNewer: stat(tr.filter((t) => t.date >= mid && t.date < lock)), locked: stat(tr.filter((t) => t.date >= lock)), dev: stat(tr.filter((t) => t.date < lock)) });
const BANDS = [[62, 66], [66, 70], [70, 75], [75, 80], [80, 101]];
const bands = (tr) => Object.fromEntries(BANDS.map(([a, b]) => [`${a}-${b === 101 ? 100 : b}`, split(tr.filter((t) => t.side === 'BUY' && t.q >= a && t.q < b))]));
const out = { stocks, errors: errors.slice(0, 15), short, from: dates[0], mid, lockedFrom: lock, to: dates[dates.length - 1], results: {}, buyQualityBands: {} };
for (const [k, tr] of Object.entries(all)) out.results[k] = { all: split(tr), buys: split(tr.filter((t) => t.side === 'BUY')), sells: split(tr.filter((t) => t.side === 'SELL')) };
for (const k of ['base', 'closer', 'noStretch']) out.buyQualityBands[k] = bands(all[k]);
console.log(JSON.stringify(out, null, 2));
fs.writeFileSync('ab-result.json', JSON.stringify(out, null, 2));
