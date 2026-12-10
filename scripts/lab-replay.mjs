// Practical check (10 Dec 2026): with the newly exported models, replay the last 30 sessions exactly the way the
// scanner and phone see them (scanner bar loading, 700 adjusted bars, Nifty 3 chunks, VIX 1 chunk) and report
// on how many days each pick type would have appeared, and how those picks ended.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { adjustBars, nseHistory, nseIndexHistory } from '../src/engine/nse.js';
import { addIndicators } from '../src/engine/indicators.js';
import { prepareSwingContext } from '../src/engine/strategy.js';
import { pivots } from '../src/engine/signals4.js';
import { first15, intraday930, intradayNight, marketCtx, predictTrees, swingFeatures } from '../src/engine/bigmove.js';
import { nifty500 } from './archives.mjs';
import N100 from './nifty100.json' with { type: 'json' };

const MODELS = JSON.parse(fs.readFileSync(process.argv[2] || 'ab-result.json', 'utf8'));
const DAYS = 30, TOKEN = process.env.UPSTOX_TOKEN;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
async function pool(items, n, fn) { let k = 0; const out = []; await Promise.all(Array.from({ length: n }, async () => { while (k < items.length) { const j = k++; try { out[j] = await fn(items[j]); } catch (e) { out[j] = null; } } })); return out.filter(Boolean); }
const nifty = await nseIndexHistory('Nifty 50', 3);
let vix = {}; try { vix = Object.fromEntries((await nseIndexHistory('India VIX', 1)).map((b) => [b.date, b.c])); } catch {}
const M = marketCtx(nifty, vix), dates = nifty.slice(-DAYS - 1).map((b) => b.date);
const syms = [...new Set([...Object.keys(N100.stocks), ...(await nifty500()).map((x) => x.sym)])];
const allKeys = JSON.parse(zlib.gunzipSync(Buffer.from(await (await fetch('https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz')).arrayBuffer())).toString());
const KEYS = Object.fromEntries(allKeys.filter((x) => x.segment === 'NSE_EQ').map((x) => [x.trading_symbol, x.instrument_key]));
async function m5(key, from, to) {
  const out = {}; if (!TOKEN || !key) return out;
  const r = await fetch(`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(key)}/minutes/5/${to}/${from}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${TOKEN}` } });
  if (!r.ok) return out;
  for (const c of (await r.json())?.data?.candles || []) { const d = new Date(Date.parse(c[0]) + 19800000), day = d.toISOString().slice(0, 10); (out[day] ||= []).push({ m: d.getUTCHours() * 60 + d.getUTCMinutes(), o: c[1], h: c[2], l: c[3], c: c[4], v: c[5] || 0 }); }
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.m - b.m);
  return out;
}
const S = MODELS.swing, I9 = MODELS.intraday, swingBy = {}, intraBy = {};
const from5 = new Date(Date.parse(dates[0]) - 35 * 864e5).toISOString().slice(0, 10), to5 = dates[dates.length - 1];
const N5 = await m5('NSE_INDEX|Nifty 50', from5, to5);
let done = 0;
await pool(syms, 4, async (sym) => {
  const bars = adjustBars((await nseHistory(sym, 9, { raw: true })).slice(-700));
  if (bars.length < 300) return;
  const I = addIndicators(bars), P = pivots(bars), sctx = prepareSwingContext(bars, nifty);
  const idx = Object.fromEntries(bars.map((b, j) => [b.date, j]));
  const to = (i) => bars.slice(Math.max(0, i - 19), i + 1).reduce((a, b) => a + b.c * b.v, 0) / Math.min(20, i + 1) / 1e7;
  const isN100 = !!N100.stocks[sym];
  for (const d of dates.slice(0, -1)) {
    const i = idx[d]; if (i == null || to(i) < 10) continue;
    const p = predictTrees(S, swingFeatures(bars, I, i, M, sctx));
    // outcome: buy next open, +5% / -8%, 15 days
    const k = i + 1; let res = 'open';
    if (k < bars.length) { const f = bars[k].o, T = f * 1.05, St = f * 0.92; for (let j = k; j < Math.min(bars.length, k + 15); j++) { if (bars[j].l <= St) { res = 'stop'; break; } if (bars[j].h >= T) { res = 'WIN'; break; } } }
    (swingBy[d] ||= []).push({ sym, p, res });
  }
  if (isN100 && KEYS[sym]) {
    const days = await m5(KEYS[sym], from5, to5), ds = Object.keys(days).sort();
    const v15 = (d) => first15(days[d]).reduce((a, b) => a + b.v, 0);
    for (const d of dates.slice(1)) {
      const i = idx[d]; if (i == null || i < 1 || !days[d] || to(i - 1) < 10) continue;
      const f15 = first15(days[d]); if (f15.length < 2) continue;
      const prev = ds.filter((x) => x < d && first15(days[x]).length >= 2).slice(-20), avg = prev.length ? prev.reduce((a, x) => a + v15(x), 0) / prev.length : null;
      const nIdx = M.niftyIdx[d];
      const p = predictTrees(I9, intraday930(intradayNight(bars, I, i - 1, M, P), f15, avg, first15(N5[d] || []), M.nifty[nIdx - 1]?.c));
      const h15 = Math.max(...f15.map((b) => b.h)), day = days[d]; let res = 'no fill';
      const k = day.findIndex((b) => b.m >= 570 && b.m < 690 && b.h > h15);
      if (k >= 0) { const fill = Math.max(h15, day[k].o), T = fill * 1.0075, St = fill * 0.9875; res = 'closed'; for (let j = k; j < day.length && day[j].m < 915; j++) { if (day[j].l <= St) { res = 'stop'; break; } if (day[j].h >= T) { res = 'WIN'; break; } } }
      (intraBy[d] ||= []).push({ sym, p, res });
    }
  }
  if (++done % 50 === 0) log('stocks', done);
});
const report = (by, thr, n, label) => {
  const rows = []; let days = 0, picks = 0, wins = 0;
  for (const d of Object.keys(by).sort()) {
    const all = by[d].sort((a, b) => b.p - a.p), sel = all.filter((x) => x.p >= thr).slice(0, n);
    if (sel.length) days++; picks += sel.length; wins += sel.filter((x) => x.res === 'WIN').length;
    rows.push(`${d} best ${all[0]?.sym} ${Math.round(100 * (all[0]?.p || 0))}% | picks: ${sel.map((x) => `${x.sym} ${Math.round(100 * x.p)}% ${x.res}`).join(', ') || 'none'} | best-1: ${all[0]?.res}`);
  }
  const top1 = Object.values(by).map((a) => a.sort((x, y) => y.p - x.p)[0]).filter(Boolean);
  const summary = { label, threshold: thr, sessions: Object.keys(by).length, daysWithPicks: days, picks, wins, top1Wins: top1.filter((x) => x.res === 'WIN').length, top1Days: top1.length };
  log(JSON.stringify(summary)); rows.forEach((r) => console.log('  ', r));
  return { ...summary, rows };
};
const out = { swing: report(swingBy, S.threshold, 3, 'swing n500'), intraday: report(intraBy, I9.threshold, 3, 'intraday n100 @9:30') };
fs.writeFileSync('replay.json', JSON.stringify(out));
