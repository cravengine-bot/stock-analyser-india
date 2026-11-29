// Morning scanner — runs on GitHub Actions every weekday before the market opens (~8:35 AM IST).
// Data: NSE's official market-data service (stocks, indices, breadth, VIX) + Google News.
// Scores every Nifty 100 stock on technical setup quality, backtested edge, news & catalysts,
// sector strength, market regime and volume. The phone adds the LIVE pre-market global cue
// (US futures, Asian markets) when the home page opens, using each stock's history shipped here.
// Output: data/latest.json and data/history.json (published to the repo's `data` branch).
import fs from 'node:fs';
import path from 'node:path';
import { googleNews, istNow } from '../src/engine/data.js';
import { addIndicators, supportResistance } from '../src/engine/indicators.js';
import { SECTOR_INDEX } from '../src/engine/global.js';
import { analyseNews, detectCatalysts } from '../src/engine/sentiment.js';
import { nseCorporateActions, nseHistory, nseIndexHistory, nseMarketMood } from '../src/engine/nse.js';
import {
  backtestIntraday, backtestSwing, ewmaVariance, fastRange, intradayPlanFrom, intradayScore,
  prepareSwingContext, swingPlanFrom, swingScore,
} from '../src/engine/strategy.js';
import NIFTY100 from './nifty100.json' with { type: 'json' };

const OUT = process.argv[2] || 'data';
const UNIVERSE = NIFTY100.stocks;
const NAMES = NIFTY100.names || {};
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
      try { out[i] = await fn(items[i], i); } catch (e) { out[i] = { error: e.message }; if (errCount++ < 10) log('!', String(items[i]).slice(0, 30), e.message); }
    }
  }));
  return out;
}

// Session the picks are for: today if before 15:30 IST on a weekday, else the next weekday
function sessionDate() {
  const d = istNow(), iso = d.toISOString().slice(0, 10), wd = d.getUTCDay(), mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (wd >= 1 && wd <= 5 && mins < 15 * 60 + 30) return iso;
  let x = new Date(iso + 'T00:00:00Z');
  do x = new Date(x.getTime() + 864e5); while ([0, 6].includes(x.getUTCDay()));
  return x.toISOString().slice(0, 10);
}
// Only use completed sessions (drop a bar dated on/after the target session)
const completedOnly = (bars, session) => bars.filter((b) => b.date < session);

const SECTOR_NSE = {
  '^CNXIT': 'Nifty IT', '^NSEBANK': 'Nifty Bank', '^CNXAUTO': 'Nifty Auto', '^CNXPHARMA': 'Nifty Pharma', '^CNXFMCG': 'Nifty FMCG',
  '^CNXMETAL': 'Nifty Metal', '^CNXENERGY': 'Nifty Energy', '^CNXREALTY': 'Nifty Realty', '^CNXINFRA': 'Nifty Infrastructure', '^CNXMEDIA': 'Nifty Media',
};

// ---------------------------------------------------------------- 1. market context
async function marketContext(session) {
  log('Loading market context from NSE…');
  const nifty = completedOnly(await nseIndexHistory('Nifty 50', 3), session);
  if (nifty.length < 300) throw new Error('Could not load Nifty 50 history from NSE');
  const ema = (a, p) => { const k = 2 / (p + 1); let e = a[0]; return a.map((x) => (e = x * k + e * (1 - k))); };
  const nc = nifty.map((b) => b.c), n = nc.length;
  const e20 = ema(nc, 20), e50 = ema(nc, 50);
  const regime = nc[n - 1] > e20[n - 1] && e20[n - 1] > e50[n - 1] ? 1 : nc[n - 1] < e20[n - 1] && e20[n - 1] < e50[n - 1] ? -1 : 0;

  const sectorBars = {};
  await pool(Object.entries(SECTOR_NSE), 3, async ([sym, name]) => { sectorBars[sym] = completedOnly(await nseIndexHistory(name, 1), session); });
  const sectors = Object.entries(SECTOR_NSE).map(([sym, name]) => {
    const b = sectorBars[sym];
    if (!b || b.length < 60) return null;
    const c = b.map((x) => x.c), m = c.length, e = ema(c, 20);
    return { sym, name, d1: (c[m - 1] / c[m - 2] - 1) * 100, d5: (c[m - 1] / c[m - 6] - 1) * 100, m1: (c[m - 1] / c[m - 22] - 1) * 100, trend: c[m - 1] > e[m - 1] ? 1 : -1 };
  }).filter(Boolean);
  const sectorScore = {};
  for (const [sector, [sym]] of Object.entries(SECTOR_INDEX)) {
    const s = sectors.find((x) => x.sym === sym);
    if (s) sectorScore[sector] = clip(0.5 * s.trend + s.d5 / 6 + s.d1 / 4);
  }
  let mood = null;
  try { mood = await nseMarketMood(); } catch (e) { log('! market mood', e.message); }
  return { nifty, regime, sectorBars, sectors, sectorScore, mood };
}

