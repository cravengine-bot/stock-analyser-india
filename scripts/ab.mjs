// A/B test: accuracy batch 2 (7 Dec 2026). Real NSE daily history (Nifty 100), no look-ahead.
//  1. "Target 1 before stop" filter (logistic regression, src/engine/meta.js): trained on the OLDER development half,
//     threshold chosen on the NEWER half, then confirmed on the LOCKED last 126 sessions it never saw.
//  2. 5-minute check (Upstox) of the same trades in the recent period: 9:30–11:30 entry window + first 15-min CPR confirmation.
//  3. Tougher buys: quality 75+/80+, and buys only when the filter is confident.
//  4. Swing entries: current pullback entry vs entry nearer the close.
// WIN = Target 1 hit before the stop (the app's track-record rule).
import fs from 'node:fs';
import zlib from 'node:zlib';
import { nseHistory, nseIndexHistory } from '../src/engine/nse.js';
import { addIndicators } from '../src/engine/indicators.js';
import { cpr, ewmaVariance, fastRange, intradayPlanFrom, intradayScore, prepareSwingContext, swingPlanFrom, swingScore } from '../src/engine/strategy.js';
import { intradayScoreV4, pivots } from '../src/engine/signals4.js';
import { metaFeatures, metaFit, metaPredict } from '../src/engine/meta.js';
import universe from './nifty100.json' with { type: 'json' };

const CHUNKS = +(process.env.CHUNKS || 14), DAYS = +(process.env.DAYS || 800), HOLDOUT = 126, M5_DAYS = +(process.env.M5_DAYS || 130);
const errors = [], short = [], log = (...a) => console.log(...a);
async function pool(items, n, fn) {
  let k = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (k < items.length) { const it = items[k++]; try { await fn(it); } catch (e) { errors.push(`${it}: ${e.message}`); } } }));
}
const emaUp = (bars) => { const m = {}; const k = 2 / 21; let e = bars[0]?.c; bars.forEach((b, j) => { const prev = e; e = b.c * k + e * (1 - k); m[b.date] = j > 20 && b.c > e && e >= prev; }); return m; };
const stat = (tr, get = (t) => t) => {
  const o = tr.map(get).filter(Boolean), n = o.length; if (!n) return { trades: 0 };
  const win = o.filter((t) => t.hit === 'T1').length;
  const gw = o.filter((t) => t.r > 0).reduce((s, t) => s + t.r, 0), gl = -o.filter((t) => t.r < 0).reduce((s, t) => s + t.r, 0);
  return { trades: n, WIN: +((100 * win) / n).toFixed(1), avgR: +(o.reduce((s, t) => s + t.r, 0) / n).toFixed(3), pf: gl ? +(gw / gl).toFixed(2) : null };
};
// next-day outcome on daily bars (stop first when both touched)
function daily(plan, d) {
  const { entry, stop } = plan, t1 = plan.targets[0], R = Math.abs(entry - stop), buy = plan.side === 'BUY';
  if (buy ? d.l > entry : d.h < entry) return null;
  const fill = buy ? Math.min(entry, d.o) : Math.max(entry, d.o);
  if (buy ? fill <= stop : fill >= stop) return null;
  if (buy ? d.l <= stop : d.h >= stop) return { r: (buy ? stop - fill : fill - stop) / R, hit: 'SL' };
  if (buy ? d.h >= t1 : d.l <= t1) return { r: (buy ? t1 - fill : fill - t1) / R, hit: 'T1' };
  return { r: (buy ? d.c - fill : fill - d.c) / R, hit: 'close' };
}
// same plan on 5-minute candles, following the app's rules (as scan.mjs simulate5m)
function fiveMin(plan, bars, C) {
  const { entry, stop } = plan, t1 = plan.targets[0], R = Math.abs(entry - stop), buy = plan.side === 'BUY';
  const first = bars.filter((b) => b.m >= 555 && b.m < 570);
  if (!first.length) return undefined;
  const c15 = first[first.length - 1].c;
  if (buy ? c15 <= C.BC : c15 >= C.TC) return { r: 0, hit: 'unconfirmed' };
  const k = bars.findIndex((b) => b.m >= 570 && b.m < 690 && (buy ? b.l <= entry : b.h >= entry));
  if (k < 0) return { r: 0, hit: 'nofill' };
  const fill = buy ? Math.min(entry, bars[k].o) : Math.max(entry, bars[k].o);
  if (buy ? fill <= stop : fill >= stop) return { r: 0, hit: 'gap' };
  for (let j = k; j < bars.length && bars[j].m < 915; j++) {
    const b = bars[j];
    if (buy ? b.l <= stop : b.h >= stop) return { r: (buy ? stop - fill : fill - stop) / R, hit: 'SL' };
    if (buy ? b.h >= t1 : b.l <= t1) return { r: (buy ? t1 - fill : fill - t1) / R, hit: 'T1' };
  }
  const last = bars.filter((b) => b.m < 915).pop();
  return { r: (buy ? last.c - fill : fill - last.c) / R, hit: 'close' };
}

