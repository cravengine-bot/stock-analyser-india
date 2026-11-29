// Morning scanner — runs on GitHub Actions every weekday before the market opens (~8:40 AM IST).
// Scores every Nifty 100 stock on technicals, backtested edge, news + catalysts, pre-market
// global cues, sector strength and market regime; ranks the best intraday and swing setups;
// analyses commodities; and records how the previous picks actually performed.
// Output: data/latest.json and data/history.json (published to the repo's `data` branch).

// Polite rate limiting for Yahoo: max 2 requests in flight, ≥350 ms apart, and exponential
// back-off (honouring Retry-After) whenever Yahoo answers 429 Too Many Requests.
const nativeFetch = globalThis.fetch;
let inFlight = 0, lastStart = 0;
const waitTurn = async () => {
  for (;;) {
    const gap = Date.now() - lastStart;
    if (inFlight < 2 && gap >= 350) { inFlight++; lastStart = Date.now(); return; }
    await new Promise((r) => setTimeout(r, Math.max(50, 350 - gap)));
  }
};
globalThis.fetch = async (url, opt = {}) => {
  if (!/yahoo\.com/.test(String(url))) return nativeFetch(url, opt);
  let delay = 2000;
  for (let attempt = 0; ; attempt++) {
    await waitTurn();
    let r;
    try { r = await nativeFetch(url, opt); } finally { inFlight--; }
    if (r.status !== 429 || attempt >= 5) return r;
    const ra = Number(r.headers.get('retry-after'));
    await new Promise((res) => setTimeout(res, ra > 0 ? ra * 1000 : delay));
    delay *= 2;
  }
};

import fs from 'node:fs';
import path from 'node:path';
import { fetchDaily, fetchIntraday, googleNews, splitSession, istNow } from '../src/engine/data.js';
import { addIndicators } from '../src/engine/indicators.js';
import { globalAnalysis, MARKETS, SECTOR_INDEX } from '../src/engine/global.js';
import { analyseNews, detectCatalysts } from '../src/engine/sentiment.js';
import { COMMODITIES, loadCommodity } from '../src/engine/commodities.js';
import { nseHistory } from '../src/engine/nse.js';
import {
  backtestIntraday, backtestSwing, ewmaVariance, fastRange, intradayPlanFrom, intradayScore,
  prepareSwingContext, swingPlanFrom, swingScore, tf15From5m,
} from '../src/engine/strategy.js';
import { supportResistance } from '../src/engine/indicators.js';
import NIFTY100 from './nifty100.json' with { type: 'json' };

const OUT = process.argv[2] || 'data';
const UNIVERSE = NIFTY100.stocks;
fs.mkdirSync(OUT, { recursive: true });
const clip = (x, a = -1, b = 1) => Math.max(a, Math.min(b, x));
const r2 = (x) => (x == null || !isFinite(x) ? null : Math.round(x * 100) / 100);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

let errCount = 0;
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let k = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (k < items.length) {
      const i = k++;
      try { out[i] = await fn(items[i], i); } catch (e) { out[i] = { error: e.message }; if (errCount++ < 8) log('!', String(items[i]).slice(0, 30), e.message); }
    }
  }));
  return out;
}