// ---------------------------------------------------------------- 2. per-stock analysis
async function analyseStock(sym, sector, ctx, session) {
  const bars = completedOnly(await nseHistory(sym, 9, { adjust: true }), session);
  if (bars.length < 300) throw new Error(`only ${bars.length} days of NSE history`);
  const n = bars.length, i = n - 1;
  const I = addIndicators(bars);
  const iSc = intradayScore(bars, I, i);
  const rng = fastRange(bars, I, i, ewmaVariance(bars));
  const iPlan = intradayPlanFrom(iSc, rng, I.atr[i], bars[i].c);
  const btI = backtestIntraday(bars, I);
  const sctx = prepareSwingContext(bars, ctx.nifty);
  const secSym = SECTOR_INDEX[sector]?.[0];
  let sectorRs = null;
  const sb = ctx.sectorBars[secSym];
  if (sb) {
    const m = Object.fromEntries(sb.map((b) => [b.date, b.c]));
    const d0 = bars[n - 64].date, d1 = bars[i].date;
    if (m[d0] && m[d1]) sectorRs = bars[i].c / bars[n - 64].c / (m[d1] / m[d0]) - 1;
  }
  const btS = backtestSwing(bars, I, sctx);
  const gaps = bars.slice(-250).map((b, k, a) => (k ? Math.abs(b.o / a[k - 1].c - 1) : 0)).slice(1);
  return {
    sym, ysym: `${sym}.NS`, sector, bars, I, i, iSc, iPlan, btI, btS, sctx, sectorRs,
    vr: bars[i].v / (I.volSma20[i] || 1), avgGapPct: (gaps.reduce((s, x) => s + x, 0) / gaps.length) * 100,
    price: bars[i].c, d1: (bars[i].c / bars[i - 1].c - 1) * 100, lastDate: bars[i].date,
  };
}

const compact = (plan) => plan && {
  side: plan.side, headline: plan.headline, entry: r2(plan.entry), entryZone: plan.entryZone?.map(r2), stop: r2(plan.stop),
  targets: (plan.targets || []).map(r2), rr: plan.rr == null ? null : r2(plan.rr), quality: r2(plan.quality), note: plan.note,
};
const btCompact = (b) => b && { trades: b.trades, winRate: r2(b.winRate), avgR: r2(b.avgR), profitFactor: r2(b.profitFactor), t1HitRate: r2(b.t1HitRate) };
// Recent history shipped to the phone so it can measure this stock's sensitivity to world markets
const historyFor = (bars) => ({ dates: bars.slice(-260).map((b) => b.date), closes: bars.slice(-260).map((b) => r2(b.c)), opens: bars.slice(-260).map((b) => r2(b.o)) });