// ---------------------------------------------------------------- Upstox 5-minute candles (month at a time)
let KEYS = {};
const TOKEN = process.env.UPSTOX_TOKEN;
const upstoxNote = [];
if (TOKEN) {
  try {
    const r = await fetch('https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz');
    const all = JSON.parse(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString());
    KEYS = Object.fromEntries(all.filter((x) => x.segment === 'NSE_EQ').map((x) => [x.trading_symbol, x.instrument_key]));
  } catch (e) { upstoxNote.push(`keys: ${e.message}`); }
} else upstoxNote.push('UPSTOX_TOKEN not set');
async function m5History(sym, from, to) {
  const key = KEYS[sym]; if (!key || !TOKEN) return {};
  const out = {};
  for (let a = new Date(from); a <= new Date(to); a.setUTCMonth(a.getUTCMonth() + 1)) {
    const s = a.toISOString().slice(0, 10), e = new Date(Math.min(Date.parse(to), Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 0))).toISOString().slice(0, 10);
    let j = null;
    for (let tr = 0; tr < 3 && !j; tr++) {
      const r = await fetch(`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(key)}/minutes/5/${e}/${s}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${TOKEN}` } });
      if (r.status === 429) { await new Promise((z) => setTimeout(z, 1500)); continue; }
      if (!r.ok) { if (upstoxNote.length < 5) upstoxNote.push(`${sym} ${s}: HTTP ${r.status}`); break; }
      j = await r.json();
    }
    for (const c of j?.data?.candles || []) {
      const d = new Date(Date.parse(c[0]) + 19800000), day = d.toISOString().slice(0, 10);
      (out[day] ||= []).push({ m: d.getUTCHours() * 60 + d.getUTCMinutes(), o: c[1], h: c[2], l: c[3], c: c[4] });
    }
  }
  for (const k of Object.keys(out)) out[k].sort((x, y) => x.m - y.m);
  return out;
}

// ---------------------------------------------------------------- data
const nifty = await nseIndexHistory('Nifty 50', 5);
const niftyByDate = Object.fromEntries(nifty.map((b) => [b.date, b.c]));
const niftyUp = emaUp(nifty);
let vixByDate = null;
try { const vx = await nseIndexHistory('India VIX', 5); if (vx.length > 100) vixByDate = Object.fromEntries(vx.map((b) => [b.date, b.c])); } catch (e) { errors.push(`VIX ${e.message}`); }