// Live quote for futures / Asian indices that are trading right now
async function liveChange(sym) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=15m`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const j = await r.json();
  const m = j.chart.result[0].meta;
  const prev = m.chartPreviousClose ?? m.previousClose;
  const closes = j.chart.result[0].indicators.quote[0].close.filter((x) => x != null);
  // previous session close for the change: last close of the prior trading date
  const ts = j.chart.result[0].timestamp;
  const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
  const lastDay = day(ts[ts.length - 1]);
  let prevClose = prev;
  for (let i = ts.length - 1; i >= 0; i--) if (day(ts[i]) !== lastDay && j.chart.result[0].indicators.quote[0].close[i] != null) { prevClose = j.chart.result[0].indicators.quote[0].close[i]; break; }
  const price = m.regularMarketPrice ?? closes[closes.length - 1];
  return { sym, price, changePct: (price / prevClose - 1) * 100, time: m.regularMarketTime };
}

// ---------------------------------------------------------------- 1. market context
async function marketContext() {
  log('Loading market context…');
  const syms = [...new Set([...MARKETS.map((m) => m.sym), ...Object.values(SECTOR_INDEX).map((s) => s[0])])];
  const daily = {};
  await pool(syms, 3, async (s) => { daily[s] = (await fetchDaily(s, '2y')).bars; });
  const pre = {};
  await pool(['ES=F', 'NQ=F', '^N225', '^KS11', '^HSI', 'INR=X', 'BZ=F'], 4, async (s) => { pre[s] = await liveChange(s); });

  const nifty = daily['^NSEI'];
  if (!nifty) throw new Error('Could not load Nifty data from Yahoo even after backing off — aborting scan');
  const n = nifty.length;
  const nc = nifty.map((b) => b.c);
  const ema = (a, p) => { const k = 2 / (p + 1); let e = a[0]; return a.map((x) => (e = x * k + e * (1 - k))); };
  const e20 = ema(nc, 20), e50 = ema(nc, 50);
  const regime = nc[n - 1] > e20[n - 1] && e20[n - 1] > e50[n - 1] ? 1 : nc[n - 1] < e20[n - 1] && e20[n - 1] < e50[n - 1] ? -1 : 0;
  const vix = (await fetchDaily('^INDIAVIX', '3mo').catch(() => null))?.bars;

  const sectors = Object.entries(SECTOR_INDEX).filter(([, [s]], i, arr) => arr.findIndex(([, [t]]) => t === s) === i).map(([sector, [sym, name]]) => {
    const b = daily[sym];
    if (!b || b.length < 60) return null;
    const c = b.map((x) => x.c), m = c.length, e = ema(c, 20);
    return { sector, sym, name, d1: (c[m - 1] / c[m - 2] - 1) * 100, d5: (c[m - 1] / c[m - 6] - 1) * 100, m1: (c[m - 1] / c[m - 22] - 1) * 100, trend: c[m - 1] > e[m - 1] ? 1 : -1 };
  }).filter(Boolean);
  const sectorScore = {};
  for (const s of sectors) sectorScore[s.sector] = clip(0.5 * s.trend + s.d5 / 6 + s.d1 / 4);
  for (const [sec, [sym]] of Object.entries(SECTOR_INDEX)) if (sectorScore[sec] === undefined) { const t = sectors.find((x) => x.sym === sym); if (t) sectorScore[sec] = sectorScore[t.sector]; }

  const globalRows = MARKETS.filter((m) => daily[m.sym]?.length > 2).map((m) => {
    const b = daily[m.sym], k = b.length;
    return { sym: m.sym, name: m.name, country: m.country, flag: m.flag, group: m.group, last: b[k - 1].c, date: b[k - 1].date, changePct: (b[k - 1].c / b[k - 2].c - 1) * 100 };
  });
  return { daily, pre, regime, nifty, vix: vix?.[vix.length - 1]?.c, sectors, sectorScore, globalRows };
}

// ---------------------------------------------------------------- 2. per-stock analysis
async function analyseStock(sym, sector, ctx) {
  const ysym = `${sym}.NS`;
  let all;
  try { all = (await fetchDaily(ysym, '3y')).bars; }
  catch (e) { all = await nseHistory(sym, 9); if (all.length) log('↳', sym, 'using NSE official history'); }
  if (all.length < 300) throw new Error('short history');
  const { completed: bars } = splitSession(all);
  const n = bars.length, i = n - 1;
  const I = addIndicators(bars);
  const intra5 = await fetchIntraday(ysym).catch(() => []);
  const tf15 = tf15From5m(intra5);
  const iSc = intradayScore(bars, I, i, { tf15 });
  const ev = ewmaVariance(bars);
  const rng = fastRange(bars, I, i, ev);
  const iPlan = intradayPlanFrom(iSc, rng, I.atr[i], bars[i].c);
  const btI = backtestIntraday(bars, I);

  const sctx = prepareSwingContext(bars, ctx.nifty);
  const secSym = SECTOR_INDEX[sector]?.[0];
  let sectorRs = null;
  const sb = ctx.daily[secSym];
  if (sb) {
    const m = Object.fromEntries(sb.map((b) => [b.date, b.c]));
    const d0 = bars[n - 64].date, d1 = bars[i].date;
    if (m[d0] && m[d1]) sectorRs = bars[i].c / bars[n - 64].c / (m[d1] / m[d0]) - 1;
  }
  const btS = backtestSwing(bars, I, sctx);

  // Global sensitivity of THIS stock (betas), using the shared market data
  const glob = await globalAnalysis(bars, sector, bars[i].date, ctx.daily);
  const beta = (s) => glob.rows.find((r) => r.sym === s)?.beta ?? 0;
  const pre = ctx.pre;
  const usFut = pre['ES=F']?.changePct ?? 0, asia = ((pre['^N225']?.changePct ?? 0) + (pre['^KS11']?.changePct ?? 0) + (pre['^HSI']?.changePct ?? 0)) / 3;
  const overnightGap = glob.cue ? glob.cue.gapPct : 0;
  const preMarketPct = overnightGap + 0.5 * beta('^GSPC') * usFut + 0.5 * beta('^N225') * asia;
  const avgGap = glob.cue?.avgAbsGapPct || 0.6;

  const vr = bars[i].v / (I.volSma20[i] || 1);
  const hi52 = Math.max(...bars.slice(-252).map((b) => b.h));
  return {
    sym, ysym, sector, bars, I, i, iSc, iPlan, btI, btS, sctx, sectorRs, glob, preMarketPct, avgGap, vr,
    price: bars[i].c, prevClose: bars[i - 1].c, d1: (bars[i].c / bars[i - 1].c - 1) * 100, fromHigh52: (bars[i].c / hi52 - 1) * 100,
    nseDate: bars[i].date,
  };
}

function compact(plan) {
  return plan && {
    side: plan.side, headline: plan.headline, entry: r2(plan.entry), entryZone: plan.entryZone?.map(r2), stop: r2(plan.stop),
    targets: (plan.targets || []).map(r2), rr: plan.rr == null ? null : r2(plan.rr), quality: r2(plan.quality), note: plan.note,
  };
}
const btCompact = (b) => b && { trades: b.trades, winRate: r2(b.winRate), avgR: r2(b.avgR), profitFactor: r2(b.profitFactor), t1HitRate: r2(b.t1HitRate) };

// ---------------------------------------------------------------- 3. outcomes of previous picks
async function evaluateHistory(history) {
  const today = istNow().toISOString().slice(0, 10);
  for (const day of history.days) {
    for (const p of day.intraday || []) {
      if (p.outcome || day.session >= today) continue;
      try {
        const ysym = p.ysym;
        const c5 = await fetchIntraday5d(ysym);
        const bars = c5.filter((b) => new Date(b.t * 1000 + 19800000).toISOString().slice(0, 10) === day.session);
        if (!bars.length) { if (daysBetween(day.session, today) > 6) p.outcome = { result: 'no data' }; continue; }
        p.outcome = simulateIntraday(p, bars);
      } catch (e) { /* retry tomorrow */ }
    }
    for (const p of day.swing || []) {
      if (p.outcome?.final) continue;
      try {
        const { bars } = await fetchDaily(p.ysym, '3mo');
        const after = bars.filter((b) => b.date >= day.session);
        p.outcome = simulateSwing(p, after);
      } catch (e) { /* retry */ }
    }
  }
}
const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5;
async function fetchIntraday5d(ysym) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ysym)}?range=5d&interval=5m`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const j = await r.json();
  const res = j.chart.result[0], q = res.indicators.quote[0];
  return res.timestamp.map((t, k) => ({ t, o: q.open[k], h: q.high[k], l: q.low[k], c: q.close[k] })).filter((b) => b.c != null);
}
function simulateIntraday(p, bars) {
  // 5-minute replay: fill at entry (after 9:30), then whichever of stop / T1 is touched first; same-bar → stop. Exit 15:15.
  const R = Math.abs(p.entry - p.stop);
  let filled = false, fill = null;
  for (const b of bars) {
    const hm = new Date(b.t * 1000 + 19800000).toISOString().slice(11, 16);
    if (hm < '09:30') continue;
    if (!filled) {
      if (hm > '11:30') break;
      if (p.side === 'BUY' ? b.l <= p.entry : b.h >= p.entry) {
        fill = p.side === 'BUY' ? Math.min(p.entry, b.o) : Math.max(p.entry, b.o);
        if (p.side === 'BUY' ? fill <= p.stop : fill >= p.stop) return { result: 'Skipped (gapped past stop)', r: 0 };
        filled = true;
      } else continue;
    }
    const hitStop = p.side === 'BUY' ? b.l <= p.stop : b.h >= p.stop;
    const hitT1 = p.side === 'BUY' ? b.h >= p.targets[0] : b.l <= p.targets[0];
    if (hitStop) return { result: 'Stop', r: r2((p.side === 'BUY' ? p.stop - fill : fill - p.stop) / R), fill: r2(fill) };
    if (hitT1) return { result: 'Target 1', r: r2((p.side === 'BUY' ? p.targets[0] - fill : fill - p.targets[0]) / R), fill: r2(fill) };
    if (hm >= '15:15') return { result: 'Closed 3:15', r: r2((p.side === 'BUY' ? b.c - fill : fill - b.c) / R), fill: r2(fill) };
  }
  if (!filled) return { result: 'Not filled', r: 0 };
  const last = bars[bars.length - 1];
  return { result: 'Closed', r: r2((p.side === 'BUY' ? last.c - fill : fill - last.c) / R), fill: r2(fill) };
}
function simulateSwing(p, bars) {
  const R = p.entry - p.stop;
  const breakout = p.headline?.startsWith('Breakout');
  let k = 0, fill = null;
  for (; k < Math.min(5, bars.length); k++) if (breakout ? bars[k].h >= p.entry : bars[k].l <= p.entry) { fill = breakout ? Math.max(p.entry, bars[k].o) : Math.min(p.entry, bars[k].o); break; }
  if (fill == null) return bars.length >= 5 ? { result: 'Not filled', r: 0, final: true } : { result: 'Waiting for entry', final: false };
  if (fill <= p.stop) return { result: 'Skipped (gapped past stop)', r: 0, final: true };
  for (let j = k; j < Math.min(k + 16, bars.length); j++) {
    if (bars[j].l <= p.stop) return { result: 'Stop', r: r2((p.stop - fill) / R), final: true, days: j - k };
    if (bars[j].h >= p.targets[0]) return { result: 'Target 1', r: r2((p.targets[0] - fill) / R), final: true, days: j - k };
  }
  const last = bars[Math.min(k + 15, bars.length - 1)];
  const done = bars.length - k > 15;
  return { result: done ? 'Time exit' : 'Open', r: r2((last.c - fill) / R), final: done, days: Math.min(15, bars.length - 1 - k) };
}
function trackRecord(history) {
  const stat = (arr) => {
    const done = arr.filter((p) => p.outcome && p.outcome.r != null && !['Not filled', 'no data', 'Waiting for entry', 'Open', 'Skipped (gapped past stop)'].includes(p.outcome.result));
    if (!done.length) return { trades: 0 };
    const wins = done.filter((p) => p.outcome.r > 0).length;
    return { trades: done.length, winRate: r2((100 * wins) / done.length), avgR: r2(done.reduce((s, p) => s + p.outcome.r, 0) / done.length), totalR: r2(done.reduce((s, p) => s + p.outcome.r, 0)) };
  };
  const last = history.days.slice(-30);
  return { intraday: stat(last.flatMap((d) => d.intraday || [])), swing: stat(last.flatMap((d) => d.swing || [])), sessions: last.length };
}