// ---------------------------------------------------------------- 3. outcomes of previous picks (NSE daily bars)
async function evaluateHistory(history, session) {
  const cache = {};
  const barsFor = async (sym) => (cache[sym] ??= await nseHistory(sym, 1, { adjust: true }));
  for (const day of history.days) {
    if (day.session >= session) continue;
    for (const p of day.intraday || []) {
      if (p.outcome) continue;
      try {
        const b = (await barsFor(p.sym)).find((x) => x.date === day.session);
        if (!b) { if ((Date.parse(session) - Date.parse(day.session)) / 864e5 > 7) p.outcome = { result: 'no data' }; continue; }
        p.outcome = simulateDaily(p, b);
      } catch { /* retry tomorrow */ }
    }
    for (const p of day.swing || []) {
      if (p.outcome?.final) continue;
      try { p.outcome = simulateSwing(p, (await barsFor(p.sym)).filter((x) => x.date >= day.session)); } catch { /* retry */ }
    }
  }
}
// Daily-bar check: filled if the day traded through the entry; if stop and target were both touched, count the stop.
function simulateDaily(p, d) {
  const R = Math.abs(p.entry - p.stop), t1 = p.targets[0];
  if (p.side === 'BUY') {
    if (d.l > p.entry) return { result: 'Not filled', r: 0 };
    const fill = Math.min(p.entry, d.o);
    if (fill <= p.stop) return { result: 'Skipped (gapped past stop)', r: 0 };
    if (d.l <= p.stop) return { result: 'Stop', r: r2((p.stop - fill) / R) };
    if (d.h >= t1) return { result: 'Target 1', r: r2((t1 - fill) / R) };
    return { result: 'Closed', r: r2((d.c - fill) / R) };
  }
  if (d.h < p.entry) return { result: 'Not filled', r: 0 };
  const fill = Math.max(p.entry, d.o);
  if (fill >= p.stop) return { result: 'Skipped (gapped past stop)', r: 0 };
  if (d.h >= p.stop) return { result: 'Stop', r: r2((fill - p.stop) / R) };
  if (d.l <= t1) return { result: 'Target 1', r: r2((fill - t1) / R) };
  return { result: 'Closed', r: r2((fill - d.c) / R) };
}
function simulateSwing(p, bars) {
  const R = p.entry - p.stop, breakout = p.headline?.startsWith('Breakout');
  let k = 0, fill = null;
  for (; k < Math.min(5, bars.length); k++) if (breakout ? bars[k].h >= p.entry : bars[k].l <= p.entry) { fill = breakout ? Math.max(p.entry, bars[k].o) : Math.min(p.entry, bars[k].o); break; }
  if (fill == null) return bars.length >= 5 ? { result: 'Not filled', r: 0, final: true } : { result: 'Waiting for entry', final: false };
  if (fill <= p.stop) return { result: 'Skipped (gapped past stop)', r: 0, final: true };
  for (let j = k; j < Math.min(k + 16, bars.length); j++) {
    if (bars[j].l <= p.stop) return { result: 'Stop', r: r2((p.stop - fill) / R), final: true, days: j - k };
    if (bars[j].h >= p.targets[0]) return { result: 'Target 1', r: r2((p.targets[0] - fill) / R), final: true, days: j - k };
  }
  const last = bars[Math.min(k + 15, bars.length - 1)], done = bars.length - k > 15;
  return { result: done ? 'Time exit' : 'Open', r: r2((last.c - fill) / R), final: done, days: Math.min(15, bars.length - 1 - k) };
}
const NOT_TRADES = ['Not filled', 'no data', 'Waiting for entry', 'Open', 'Skipped (gapped past stop)'];
function trackRecord(days) {
  const stat = (arr) => {
    const done = arr.filter((p) => p.outcome && p.outcome.r != null && !NOT_TRADES.includes(p.outcome.result));
    if (!done.length) return { trades: 0 };
    const wins = done.filter((p) => p.outcome.r > 0).length;
    return { trades: done.length, winRate: r2((100 * wins) / done.length), avgR: r2(done.reduce((s, p) => s + p.outcome.r, 0) / done.length), totalR: r2(done.reduce((s, p) => s + p.outcome.r, 0)) };
  };
  const last = days.slice(-30);
  return { intraday: stat(last.flatMap((d) => d.intraday || [])), swing: stat(last.flatMap((d) => d.swing || [])), sessions: last.length, method: 'Checked against NSE daily candles; when a day touched both the stop and Target 1, it counts as a stop.' };
}