const T = [];     // intraday trades: { sym, date, side, q, f, base, near, (m5) }
const S = { pullback: [], close: [], shallow: [] }; // swing trades by entry mode
const pending5m = []; // [sym, bars, trades in the 5-minute window]
let stocks = 0;
await pool(Object.entries(universe.stocks), 2, async ([sym]) => {
  const bars = await nseHistory(sym, CHUNKS, { adjust: true });
  if (bars.length < 400) { short.push(`${sym}:${bars.length}`); return; }
  const I = addIndicators(bars), P = pivots(bars), ev = ewmaVariance(bars);
  const start = Math.max(220, bars.length - 1 - DAYS), mine = [];
  for (let i = start; i < bars.length - 1; i++) {
    const vix = vixByDate?.[bars[i].date], up = niftyUp[bars[i].date] === true;
    let sc = intradayScoreV4(bars, I, i, { P, niftyByDate, vix });
    if (sc.dir > 0) { if (!(up && sc.quality >= 62)) continue; } else { sc = intradayScore(bars, I, i); if (sc.dir >= 0) continue; }
    const rng = fastRange(bars, I, i, ev);
    const plan = intradayPlanFrom(sc, rng, I.atr[i], bars[i].c, { prevHigh: bars[i].h });
    if (!plan || plan.entry == null) continue;
    const nearPlan = { ...plan, targets: [plan.side === 'BUY' ? plan.entry + Math.abs(plan.entry - plan.stop) : plan.entry - Math.abs(plan.entry - plan.stop)] };
    const d = bars[i + 1], base = daily(plan, d);
    if (!base) continue;
    const t = { sym, i, date: d.date, side: plan.side, q: sc.quality, f: metaFeatures(bars, I, i, sc, plan, { niftyUp: up, vix }), base, near: daily(nearPlan, d), plan, nearPlan, C: cpr(bars[i].h, bars[i].l, bars[i].c) };
    T.push(t); mine.push(t);
  }
  // swing: one position at a time per entry mode
  const sctx = prepareSwingContext(bars, nifty);
  for (const mode of Object.keys(S)) {
    let busy = -1;
    for (let i = Math.max(260, bars.length - 1 - DAYS); i < bars.length - 6; i++) {
      if (i <= busy) continue;
      const sc = swingScore(bars, I, i, { weekly: sctx.weekly, wEma: sctx.wEma, niftyByDate });
      if (sc.dir <= 0 || sc.quality < 55) continue;
      const plan = swingPlanFrom(sc, bars, I, i, {});
      if (plan.side !== 'BUY') continue;
      const breakout = plan.headline.startsWith('Breakout'), atr = I.atr[i], c = bars[i].c;
      let { entry, stop } = plan; let t1 = plan.targets[0];
      if (!breakout && mode !== 'pullback') {
        const ne = mode === 'close' ? c : Math.max(entry, c - 0.4 * atr), shift = ne - entry;
        entry = ne; stop += shift; t1 += shift;
      }
      const R = entry - stop;
      let k = i + 1, fill = null;
      for (; k <= Math.min(i + 5, bars.length - 1); k++) if (breakout ? bars[k].h >= entry : bars[k].l <= entry) { fill = breakout ? Math.max(entry, bars[k].o) : Math.min(entry, bars[k].o); break; }
      if (fill == null) { S[mode].push({ date: bars[i + 1].date, nofill: true }); continue; }
      if (fill <= stop) continue;
      let r = null, hit = 'time', j = k;
      for (; j <= Math.min(k + 15, bars.length - 1); j++) {
        if (bars[j].l <= stop) { r = (stop - fill) / R; hit = 'SL'; break; }
        if (bars[j].h >= t1) { r = (t1 - fill) / R; hit = 'T1'; break; }
      }
      if (r === null) { j = Math.min(k + 15, bars.length - 1); r = (bars[j].c - fill) / R; }
      S[mode].push({ date: bars[k].date, r, hit });
      busy = j;
    }
  }
  pending5m.push([sym, bars, mine]);
  stocks++;
});

const dates = [...new Set(T.map((t) => t.date))].sort();
const lock = dates[Math.max(0, dates.length - HOLDOUT)];
const devDates = dates.filter((d) => d < lock), mid = devDates[Math.floor(devDates.length / 2)];
const older = (t) => t.date < mid, newer = (t) => t.date >= mid && t.date < lock, locked = (t) => t.date >= lock;
const split = (tr, get) => ({ devOlder: stat(tr.filter(older), get), devNewer: stat(tr.filter(newer), get), locked: stat(tr.filter(locked), get) });
const out = { stocks, errors: errors.slice(0, 15), short, from: dates[0], mid, lockedFrom: lock, to: dates[dates.length - 1] };