// ---------------------------------------------------------------- main
async function main() {
  const t0 = Date.now();
  const ctx = await marketContext();
  log('Context ready. Regime', ctx.regime, 'pre-market', JSON.stringify(Object.fromEntries(Object.entries(ctx.pre).map(([k, v]) => [k, r2(v.changePct)]))));

  const entries = Object.entries(UNIVERSE);
  const results = (await pool(entries, 3, async ([sym, sector]) => { const r = await analyseStock(sym, sector, ctx); log('✓', sym); return r; })).filter((r) => r && !r.error);
  log(`Analysed ${results.length}/${entries.length} stocks`);
  const session = (() => { const d = istNow(); const iso = d.toISOString().slice(0, 10); const wd = d.getUTCDay(); const mins = d.getUTCHours() * 60 + d.getUTCMinutes(); if (wd >= 1 && wd <= 5 && mins < 15 * 60 + 30) return iso; let x = new Date(iso + 'T00:00:00Z'); do x = new Date(x.getTime() + 864e5); while ([0, 6].includes(x.getUTCDay())); return x.toISOString().slice(0, 10); })();

  // News + catalysts for the 45 strongest technical candidates (intraday or swing)
  const prelim = results.map((r) => {
    const sw = swingScore(r.bars, r.I, r.i, { ...r.sctx, sectorRs: r.sectorRs });
    return { r, sw, pri: Math.max(r.iSc.dir ? r.iSc.quality : 0, sw.dir > 0 ? sw.quality : 0) };
  }).sort((a, b) => b.pri - a.pri);
  const newsFor = prelim.slice(0, 45);
  await pool(newsFor, 4, async ({ r }) => {
    const arts = await googleNews(`${r.sym} share`, 3).catch(() => []);
    await sleep(150);
    r.news = analyseNews(arts);
    r.catalysts = detectCatalysts(r.news.articles);
  });

  const regime = ctx.regime;
  const intradayPicks = [], swingPicks = [];
  for (const { r } of prelim) {
    const newsS = r.news ? clip(r.news.score * 2 + r.catalysts.score * 0.6) : 0;
    const sec = ctx.sectorScore[r.sector] ?? 0;
    // ---- intraday composite (technicals lead; other factors confirm or veto)
    const d = r.iSc.dir;
    if (d && r.btI.trades >= 20) {
      const edge = clip((r.btI.avgR || 0) / 0.3);
      const cue = clip(r.preMarketPct / Math.max(0.3, r.avgGap));
      const factors = {
        technical: r.iSc.quality / 100,
        backtestEdge: edge,
        newsCatalyst: d * newsS,
        preMarketCue: d * cue,
        sector: d * sec,
        marketRegime: d * regime,
        volume: r.vr > 1.5 ? 0.5 : 0,
      };
      const pickScore = 0.38 * factors.technical + 0.15 * factors.backtestEdge + 0.15 * factors.newsCatalyst + 0.12 * factors.preMarketCue + 0.1 * factors.sector + 0.07 * factors.marketRegime + 0.03 * factors.volume;
      const veto = (r.btI.avgR ?? 0) < -0.05 || factors.newsCatalyst < -0.4 || factors.preMarketCue < -0.7;
      if (!veto) {
        intradayPicks.push({
          sym: r.sym, ysym: r.ysym, sector: r.sector, price: r2(r.price), d1: r2(r.d1), pickScore: r2(pickScore * 100), factors: Object.fromEntries(Object.entries(factors).map(([k, v]) => [k, r2(v)])),
          ...compact(r.iPlan), preMarketPct: r2(r.preMarketPct), backtest: btCompact(r.btI),
          catalysts: r.catalysts?.list.slice(0, 2).map((c) => ({ type: c.type, dir: c.dir, title: c.title })) || [],
          why: r.iSc.checks.filter((c) => Math.sign(c.s) === d).sort((a, b) => b.w - a.w).slice(0, 4).map((c) => c.why),
        });
      }
    }
    // ---- swing composite (technical + sentiment)
    const sw = swingScore(r.bars, r.I, r.i, { ...r.sctx, sectorRs: r.sectorRs, news: r.news ? newsS : null, global: clip(r.preMarketPct / Math.max(0.3, r.avgGap)) });
    const sp = swingPlanFrom(sw, r.bars, r.I, r.i, supportResistance(r.bars, r.I.atr[r.i]));
    if (sp.side === 'BUY') {
      const edge = r.btS.trades >= 5 ? clip((r.btS.avgR || 0) / 0.4) : 0;
      const score = 0.55 * (sw.quality / 100) + 0.15 * edge + 0.15 * newsS + 0.1 * sec + 0.05 * regime;
      if (!(r.btS.trades >= 5 && r.btS.avgR < -0.1)) {
        swingPicks.push({
          sym: r.sym, ysym: r.ysym, sector: r.sector, price: r2(r.price), pickScore: r2(score * 100), ...compact(sp), tech: r2(sw.tech), sentiment: r2(sw.sentiment), backtest: btCompact(r.btS),
          catalysts: r.catalysts?.list.slice(0, 2).map((c) => ({ type: c.type, dir: c.dir, title: c.title })) || [],
          why: sw.checks.filter((c) => c.s > 0).sort((a, b) => b.w - a.w).slice(0, 4).map((c) => `${c.name}: ${c.why}`),
        });
      }
    }
  }
  intradayPicks.sort((a, b) => b.pickScore - a.pickScore);
  swingPicks.sort((a, b) => b.pickScore - a.pickScore);
  const longs = intradayPicks.filter((p) => p.side === 'BUY').slice(0, 6), shorts = intradayPicks.filter((p) => p.side === 'SELL').slice(0, 4);

  // Commodities
  log('Commodities…');
  const commodities = (await pool(Object.keys(COMMODITIES), 2, async (sym) => {
    const c = await loadCommodity(sym, '3y');
    const { completed: bars } = splitSession(c.bars);
    const I = addIndicators(bars), i = bars.length - 1;
    const sc = intradayScore(bars, I, i);
    const plan = intradayPlanFrom(sc, fastRange(bars, I, i, ewmaVariance(bars)), I.atr[i], bars[i].c);
    const sctx = prepareSwingContext(bars, null);
    const arts = await googleNews(COMMODITIES[sym].news, 2).catch(() => []);
    const news = analyseNews(arts);
    const sw = swingScore(bars, I, i, { ...sctx, news: news.articles.length ? clip(news.score * 2) : null });
    const sp = swingPlanFrom(sw, bars, I, i, supportResistance(bars, I.atr[i]));
    return {
      sym, name: COMMODITIES[sym].name, unit: COMMODITIES[sym].unit, icon: COMMODITIES[sym].icon, price: r2(c.price), usdPrice: r2(c.usdPrice), usdinr: r2(c.usdinr),
      d1: r2((bars[i].c / bars[i - 1].c - 1) * 100), intraday: compact(plan), swing: compact(sp), news: r2(news.score), backtest: btCompact(backtestIntraday(bars, I)),
    };
  })).filter((x) => x && !x.error);

  // Dashboard: Nifty 100 movers (last session), sector table, global table
  const movers = [...results].sort((a, b) => b.d1 - a.d1);
  const breadth = { up: results.filter((r) => r.d1 > 0).length, down: results.filter((r) => r.d1 < 0).length };
  let nseMood = null;
  try { const h = await nseHistory('RELIANCE', 1); nseMood = { nseReachable: h.length > 0 }; } catch { nseMood = { nseReachable: false }; }

  // Track record
  const histFile = path.join(OUT, 'history.json');
  const history = fs.existsSync(histFile) ? JSON.parse(fs.readFileSync(histFile, 'utf8')) : { days: [] };
  log('Evaluating previous picks…');
  await evaluateHistory(history);
  history.days = history.days.filter((d) => d.session !== session);
  history.days.push({
    session, generatedAt: new Date().toISOString(),
    intraday: [...longs, ...shorts].map((p) => ({ sym: p.sym, ysym: p.ysym, side: p.side, entry: p.entry, stop: p.stop, targets: p.targets, quality: p.quality, pickScore: p.pickScore })),
    swing: swingPicks.slice(0, 6).map((p) => ({ sym: p.sym, ysym: p.ysym, side: p.side, headline: p.headline, entry: p.entry, stop: p.stop, targets: p.targets, quality: p.quality })),
  });
  history.days = history.days.slice(-120);
  const record = trackRecord({ days: history.days.filter((d) => d.session < session) });

  const latest = {
    version: 1, generatedAt: new Date().toISOString(), session, runSeconds: Math.round((Date.now() - t0) / 1000), universe: 'Nifty 100', analysed: results.length,
    market: {
      regime, regimeLabel: regime > 0 ? 'Uptrend' : regime < 0 ? 'Downtrend' : 'Sideways', indiaVix: r2(ctx.vix), breadthNifty100: breadth,
      preMarket: Object.fromEntries(Object.entries(ctx.pre).map(([k, v]) => [k, { price: r2(v.price), changePct: r2(v.changePct) }])),
      global: ctx.globalRows.map((g) => ({ ...g, last: r2(g.last), changePct: r2(g.changePct) })),
      sectors: ctx.sectors.map((s) => ({ ...s, d1: r2(s.d1), d5: r2(s.d5), m1: r2(s.m1) })).sort((a, b) => b.d1 - a.d1),
      gainers: movers.slice(0, 5).map((r) => ({ sym: r.sym, price: r2(r.price), d1: r2(r.d1) })),
      losers: movers.slice(-5).reverse().map((r) => ({ sym: r.sym, price: r2(r.price), d1: r2(r.d1) })),
      nse: nseMood,
    },
    intraday: { longs, shorts },
    swing: swingPicks.slice(0, 6),
    commodities,
    trackRecord: record,
    recentDays: history.days.slice(-11, -1).reverse().map((d) => ({ session: d.session, intraday: d.intraday.map((p) => ({ sym: p.sym, side: p.side, result: p.outcome?.result, r: p.outcome?.r })), swing: d.swing.map((p) => ({ sym: p.sym, result: p.outcome?.result, r: p.outcome?.r })) })),
    method: 'Intraday ranking: technical setup quality 38%, backtested edge 15%, news & catalysts 15%, pre-market global cue 12%, sector strength 10%, market regime 7%, volume 3%. Swing: technical+sentiment quality 55%, backtested edge 15%, news 15%, sector 10%, regime 5%.',
    disclaimer: 'Rules-based technical setups for education and research. Not investment advice. Past results do not guarantee future performance.',
  };
  fs.writeFileSync(path.join(OUT, 'latest.json'), JSON.stringify(latest));
  fs.writeFileSync(histFile, JSON.stringify(history));
  log(`Done in ${latest.runSeconds}s — ${longs.length} longs, ${shorts.length} shorts, ${latest.swing.length} swing, ${commodities.length} commodities`);
}

main().catch((e) => { console.error(e); process.exit(1); });