// ---------------------------------------------------------------- main
async function main() {
  const t0 = Date.now();
  const session = sessionDate();
  const ctx = await marketContext(session);
  log('Context ready. Session', session, 'regime', ctx.regime, 'sectors', ctx.sectors.length);

  const entries = Object.entries(UNIVERSE);
  const results = (await pool(entries, 3, async ([sym, sector]) => analyseStock(sym, sector, ctx, session))).filter((r) => r && !r.error);
  log(`Analysed ${results.length}/${entries.length} stocks`);
  if (results.length < 50) throw new Error('Too few stocks analysed — not publishing');

  // News + catalysts for the strongest technical candidates
  const prelim = results.map((r) => {
    const sw = swingScore(r.bars, r.I, r.i, { ...r.sctx, sectorRs: r.sectorRs });
    return { r, pri: Math.max(r.iSc.dir ? r.iSc.quality : 0, sw.dir > 0 ? sw.quality : 0) };
  }).sort((a, b) => b.pri - a.pri);
  const plusDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
  await pool(prelim.slice(0, 50), 3, async ({ r }) => {
    // News: search by company name and keep only headlines that actually mention the company
    const name = NAMES[r.sym] || r.sym;
    const key = name.toLowerCase().split(/[\s']/)[0];
    const arts = (await googleNews(`"${name}" shares`, 3).catch(() => [])).filter((a) => {
      const t = a.title.toLowerCase();
      return t.includes(key) || t.includes(r.sym.toLowerCase());
    });
    await sleep(200);
    r.news = analyseNews(arts);
    r.catalysts = detectCatalysts(r.news.articles);
    // Official NSE corporate actions in the next 3 weeks (split/bonus/rights change the price basis)
    try {
      const acts = await nseCorporateActions(r.sym, session, plusDays(session, 21));
      const txt = (a) => JSON.stringify(a).toLowerCase();
      const risky = acts.filter((a) => /split|bonus|rights|demerger|consolidation|scheme of arrangement/.test(txt(a)));
      r.corpAction = risky.length ? risky.map((a) => a.purpose || a.subject || a.action || txt(a).slice(0, 80)).join('; ') : null;
      r.corpActionDates = risky.map((a) => a.exDate || a.ex_date || a.exdate || a.recordDate || a.record_date).filter(Boolean);
    } catch { r.corpAction = null; }
  });

  const regime = ctx.regime, intradayPicks = [], swingPicks = [];
  for (const { r } of prelim) {
    const newsS = r.news ? clip(r.news.score * 2 + r.catalysts.score * 0.6) : 0;
    const sec = ctx.sectorScore[r.sector] ?? 0;
    const catalysts = r.catalysts?.list.slice(0, 2).map((c) => ({ type: c.type, dir: c.dir, title: c.title })) || [];
    // Intraday: technicals lead; other factors confirm or veto. (+12% live pre-market cue added on the phone.)
    const d = r.iSc.dir;
    if (d && r.btI.trades >= 20) {
      const factors = {
        technical: r.iSc.quality / 100, backtestEdge: clip((r.btI.avgR || 0) / 0.3), newsCatalyst: d * newsS,
        sector: d * sec, marketRegime: d * regime, volume: r.vr > 1.5 ? 0.5 : 0,
      };
      const base = 0.38 * factors.technical + 0.15 * factors.backtestEdge + 0.15 * factors.newsCatalyst + 0.1 * factors.sector + 0.07 * factors.marketRegime + 0.03 * factors.volume;
      const veto = (r.btI.avgR ?? 0) <= 0 || factors.newsCatalyst < -0.4 || !!r.corpAction;
      if (!veto) intradayPicks.push({
        sym: r.sym, ysym: r.ysym, sector: r.sector, price: r2(r.price), d1: r2(r.d1), dir: d, baseScore: r2(base * 100), pickScore: r2(base * 100),
        factors: Object.fromEntries(Object.entries(factors).map(([k, v]) => [k, r2(v)])), ...compact(r.iPlan), backtest: btCompact(r.btI), catalysts,
        avgGapPct: r2(r.avgGapPct), hist: historyFor(r.bars),
        why: r.iSc.checks.filter((c) => Math.sign(c.s) === d).sort((a, b) => b.w - a.w).slice(0, 4).map((c) => c.why),
      });
    }
    // Swing: technical + sentiment
    const sw = swingScore(r.bars, r.I, r.i, { ...r.sctx, sectorRs: r.sectorRs, news: r.news ? newsS : null });
    const sp = swingPlanFrom(sw, r.bars, r.I, r.i, supportResistance(r.bars, r.I.atr[r.i]));
    if (sp.side === 'BUY' && !(r.btS.trades >= 5 && r.btS.avgR <= 0) && !r.corpAction) {
      const edge = r.btS.trades >= 5 ? clip((r.btS.avgR || 0) / 0.4) : 0;
      const score = 0.55 * (sw.quality / 100) + 0.15 * edge + 0.15 * newsS + 0.1 * sec + 0.05 * regime;
      swingPicks.push({
        sym: r.sym, ysym: r.ysym, sector: r.sector, price: r2(r.price), pickScore: r2(score * 100), ...compact(sp), tech: r2(sw.tech), sentiment: r2(sw.sentiment),
        backtest: btCompact(r.btS), catalysts, why: sw.checks.filter((c) => c.s > 0).sort((a, b) => b.w - a.w).slice(0, 4).map((c) => `${c.name}: ${c.why}`),
      });
    }
  }
  intradayPicks.sort((a, b) => b.pickScore - a.pickScore);
  swingPicks.sort((a, b) => b.pickScore - a.pickScore);
  // Ship a wider pool (8 long / 6 short); the phone re-ranks with the live pre-market cue and shows the top ones.
  const longs = intradayPicks.filter((p) => p.side === 'BUY').slice(0, 8), shorts = intradayPicks.filter((p) => p.side === 'SELL').slice(0, 6);

  const movers = [...results].sort((a, b) => b.d1 - a.d1);
  const histFile = path.join(OUT, 'history.json');
  const history = fs.existsSync(histFile) ? JSON.parse(fs.readFileSync(histFile, 'utf8')) : { days: [] };
  log('Evaluating previous picks…');
  await evaluateHistory(history, session);
  history.days = history.days.filter((d) => d.session !== session);
  history.days.push({
    session, generatedAt: new Date().toISOString(),
    intraday: [...longs.slice(0, 6), ...shorts.slice(0, 4)].map((p) => ({ sym: p.sym, ysym: p.ysym, side: p.side, entry: p.entry, stop: p.stop, targets: p.targets, quality: p.quality, baseScore: p.baseScore })),
    swing: swingPicks.slice(0, 6).map((p) => ({ sym: p.sym, ysym: p.ysym, side: p.side, headline: p.headline, entry: p.entry, stop: p.stop, targets: p.targets, quality: p.quality })),
  });
  history.days = history.days.slice(-120);

  const latest = {
    version: 2, generatedAt: new Date().toISOString(), session, lastClose: results[0].lastDate, runSeconds: Math.round((Date.now() - t0) / 1000),
    universe: 'Nifty 100', analysed: results.length, source: 'NSE official market data (NSE MCP) + Google News',
    market: {
      regime, regimeLabel: regime > 0 ? 'Uptrend' : regime < 0 ? 'Downtrend' : 'Sideways', mood: ctx.mood,
      breadthNifty100: { up: results.filter((r) => r.d1 > 0).length, down: results.filter((r) => r.d1 < 0).length },
      sectors: ctx.sectors.map((s) => ({ ...s, d1: r2(s.d1), d5: r2(s.d5), m1: r2(s.m1) })).sort((a, b) => b.d1 - a.d1),
      gainers: movers.slice(0, 5).map((r) => ({ sym: r.sym, price: r2(r.price), d1: r2(r.d1) })),
      losers: movers.slice(-5).reverse().map((r) => ({ sym: r.sym, price: r2(r.price), d1: r2(r.d1) })),
    },
    intraday: { longs, shorts },
    swing: swingPicks.slice(0, 6),
    trackRecord: trackRecord(history.days.filter((d) => d.session < session)),
    recentDays: history.days.filter((d) => d.session < session).slice(-10).reverse().map((d) => ({
      session: d.session,
      intraday: d.intraday.map((p) => ({ sym: p.sym, side: p.side, result: p.outcome?.result, r: p.outcome?.r })),
      swing: d.swing.map((p) => ({ sym: p.sym, result: p.outcome?.result, r: p.outcome?.r })),
    })),
    method: 'Intraday ranking: technical setup quality 38%, backtested edge 15%, news & catalysts 15%, live pre-market global cue 12% (computed on your phone), sector strength 10%, market trend 7%, volume 3%. Swing: technical + sentiment quality 55%, backtested edge 15%, news 15%, sector 10%, market trend 5%.',
    excludedForCorporateActions: prelim.filter(({ r }) => r.corpAction).map(({ r }) => ({ sym: r.sym, action: r.corpAction, dates: r.corpActionDates })),
    disclaimer: 'Rules-based technical setups for education and research. Not investment advice. Past results do not guarantee future performance.',
  };
  fs.writeFileSync(path.join(OUT, 'latest.json'), JSON.stringify(latest));
  fs.writeFileSync(histFile, JSON.stringify(history));
  log(`Done in ${latest.runSeconds}s — ${longs.length} longs, ${shorts.length} shorts, ${latest.swing.length} swing`);
}

main().catch((e) => { console.error(e); process.exit(1); });