// ---------------------------------------------------------------- 1. Target-1 filter
out.meta = {};
for (const side of ['BUY', 'SELL']) {
  const all = T.filter((t) => t.side === side);
  const fitOn = (rows) => metaFit(rows.map((t) => ({ f: t.f, y: t.base.hit === 'T1' ? 1 : 0 })));
  const m1 = fitOn(all.filter(older));
  for (const t of all) t.p = metaPredict(m1, t.f);
  // threshold: keep the top x% by probability on the NEWER half; choose x by avgR there (min 60 trades)
  const nw = all.filter(newer).sort((a, b) => b.p - a.p);
  let best = null;
  for (const keep of [0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.7]) {
    const n = Math.floor(nw.length * keep); if (n < 60) continue;
    const s = stat(nw.slice(0, n), (t) => t.base), thr = nw[n - 1].p;
    if (!best || s.avgR > best.s.avgR) best = { keep, thr, s };
  }
  const thr = best?.thr ?? 1;
  const pass = (t) => t.p >= thr;
  // final model on all development data (what the app would use), and its cut-off at the same keep share
  const m2 = fitOn(all.filter((t) => !locked(t)));
  const devP = all.filter((t) => !locked(t)).map((t) => metaPredict(m2, t.f)).sort((a, b) => b - a);
  const thr2 = best ? devP[Math.floor(devP.length * best.keep) - 1] : null;
  out.meta[side] = {
    chosenKeep: best?.keep, thrOlderModel: thr && +thr.toFixed(4),
    all: split(all, (t) => t.base), filtered: split(all.filter(pass), (t) => t.base),
    filteredNear: split(all.filter(pass), (t) => t.near),
    deciles: (() => { const lk = all.filter(locked).sort((a, b) => b.p - a.p), n = lk.length; return [0, 1, 2, 3, 4].map((q) => stat(lk.slice(Math.floor((q * n) / 5), Math.floor(((q + 1) * n) / 5)), (t) => t.base)); })(),
    model: { ...m2, threshold: thr2 && +thr2.toFixed(4), keep: best?.keep },
  };
  for (const t of all) t.pass = pass(t);
}
// ---------------------------------------------------------------- 3. tougher buys
const buys = T.filter((t) => t.side === 'BUY');
out.buyRules = {
  current: split(buys, (t) => t.base), q75: split(buys.filter((t) => t.q >= 75), (t) => t.base), q80: split(buys.filter((t) => t.q >= 80), (t) => t.base),
  filter: split(buys.filter((t) => t.pass), (t) => t.base), q75filter: split(buys.filter((t) => t.pass && t.q >= 75), (t) => t.base),
};
// ---------------------------------------------------------------- 4. swing entries
out.swing = Object.fromEntries(Object.entries(S).map(([k, tr]) => {
  const fills = tr.filter((t) => !t.nofill);
  return [k, { ...split(fills, (t) => t), fillRate: +((100 * fills.length) / (tr.length || 1)).toFixed(1), signals: tr.length }];
}));
// ---------------------------------------------------------------- 2. five-minute check of recent trades
const m5From = dates[Math.max(0, dates.length - M5_DAYS)];
let m5Count = 0;
if (TOKEN && Object.keys(KEYS).length) {
  await pool(pending5m.map((x, k) => k), 3, async (k) => {
    const [sym, , mine] = pending5m[k];
    const recent = mine.filter((t) => t.date >= m5From);
    if (!recent.length) return;
    const H = await m5History(sym, recent[0].date, recent[recent.length - 1].date);
    for (const t of recent) {
      const b5 = H[t.date]; if (!b5 || b5.length < 20) continue;
      t.m5 = fiveMin(t.plan, b5, t.C); t.m5near = fiveMin(t.nearPlan, b5, t.C); m5Count++;
    }
  });
}
const R5 = T.filter((t) => t.m5);
const why = (tr) => tr.reduce((a, t) => ((a[t.m5.hit] = (a[t.m5.hit] || 0) + 1), a), {});
const asWin = (o) => o && { r: o.r, hit: o.hit }; // unconfirmed / no-fill count as trades with r 0 (LOSS for WIN rate)
out.fiveMin = {
  from: m5From, trades: m5Count, note: upstoxNote,
  dailyView: { buys: stat(R5.filter((t) => t.side === 'BUY'), (t) => t.base), sells: stat(R5.filter((t) => t.side === 'SELL'), (t) => t.base) },
  m5: { buys: stat(R5.filter((t) => t.side === 'BUY'), (t) => asWin(t.m5)), sells: stat(R5.filter((t) => t.side === 'SELL'), (t) => asWin(t.m5)), reasons: why(R5) },
  m5near: { buys: stat(R5.filter((t) => t.side === 'BUY'), (t) => asWin(t.m5near)), sells: stat(R5.filter((t) => t.side === 'SELL'), (t) => asWin(t.m5near)) },
  m5filtered: { buys: stat(R5.filter((t) => t.side === 'BUY' && t.pass), (t) => asWin(t.m5)), sells: stat(R5.filter((t) => t.side === 'SELL' && t.pass), (t) => asWin(t.m5)) },
  m5filteredNear: { buys: stat(R5.filter((t) => t.side === 'BUY' && t.pass), (t) => asWin(t.m5near)), sells: stat(R5.filter((t) => t.side === 'SELL' && t.pass), (t) => asWin(t.m5near)) },
};
fs.writeFileSync('ab-result.json', JSON.stringify(out, null, 2));
log(JSON.stringify({ ...out, meta: Object.fromEntries(Object.entries(out.meta).map(([k, v]) => [k, { ...v, model: '…' }])) }, null, 1).slice(0, 6000));
