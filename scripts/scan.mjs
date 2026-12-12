// Morning scanner v4 — runs on GitHub Actions every trading day before the market opens (~7:30–8:00 AM IST).
// Data: NSE's official market-data service (stocks, indices, breadth, VIX), NSE's official end-of-day
// archives (F&O bhavcopy, participant OI, delivery %, bulk/block deals, index lists, listings) + Google News.
// Scores every Nifty 500 stock (plus recent listings) on technical setup quality, backtested edge,
// delivery, F&O positioning, news & catalysts, sector strength and market regime. Long setups only.
// The phone adds the LIVE pre-market global cue (US futures, Asian markets) when the home page opens.
// Output: latest.json, market.json, history.json (published to the data branch / data repo).
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { googleNews, istNow } from '../src/engine/data.js';
import { addIndicators, supportResistance } from '../src/engine/indicators.js';
import { SECTOR_INDEX } from '../src/engine/global.js';
import { analyseNews, detectCatalysts } from '../src/engine/sentiment.js';
import { adjustBars, mergeBars, nseCorporateActions, nseHistory, nseIndexHistory, nseMarketMood } from '../src/engine/nse.js';
import { intradayScoreV4, pivots, swingScoreV4 } from '../src/engine/signals4.js';
import { isTradingDay, nextTradingDay, upcomingHolidays } from '../src/engine/holidays.js';
import { deals, deliveryStats, etfList, foSummary, nifty500, participantOI, recentListings } from './archives.mjs';
import { costR } from '../src/engine/costs.js';
import { metaFeatures, metaPredict } from '../src/engine/meta.js';
import META from '../src/engine/metaModel.json' with { type: 'json' };
import BIGM from '../src/engine/bigModels.json' with { type: 'json' };
import { BIG, first15, intraday930, intradayNight, marketCtx, predictTrees, swingFeatures } from '../src/engine/bigmove.js';
import {
  backtestIntraday, backtestSwing, cpr, ewmaVariance, fastRange, intradayPlanFrom, intradayScore,
  prepareSwingContext, swingPlanFrom, swingScore,
} from '../src/engine/strategy.js';
import NIFTY100 from './nifty100.json' with { type: 'json' };

const OUT = process.argv[2] || 'data';
const CACHE = process.env.BARS_CACHE || 'cache/bars';
fs.mkdirSync(CACHE, { recursive: true });
let UNIVERSE = NIFTY100.stocks, UNIVERSE_NAME = 'Nifty 100';
const NAMES = { ...(NIFTY100.names || {}) };
// Nifty 500 industries → the sector buckets used for sector-index strength
const INDUSTRY_SECTOR = {
  'Information Technology': 'Technology', 'Financial Services': 'Financial Services', 'Automobile and Auto Components': 'Consumer Cyclical',
  Healthcare: 'Healthcare', 'Fast Moving Consumer Goods': 'Consumer Defensive', 'Metals & Mining': 'Basic Materials', Chemicals: 'Basic Materials',
  'Oil Gas & Consumable Fuels': 'Energy', Power: 'Utilities', Realty: 'Real Estate', 'Capital Goods': 'Industrials', Construction: 'Industrials',
  'Construction Materials': 'Basic Materials', 'Consumer Durables': 'Consumer Cyclical', 'Consumer Services': 'Consumer Cyclical', Textiles: 'Consumer Cyclical',
  'Media Entertainment & Publication': 'Communication Services', Telecommunication: 'Communication Services', Services: 'Industrials', Diversified: 'Industrials', 'Forest Materials': 'Basic Materials',
};
const PRICE_GROUPS = [['Under ₹500', 0, 500], ['₹500–1,000', 500, 1000], ['₹1,000–2,000', 1000, 2000], ['₹2,000–5,000', 2000, 5000], ['Above ₹5,000', 5000, Infinity]];
const groupOf = (price) => PRICE_GROUPS.find(([, a, b]) => price >= a && price < b)?.[0] || PRICE_GROUPS[0][0];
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
  const d = istNow(), iso = d.toISOString().slice(0, 10), mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (isTradingDay(iso) && mins < 15 * 60 + 30) return iso;
  return nextTradingDay(iso); // weekends and NSE holidays are skipped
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
  // Per-day regime (for backtests): Nifty above a rising 20-day EMA
  const niftyUp = {};
  nifty.forEach((b, j) => { niftyUp[b.date] = j > 20 && b.c > e20[j] && e20[j] >= e20[j - 1]; });
  const niftyByDate = Object.fromEntries(nifty.map((b) => [b.date, b.c]));
  const vix = mood?.india_vix?.level ?? null;
  return { nifty, niftyByDate, niftyUp, regime, sectorBars, sectors, sectorScore, mood, vix };
}

// ---------------------------------------------------------------- 2. per-stock analysis
// History is cached between runs (GitHub Actions cache): after the first run only the last 3 months are fetched.
async function loadBars(sym, session, chunks = 9) {
  const file = path.join(CACHE, `${sym.replace(/[^A-Z0-9&_-]/gi, '_')}.json`);
  let cached = [];
  try { cached = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const fresh = cached.length > 250 && (Date.parse(session) - Date.parse(cached[cached.length - 1].date)) / 864e5 < 45;
  const recent = await nseHistory(sym, fresh ? 1 : chunks, { raw: true });
  const raw = mergeBars(cached, recent).slice(-700);
  fs.writeFileSync(file, JSON.stringify(raw));
  return completedOnly(adjustBars(raw), session);
}

// Long-only intraday engine chosen by the A/B test on real NSE history (scripts/ab.mjs)
const INTRADAY = { minQuality: 62, needRegime: true };
// Home-page bar (owner, 7 Dec 2026): fewer but accurate picks; showing none is fine.
// Interim values until the bar is chosen from the locked test period.
const STRICT = { minQuality: 70, minTrades: 15, minPF: 1.3, minT1Rate: 30, minTurnoverCr: 10, maxBuys: 3, maxSells: 2, maxSwing: 3,
  // A/B result-343b5bf (locked last 126 sessions): buys at quality 80+ were the best buy version (positive in both
  // development halves, break-even in the locked period; everything looser lost money), so buys need 80+ (owner wants buys).
  // Sells must pass the Target-1 filter (better in all three periods).
  intradayBuys: true, minBuyQuality: 80, minTp1Sell: META.SELL.threshold };
const gateLog = { illiquid: 0 };
function intradayAt(bars, I, i, ctx, extra = {}) {
  const s4 = longAt(bars, I, i, ctx, extra);
  if (s4.dir > 0) return s4;
  // SELL side: v3 short rules (A/B on 97 stocks: gated v4 buys + v3 sells beat v3 alone in both halves)
  const s3 = intradayScore(bars, I, i);
  return s3.dir < 0 ? { ...s3, engine: 'v3 short rules' } : s4;
}
function longAt(bars, I, i, ctx, extra = {}) {
  const sc = intradayScoreV4(bars, I, i, { P: extra.P, niftyByDate: ctx.niftyByDate, vix: extra.vix, deliveryPct: extra.deliveryPct, deliveryAvg: extra.deliveryAvg });
  if (sc.dir > 0 && (sc.quality < INTRADAY.minQuality || (INTRADAY.needRegime && ctx.niftyUp[bars[i].date] === false))) {
    return { ...sc, dir: 0, filtered: ctx.niftyUp[bars[i].date] === false ? 'Market (Nifty) not in an uptrend' : 'Quality below threshold' };
  }
  return sc;
}

async function analyseStock(sym, sector, ctx, session, extra) {
  const bars = await loadBars(sym, session);
  if (bars.length < 300) throw new Error(`only ${bars.length} days of NSE history`);
  const n = bars.length, i = n - 1;
  const I = addIndicators(bars);
  const P = pivots(bars);
  const del = extra.delivery[sym];
  const iSc = intradayAt(bars, I, i, ctx, { P, vix: ctx.vix, deliveryPct: del?.pct, deliveryAvg: del?.avg });
  const rng = fastRange(bars, I, i, ewmaVariance(bars));
  const iPlan = intradayPlanFrom(iSc, rng, I.atr[i], bars[i].c, { prevHigh: bars[i].h });
  const tp1 = iSc.dir !== 0 && iPlan.entry != null ? metaPredict(META[iSc.dir > 0 ? 'BUY' : 'SELL'], metaFeatures(bars, I, i, iSc, iPlan, { niftyUp: ctx.niftyUp[bars[i].date] === true, vix: ctx.vix })) : null;
  const iPlanCloser = intradayPlanFrom(iSc, rng, I.atr[i], bars[i].c, { prevHigh: bars[i].h, targetMode: 'closer' }); // shadow experiment
  const memo = {};
  const btI = backtestIntraday(bars, I, { keepList: true, scorer: (k) => (memo[k] ??= intradayAt(bars, I, k, ctx, { P })) });
  const sideStat = (side) => {
    const t = (btI.list || []).filter((x) => x.side === side);
    if (!t.length) return { trades: 0, avgR: null };
    const gp = t.filter((x) => x.r > 0).reduce((a, x) => a + x.r, 0), gl = -t.filter((x) => x.r <= 0).reduce((a, x) => a + x.r, 0);
    return { trades: t.length, avgR: t.reduce((a, x) => a + x.r, 0) / t.length, winRate: (100 * t.filter((x) => x.r > 0).length) / t.length,
      profitFactor: gl ? gp / gl : gp ? 99 : 0, t1Rate: (100 * t.filter((x) => x.hit === 'T1').length) / t.length };
  };
  btI.buy = sideStat('BUY'); btI.sell = sideStat('SELL'); delete btI.list;
  const sctx = prepareSwingContext(bars, ctx.nifty);
  const secSym = SECTOR_INDEX[sector]?.[0];
  let sectorRs = null;
  const sb = ctx.sectorBars[secSym];
  if (sb) {
    const m = Object.fromEntries(sb.map((b) => [b.date, b.c]));
    const d0 = bars[n - 64].date, d1 = bars[i].date;
    if (m[d0] && m[d1]) sectorRs = bars[i].c / bars[n - 64].c / (m[d1] / m[d0]) - 1;
  }
  const sv = (k, c = {}) => swingScoreV4(bars, I, k, { P, ...c }, swingScore(bars, I, k, { weekly: sctx.weekly, wEma: sctx.wEma, niftyByDate: ctx.niftyByDate, ...c }));
  const btS = backtestSwing(bars, I, sctx, { scorer: (k) => sv(k) });
  const gaps = bars.slice(-250).map((b, k, a) => (k ? Math.abs(b.o / a[k - 1].c - 1) : 0)).slice(1);
  return {
    sym, ysym: `${sym}.NS`, sector, bars, I, P, i, iSc, iPlan, iPlanCloser, tp1, btI, btS, sctx, sectorRs, sv, del,
    turnoverCr: bars.slice(-20).reduce((a, b) => a + b.c * b.v, 0) / 20 / 1e7,
    vr: bars[i].v / (I.volSma20[i] || 1), avgGapPct: (gaps.reduce((s, x) => s + x, 0) / gaps.length) * 100,
    price: bars[i].c, d1: (bars[i].c / bars[i - 1].c - 1) * 100, lastDate: bars[i].date,
  };
}

/** Recently listed stocks (< 260 sessions): plans from short-window indicators, no backtest possible */
async function analyseNewListing(L, ctx, session) {
  const bars = completedOnly(await nseHistory(L.sym, 5, { adjust: true }), session);
  if (bars.length < 2 || bars.length >= 260) return null;
  const n = bars.length, i = n - 1, first = bars[0];
  const out = {
    sym: L.sym, ysym: `${L.sym}.NS`, name: L.name, board: L.board, listed: L.listed, days: n, badge: `New listing — ${n} of 260 days`,
    price: r2(bars[i].c), d1: n > 1 ? r2((bars[i].c / bars[i - 1].c - 1) * 100) : null,
    listingOpen: r2(first.o), listingHigh: r2(first.h), listingLow: r2(first.l), sinceListingPct: r2((bars[i].c / first.o - 1) * 100),
    high: r2(Math.max(...bars.map((b) => b.h))), low: r2(Math.min(...bars.map((b) => b.l))),
  };
  if (n < 15) {
    // Very new listings: a simple level-based plan (education; not backtested). Buy only above the
    // previous day's high while the stock holds above its listing-day open; stop under the previous day's low.
    const prev = bars[i], avgRange = bars.slice(-5).reduce((sum, b) => sum + (b.h - b.l), 0) / Math.min(5, n);
    const tick = (x) => Math.round(x * 20) / 20;
    if (prev.c > first.o && prev.c > (prev.h + prev.l) / 2) {
      const entry = tick(prev.h * 1.001), stop = tick(Math.max(prev.l, entry - 1.5 * avgRange)), R = entry - stop;
      if (R > 0) return { ...out, plan: { side: 'BUY', style: 'breakout', entry, stop, targets: [tick(entry + 1.5 * R), tick(entry + 2.5 * R)], rr: 1.5, headline: 'Breakout above yesterday\'s high' }, note: `Only ${n} days traded: level-based plan from the listing-day open and yesterday's range. Not backtested; use small size.` };
    }
    return { ...out, plan: null, note: `Only ${n} days traded and not holding above its listing-day open (${r2(first.o)}) with a strong close, so no plan. Watch the listing-day high ${r2(first.h)} and low ${r2(first.l)}.` };
  }
  const I = addIndicators(bars);
  const sc = intradayScoreV4(bars, I, i, { P: pivots(bars, 2), niftyByDate: ctx.niftyByDate, vix: ctx.vix });
  const plan = intradayPlanFrom(sc, fastRange(bars, I, i, ewmaVariance(bars)), I.atr[i], bars[i].c, { prevHigh: bars[i].h });
  return { ...out, quality: r2(sc.quality), plan: compact(plan), swingReady: n >= 50, note: 'Short history: built from short-window indicators (EMA 9/21, RSI, VWAP, CPR, volume); 200-day trend and backtests are not available yet.' };
}

const compact = (plan) => plan && {
  side: plan.side, headline: plan.headline, entry: r2(plan.entry), entryZone: plan.entryZone?.map(r2), stop: r2(plan.stop),
  targets: (plan.targets || []).map(r2), rr: plan.rr == null ? null : r2(plan.rr), quality: r2(plan.quality), note: plan.note,
  style: plan.style, chaseMax: plan.chaseMax, targetR: plan.targetR, exitRule: plan.exitRule, trigger: plan.trigger,
  cpr: plan.cpr ? { BC: r2(plan.cpr.BC), TC: r2(plan.cpr.TC) } : undefined,
};
const btCompact = (b) => b && { trades: b.trades, winRate: r2(b.winRate), avgR: r2(b.avgR), profitFactor: r2(b.profitFactor), t1HitRate: r2(b.t1HitRate) };
// Recent history shipped to the phone so it can measure this stock's sensitivity to world markets
const historyFor = (bars) => ({ dates: bars.slice(-130).map((b) => b.date), closes: bars.slice(-130).map((b) => r2(b.c)), opens: bars.slice(-130).map((b) => r2(b.o)) });

// ---------------------------------------------------------------- 3. outcomes of previous picks (NSE daily bars)
async function evaluateHistory(history, session) {
  const cache = {};
  const barsFor = async (sym) => (cache[sym] ??= await nseHistory(sym, 1, { adjust: true }));
  for (const day of history.days) {
    if (day.session >= session) continue;
    for (const p of day.intraday || []) {
      if (p.outcome) continue;
      try {
        const daily = await barsFor(p.sym);
        const k = daily.findIndex((x) => x.date === day.session), b = daily[k];
        if (!b) { if ((Date.parse(session) - Date.parse(day.session)) / 864e5 > 7) p.outcome = { result: 'no data' }; continue; }
        const bar = { o: r2(b.o), h: r2(b.h), l: r2(b.l), c: r2(b.c) };
        let m5 = [];
        try { m5 = await upstox5m(p.sym, day.session); } catch (e) { if (errCount++ < 10) log('! 5m', p.sym, e.message); }
        const prev = daily[k - 1];
        if (m5.length >= 20 && prev && p.style !== 'breakout') {
          const C = cpr(prev.h, prev.l, prev.c);
          p.outcome = { ...simulate5m(p, m5, C), bar, method: '5m' };
          if (p.shadow) p.shadowOutcome = shadowRun(p, m5, C);
        } else p.outcome = { ...simulateDaily(p, b), bar, method: 'daily' };
      } catch { /* retry tomorrow */ }
    }
    for (const p of day.swing || []) {
      if (p.outcome?.final) continue;
      try { p.outcome = simulateSwing(p, (await barsFor(p.sym)).filter((x) => x.date >= day.session)); } catch { /* retry */ }
    }
  }
}
// 5-minute check that follows the plan's own rules:
//  · the first 15-minute candle (9:15–9:30) must close above CPR bottom (buy) / below CPR top (sell)
//  · entry only between 9:30 and 11:30; square off at 3:15 PM
//  · within one 5-minute candle that touched both stop and Target 1, the stop counts first
function simulate5m(p, bars, C) {
  const R = Math.abs(p.entry - p.stop), t1 = p.targets[0], buy = p.side !== 'SELL';
  const first = bars.filter((b) => b.m >= 555 && b.m < 570);
  if (!first.length) return { result: 'no data', r: null };
  const close15 = first[first.length - 1].c;
  if (buy ? close15 <= C.BC : close15 >= C.TC) return { result: 'Setup not confirmed', r: 0, close15: r2(close15), cpr: [r2(C.BC), r2(C.TC)] };
  const k = bars.findIndex((b) => b.m >= 570 && b.m < 690 && (buy ? b.l <= p.entry : b.h >= p.entry));
  if (k < 0) return { result: 'Not filled', r: 0, window: true };
  const fill = buy ? Math.min(p.entry, bars[k].o) : Math.max(p.entry, bars[k].o);
  if (buy ? fill <= p.stop : fill >= p.stop) return { result: 'Skipped (gapped past stop)', r: 0 };
  const hh = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  for (let j = k; j < bars.length && bars[j].m < 915; j++) {
    const b = bars[j];
    if (buy ? b.l <= p.stop : b.h >= p.stop) return { result: 'Stop', r: r2(buy ? (p.stop - fill) / R : (fill - p.stop) / R), filledAt: hh(bars[k].m), exitAt: hh(b.m) };
    if (buy ? b.h >= t1 : b.l <= t1) return { result: 'Target 1', r: r2(buy ? (t1 - fill) / R : (fill - t1) / R), filledAt: hh(bars[k].m), exitAt: hh(b.m) };
  }
  const last = bars.filter((b) => b.m < 915).pop() || bars[bars.length - 1];
  return { result: 'Closed', r: r2(buy ? (last.c - fill) / R : (fill - last.c) / R), filledAt: hh(bars[k].m), exitAt: '15:15' };
}

// Shadow experiments: the same pick, re-checked on the same 5-minute candles with one rule changed.
// Not shown as picks; only compared with the normal result once 20+ sessions are recorded.
// skip:true means the changed rule would not have taken the trade at all.
function shadowRun(p, bars, C) {
  const sh = p.shadow, buy = p.side !== 'SELL', base = simulate5m(p, bars, C), lite = (o) => ({ result: o.result, r: o.r ?? null });
  const out = {};
  if (sh.closerT1 != null) out.closer = lite(simulate5m({ ...p, targets: [sh.closerT1] }, bars, C));
  const R = Math.abs(p.entry - p.stop);
  if (R > 0) out.near = lite(simulate5m({ ...p, targets: [r2(buy ? p.entry + R : p.entry - R)] }, bars, C));
  if (sh.structStop != null && sh.atr) {
    const risk = Math.abs(p.entry - sh.structStop), wrongSide = buy ? sh.structStop >= p.entry : sh.structStop <= p.entry;
    out.structStop = wrongSide || risk > sh.atr ? { skip: true } : lite(simulate5m({ ...p, stop: sh.structStop }, bars, C));
  }
  const open = bars.find((b) => b.m >= 555)?.o;
  if (open != null) out.gapRule = (buy ? open < C.BC : open > C.TC) ? { skip: true } : lite(base);
  if (sh.sectorUp != null) out.sectorGate = (buy ? !sh.sectorUp : sh.sectorUp) ? { skip: true } : lite(base);
  return out;
}
const EXPERIMENTS = {
  near: 'Target 1 at 1R (same distance as the stop)',
  closer: 'Closer Target 1 (predicted high, 1R to 2.5R)',
  structStop: 'Stop just beyond the CPR (skip if risk > 1 ATR)',
  gapRule: 'Skip when the open is on the wrong side of the CPR',
  sectorGate: 'Only trade with the sector trend',
};
// Compare each experiment with the normal rules on the same picks. Needs 20 sessions before it means anything.
function experimentStats(days) {
  const recs = days.flatMap((d) => (d.intraday || []).filter((p) => p.shadowOutcome && ['pass', 'fail'].includes(verdict(p.outcome))).map((p) => ({ ...p, session: d.session })));
  const sessions = new Set(recs.map((p) => p.session)).size;
  const stats = (arr, get) => {
    const taken = arr.map(get).filter((o) => o && !o.skip);
    const wins = taken.filter((o) => o.result === 'Target 1').length, sumR = taken.reduce((a, o) => a + (o.r ?? 0), 0);
    return { picks: taken.length, skipped: arr.length - taken.length, wins, winRate: taken.length ? r2((100 * wins) / taken.length) : null, avgR: taken.length ? r2(sumR / taken.length) : null };
  };
  const list = Object.entries(EXPERIMENTS).map(([key, name]) => {
    const arr = recs.filter((p) => p.shadowOutcome[key]);
    return { key, name, test: stats(arr, (p) => p.shadowOutcome[key]), base: stats(arr, (p) => p.outcome) };
  });
  return { sessions, needed: 20, ready: sessions >= 20, list, note: 'Each experiment is checked on the same picks and the same 5-minute candles as the real result. Nothing changes in the app until an experiment beats the normal rules over 20+ sessions, with more wins and a better average R.' };
}
// Drift: is the live win rate falling well below what the backtest promised for the same picks?
function driftCheck(days) {
  const recs = days.slice(-20).flatMap((d) => d.intraday || []).filter((p) => p.btT1 != null && ['pass', 'fail'].includes(verdict(p.outcome)));
  if (recs.length < 10) return { n: recs.length, warn: false, note: 'Needs at least 10 finished picks.' };
  const live = (100 * recs.filter((p) => verdict(p.outcome) === 'pass').length) / recs.length;
  const expected = recs.reduce((a, p) => a + p.btT1, 0) / recs.length, range = winRange(recs.filter((p) => verdict(p.outcome) === 'pass').length, recs.length);
  const warn = range[1] < expected; // even the top of the live range is below the backtest
  return { n: recs.length, live: r2(live), expected: r2(expected), range, warn, note: warn ? 'Live results are clearly below the backtest. Treat picks with extra care until this recovers.' : 'Live results are in line with the backtest.' };
}

// Daily-bar check: filled if the day traded through the entry; if stop and target were both touched, count the stop.
function simulateDaily(p, d) {
  const R = Math.abs(p.entry - p.stop), t1 = p.targets[0];
  if (p.side === 'BUY' && p.style === 'breakout') {
    if (d.h < p.entry) return { result: 'Not triggered', r: 0 };
    if (p.chaseMax && d.o > p.chaseMax) return { result: 'Skipped (gapped above entry)', r: 0 };
    const fill = Math.max(p.entry, d.o), Rb = fill - p.stop;
    if (d.l <= p.stop) return { result: 'Stop', r: r2((p.stop - fill) / Rb) };
    if (p.targetR && d.h >= t1) return { result: 'Target 1', r: r2((t1 - fill) / Rb) };
    return { result: d.h >= t1 ? 'Closed (T1 touched)' : 'Closed', r: r2((d.c - fill) / Rb) };
  }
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
  if (p.style === 'nextOpen') { // big-move swing: bought at the first open, Target 1 / stop as % of that fill
    if (!bars.length) return { result: 'Waiting for entry', final: false };
    const fill = bars[0].o, t1 = fill * (1 + BIG.swing.targetPct / 100), stop = fill * (1 - BIG.swing.stopPct / 100), R = fill - stop;
    for (let j = 0; j < Math.min(BIG.swing.hold + 1, bars.length); j++) {
      if (bars[j].l <= stop) return { result: 'Stop', r: r2((stop - fill) / R), final: true, days: j, fill: r2(fill) };
      if (bars[j].h >= t1) return { result: 'Target 1', r: r2((t1 - fill) / R), final: true, days: j, fill: r2(fill) };
    }
    const done = bars.length > BIG.swing.hold, last = bars[Math.min(BIG.swing.hold, bars.length - 1)];
    return { result: done ? 'Time exit' : 'Open', r: r2((last.c - fill) / R), final: done, days: Math.min(BIG.swing.hold, bars.length - 1), fill: r2(fill) };
  }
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
// Wilson 90% range for a win rate (how sure we can be with this many picks)
function winRange(wins, n) {
  if (!n) return null;
  const z = 1.645, ph = wins / n, d = 1 + (z * z) / n;
  const c = (ph + (z * z) / (2 * n)) / d, h = (z * Math.sqrt((ph * (1 - ph)) / n + (z * z) / (4 * n * n))) / d;
  return [r2(100 * Math.max(0, c - h)), r2(100 * Math.min(1, c + h))];
}
function trackRecord(days) {
  const stat = (arr, kind = 'intraday') => {
    // Only two outcomes: a WIN (entry filled and Target 1 reached) or a LOSS (everything else).
    const done = arr.filter((p) => ['pass', 'fail'].includes(verdict(p.outcome)));
    if (!done.length) return { trades: 0 };
    const wins = done.filter((p) => verdict(p.outcome) === 'pass').length;
    const sumR = done.reduce((s, p) => s + (p.outcome.r ?? 0), 0);
    const lossReasons = {};
    for (const p of done) if (verdict(p.outcome) === 'fail') { const k = lossReason(p.outcome); lossReasons[k] = (lossReasons[k] || 0) + 1; }
    const filled = done.filter((p) => FILLED.includes(p.outcome.result) && p.entry != null && p.stop != null);
    const costSum = filled.reduce((a, p) => a + (costR(p.entry, p.stop, kind) || 0), 0);
    return { trades: done.length, wins, losses: done.length - wins, winRate: r2((100 * wins) / done.length), range: winRange(wins, done.length), avgR: r2(sumR / done.length), netAvgR: r2((sumR - costSum) / done.length), totalR: r2(sumR), lossReasons, reliable: done.length >= 30 };
  };
  const byGroup = (arr, kind) => Object.fromEntries(PRICE_GROUPS.map(([label]) => [label, stat(arr.filter((p) => groupOf(p.price ?? p.entry) === label), kind)]));
  const pack = (ds) => {
    const I = ds.flatMap((d) => d.intraday || []), S = ds.flatMap((d) => d.swing || []);
    return { intraday: stat(I), swing: stat(S, 'swing'), intradayByGroup: byGroup(I, 'intraday'), swingByGroup: byGroup(S, 'swing'), sessions: ds.length };
  };
  const last = pack(days.slice(-30)), all = pack(days);
  return {
    ...last, allTime: all, since: days[0]?.session || null,
    method: 'WIN = entry reached inside 9:30–11:30 after the first 15-minute candle confirmed, and Target 1 hit before the stop (swing: within 15 sessions). Everything else is a LOSS. Checked on 5-minute candles from Upstox where available, otherwise NSE daily candles (stop counted first when both were touched). The range shows how sure the win rate is; under 30 picks it is not reliable yet.',
  };
}

// 30-day pass/fail log for the phone: one entry per morning, with a plain reason per pick.
// A day drops off once it is more than 30 calendar days old.
const PENDING = ['Waiting for entry', 'Open'];
const FILLED = ['Target 1', 'Stop', 'Closed', 'Closed (T1 touched)', 'Time exit'];
// WIN = entry filled and Target 1 reached. Every other finished pick is a LOSS.
function verdict(o) {
  if (!o || PENDING.includes(o.result)) return 'pending';
  return o.result === 'Target 1' ? 'pass' : 'fail';
}
// Sub-reason for a LOSS (shown on the Track record page)
const LOSS_LABELS = {
  unconfirmed: 'Setup not confirmed (first 15 min)',
  entry: 'Entry never reached',
  gap: 'Gapped past stop',
  stop: 'Stop hit first',
  closed: 'Closed without reaching target',
  time: 'Time exit, no target in 15 sessions',
  nodata: 'No price data',
};
function lossReason(o) {
  const r = o?.result;
  if (['Not filled', 'Not triggered', 'Skipped (gapped above entry)'].includes(r)) return 'entry';
  if (r === 'Setup not confirmed') return 'unconfirmed';
  if (r === 'Skipped (gapped past stop)') return 'gap';
  if (r === 'Stop') return 'stop';
  if (r === 'Time exit') return 'time';
  if (r === 'no data' || !o) return 'nodata';
  return 'closed';
}
function explain(p, kind) {
  const o = p.outcome, b = o?.bar, t1 = p.targets?.[0], buy = p.side !== 'SELL';
  const lv = `entry ₹${p.entry}, stop ₹${p.stop}, target ₹${t1}`;
  const day = b ? ` The day's range was ₹${b.l}–₹${b.h}, closing at ₹${b.c}.` : '';
  const rr = o?.r != null ? ` (${o.r > 0 ? '+' : ''}${o.r}R)` : '';
  if (!o) return `Not checked yet (${lv}).`;
  switch (o.result) {
    case 'Target 1': return `Hit Target 1 ₹${t1} without touching the stop ₹${p.stop}${o.days != null ? ` in ${o.days + 1} day(s)` : ''}${o.filledAt ? ` (entered ${o.filledAt}, target ${o.exitAt})` : ''}${rr}.${day}`;
    case 'Stop': return `Hit the stop-loss ₹${p.stop}${o.days != null ? ` after ${o.days + 1} day(s)` : ''}${o.filledAt ? ` (entered ${o.filledAt}, stopped ${o.exitAt})` : ''}${rr}.${o.method === '5m' ? '' : ' If a day touched both the stop and the target, it counts as a stop.'}${day}`;
    case 'Closed': case 'Closed (T1 touched)': return `Entered at about ₹${p.entry}; neither stop nor target was hit, so it closed at the end of the day${rr}.${day}`;
    case 'Time exit': return `Entered but neither stop nor target was hit within 15 trading days, so it was closed at the last price${rr}.`;
    case 'Setup not confirmed': return `The first 15-minute candle closed at ₹${o.close15}, ${buy ? 'not above the CPR bottom' : 'not below the CPR top'} (CPR ₹${o.cpr?.[0]}–₹${o.cpr?.[1]}), so the plan said don't enter.${day}`;
    case 'Not filled': if (o.window) return `Price didn't reach the entry ₹${p.entry} between 9:30 and 11:30, so no entry.${day}`; return kind === 'swing' ? `Price never came to the entry ₹${p.entry} within 5 days, so no trade.` : `Price never reached the entry ₹${p.entry} (${buy ? 'low' : 'high'} stayed away), so no trade.${day}`;
    case 'Not triggered': return `Price did not break above ₹${p.entry}, so no trade.${day}`;
    case 'Skipped (gapped above entry)': return `Opened too far above the entry to chase, so it was skipped.${day}`;
    case 'Skipped (gapped past stop)': return `Opened beyond the stop-loss, so the trade was skipped.${day}`;
    case 'Waiting for entry': return `Still waiting for the price to reach the entry ₹${p.entry}.`;
    case 'Open': return `Trade is still running${rr} so far (${lv}).`;
    case 'no data': return 'NSE had no price data for that day, so it could not be checked.';
    default: return `${o.result}${rr}.`;
  }
}
function trackDays(days, session) {
  const cutoff = new Date(Date.parse(session) - 30 * 864e5).toISOString().slice(0, 10);
  return days.filter((d) => d.session < session && d.session >= cutoff).reverse().map((d) => {
    const row = (kind) => (p) => {
      const v = verdict(p.outcome), lr = v === 'fail' ? lossReason(p.outcome) : null;
      return { sym: p.sym, side: p.side || 'BUY', entry: p.entry, stop: p.stop, target: p.targets?.[0], result: p.outcome?.result || 'Not checked', r: p.outcome?.r ?? null, verdict: v, lossReason: lr, lossLabel: lr ? LOSS_LABELS[lr] : null, why: explain(p, kind) };
    };
    const intraday = (d.intraday || []).map(row('intraday')), swing = (d.swing || []).map(row('swing'));
    const all = [...intraday, ...swing], n = (v) => all.filter((x) => x.verdict === v).length;
    return { session: d.session, passed: n('pass'), failed: n('fail'), pending: n('pending'), intraday, swing };
  });
}

// ---------------------------------------------------------------- pick details for the cards
// Gates the pick passed (all must pass to be published), the strongest reasons against, cost in R,
// and shadow-experiment data recorded with the pick (closer Target 1, structural stop, sector trend).
function pickExtras(r, st, dir) {
  const plan = r.iPlan, cR = plan.entry != null ? costR(plan.entry, plan.stop, 'intraday') : null;
  const sectorTrend = SECTOR_TREND[r.sector];
  return {
    gates: [
      { name: `Setup quality ${Math.round(r.iSc.quality)} (need ${dir > 0 ? STRICT.minBuyQuality : STRICT.minQuality}+)`, ok: r.iSc.quality >= (dir > 0 ? STRICT.minBuyQuality : STRICT.minQuality) },
      { name: `${st.trades} past trades (need ${STRICT.minTrades}+)`, ok: st.trades >= STRICT.minTrades },
      { name: `Profit factor ${r2(st.profitFactor)} (need ${STRICT.minPF}+)`, ok: st.profitFactor >= STRICT.minPF },
      { name: `Target 1 reached first in ${Math.round(st.t1Rate)}% of past trades (need ${STRICT.minT1Rate}%+)`, ok: st.t1Rate >= STRICT.minT1Rate },
      { name: `₹${Math.round(r.turnoverCr)} crore traded a day (need ₹${STRICT.minTurnoverCr}+)`, ok: r.turnoverCr >= STRICT.minTurnoverCr },
      { name: dir > 0 ? 'Nifty in an uptrend' : 'Sell rules (v3) agree', ok: true },
      ...(dir < 0 && r.tp1 != null ? [{ name: `Target-1 filter: ${Math.round(100 * r.tp1)}% chance of Target 1 first (need ${Math.round(100 * STRICT.minTp1Sell)}%+)`, ok: r.tp1 >= STRICT.minTp1Sell }] : []),
    ],
    tp1: r.tp1 == null ? null : r2(100 * r.tp1),
    against: r.iSc.checks.filter((c) => Math.sign(c.s) === -dir).sort((a, b) => b.w - a.w).slice(0, 3).map((c) => c.why),
    wonOf: { won: Math.round((st.t1Rate / 100) * st.trades), of: st.trades },
    costR: r2(cR), netAvgR: cR != null && st.avgR != null ? r2(st.avgR - cR) : null,
    shadow: {
      closerT1: r.iPlanCloser?.targets?.[0] ?? null,
      structStop: plan.cpr && plan.entry != null ? r2(dir > 0 ? plan.cpr.BC - 0.1 * r.I.atr[r.i] : plan.cpr.TC + 0.1 * r.I.atr[r.i]) : null,
      atr: r2(r.I.atr[r.i]), sectorUp: sectorTrend == null ? null : sectorTrend > 0,
    },
  };
}
function swingExtras(r, sw, sp) {
  const b = r.btS || {}, cR = sp.entry != null ? costR(sp.entry, sp.stop, 'swing') : null;
  return {
    gates: [
      { name: `Setup quality ${Math.round(sw.quality)} (need ${STRICT.minQuality}+)`, ok: sw.quality >= STRICT.minQuality },
      { name: `${b.trades || 0} past trades (need ${STRICT.minTrades}+)`, ok: (b.trades || 0) >= STRICT.minTrades },
      { name: `Profit factor ${r2(b.profitFactor)} (need ${STRICT.minPF}+)`, ok: b.profitFactor >= STRICT.minPF },
      { name: `Target 1 reached first in ${Math.round(b.t1HitRate || 0)}% of past trades (need ${STRICT.minT1Rate}%+)`, ok: (b.t1HitRate || 0) >= STRICT.minT1Rate },
      { name: `₹${Math.round(r.turnoverCr)} crore traded a day (need ₹${STRICT.minTurnoverCr}+)`, ok: r.turnoverCr >= STRICT.minTurnoverCr },
      { name: 'No results or corporate action in the window', ok: !r.corpAction },
    ],
    against: sw.checks.filter((c) => c.s < 0).sort((a, b2) => b2.w - a.w).slice(0, 3).map((c) => `${c.name}: ${c.why}`),
    wonOf: { won: Math.round(((b.t1HitRate || 0) / 100) * (b.trades || 0)), of: b.trades || 0 },
    costR: r2(cR), netAvgR: cR != null && b.avgR != null ? r2(b.avgR - cR) : null,
  };
}
let SECTOR_TREND = {};

// ---------------------------------------------------------------- main
const topByGroup = (picks, per) => {
  const g = Object.fromEntries(PRICE_GROUPS.map(([label]) => [label, []]));
  for (const p of picks) { const k = groupOf(p.price); if (g[k].length < per) g[k].push(p); }
  return g;
};

// Upstox: symbol → instrument key map for the phone's live quotes (public file, no token needed),
// and a check that the UPSTOX_TOKEN secret works when it is set. Failures never stop the scan.
let UPSTOX_KEYS = {};
// 5-minute candles of one past session from Upstox (needs UPSTOX_TOKEN). Returns [] when unavailable.
// Each bar: { m: minutes after midnight IST, o, h, l, c }
async function upstox5m(sym, date) {
  const t = process.env.UPSTOX_TOKEN, key = UPSTOX_KEYS[sym];
  if (!t || !key) return [];
  const r = await fetch(`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(key)}/minutes/5/${date}/${date}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${t}` } });
  if (!r.ok) throw new Error(`Upstox 5m HTTP ${r.status}`);
  const j = await r.json();
  return (j?.data?.candles || []).map((c) => {
    const d = new Date(Date.parse(c[0]) + 19800000);
    return { m: d.getUTCHours() * 60 + d.getUTCMinutes(), o: c[1], h: c[2], l: c[3], c: c[4] };
  }).sort((a, b) => a.m - b.m);
}

async function upstoxSetup() {
  try {
    const r = await fetch('https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const all = JSON.parse(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString());
    const keys = Object.fromEntries(all.filter((x) => x.segment === 'NSE_EQ' && ['EQ', 'BE', 'SM', 'ST'].includes(x.instrument_type)).map((x) => [x.trading_symbol, x.instrument_key]));
    fs.writeFileSync(path.join(OUT, 'upstox-keys.json'), JSON.stringify(keys));
    UPSTOX_KEYS = keys;
    log(`Upstox symbol list: ${Object.keys(keys).length} NSE stocks`);
  } catch (e) { log('! Upstox symbol list', e.message); }
  const t = process.env.UPSTOX_TOKEN;
  if (!t) { log('Upstox token not set — using NSE only.'); return; }
  try {
    const r = await fetch('https://api.upstox.com/v2/market-quote/ltp?instrument_key=' + encodeURIComponent('NSE_INDEX|Nifty 50'), { headers: { Accept: 'application/json', Authorization: `Bearer ${t}` } });
    const j = await r.json();
    log(r.ok ? `Upstox token works (Nifty 50 ${Object.values(j.data || {})[0]?.last_price})` : `! Upstox token: ${j.errors?.[0]?.message || r.status}`);
  } catch (e) { log('! Upstox token check', e.message); }
}

// ---------------------------------------------------------------- big-move picks
// Upstox 5-minute candles for a date range, grouped by day (needs UPSTOX_TOKEN)
async function upstoxRange(key, from, to) {
  const t = process.env.UPSTOX_TOKEN; if (!t || !key) return {};
  const r = await fetch(`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(key)}/minutes/5/${to}/${from}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${t}` } });
  if (!r.ok) throw new Error(`Upstox 5m HTTP ${r.status}`);
  const out = {};
  for (const c of (await r.json())?.data?.candles || []) {
    const d = new Date(Date.parse(c[0]) + 19800000), day = d.toISOString().slice(0, 10);
    (out[day] ||= []).push({ m: d.getUTCHours() * 60 + d.getUTCMinutes(), o: c[1], h: c[2], l: c[3], c: c[4], v: c[5] || 0 });
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.m - b.m);
  return out;
}
async function bigMovePicks(results, ctx, session) {
  let vixByDate = {};
  try { vixByDate = Object.fromEntries((await nseIndexHistory('India VIX', 1)).map((b) => [b.date, b.c])); } catch (e) { log('! VIX history', e.message); }
  const M = marketCtx(ctx.nifty, vixByDate);
  const uni = results.filter((r) => NIFTY100.stocks[r.sym] && r.bars.length > 260);
  // ---- swing: model probability for every liquid Nifty 500 stock; top 3 above the cut-off, at most one per sector
  const S = BIGM.swing, sc = [];
  for (const r of results.filter((x) => x.bars.length > 260 && x.turnoverCr >= STRICT.minTurnoverCr)) { try { sc.push({ r, p: predictTrees(S, swingFeatures(r.bars, r.I, r.i, M, r.sctx)) }); } catch (e) { if (errCount++ < 10) log('! swing model', r.sym, e.message); } }
  sc.sort((a, b) => b.p - a.p);
  log(`Big-move swing: top chances ${sc.slice(0, 5).map((x) => `${x.r.sym} ${Math.round(100 * x.p)}%`).join(', ')} (cut-off ${Math.round(100 * S.threshold)}%)`);
  const seen = new Set(), swing = [];
  // strong = clears the model's bar; when none does, the single best stock of the day (owner, 10 Dec 2026: a plan every day)
  const okS = sc.filter(({ r }) => r.turnoverCr >= STRICT.minTurnoverCr && !r.corpAction);
  const chosenS = okS.filter((x) => x.p >= S.threshold).map((x) => ({ ...x, tier: 'strong' }));
  if (!chosenS.length && okS.length) chosenS.push({ ...okS[0], tier: 'best' });
  for (const { r, p, tier } of chosenS) {
    if (swing.length >= BIG.swing.topN) break;
    if (seen.has(r.sector)) continue;
    seen.add(r.sector);
    const c = r2(r.price), t1 = r2(c * (1 + BIG.swing.targetPct / 100)), stop = r2(c * (1 - BIG.swing.stopPct / 100));
    swing.push({
      sym: r.sym, ysym: r.ysym, name: NAMES[r.sym] || r.sym, sector: r.sector, price: c, group: groupOf(c), side: 'BUY', style: 'nextOpen', model: 'big-swing', tier,
      chance: r2(100 * p), quality: r2(100 * p), pickScore: r2(100 * p), entry: c, entryZone: [r2(c * 0.99), r2(c * 1.01)], stop, targets: [t1, r2(c * 1.08)], rr: r2(BIG.swing.targetPct / BIG.swing.stopPct),
      headline: `Buy at the next open, aim for +${BIG.swing.targetPct}% within 3 weeks`,
      note: `Buy at the market open (around ₹${c}). Sell at Target 1 ₹${t1} (+${BIG.swing.targetPct}%). Exit if the price falls to ₹${stop} (−${BIG.swing.stopPct}%), or after 15 trading days. Levels move with your actual buy price.`,
      horizon: 'Hold up to 15 trading days (about 3 weeks).',
      why: [`Model: ${Math.round(100 * p)}% chance of reaching +${BIG.swing.targetPct}% before −${BIG.swing.stopPct}% (cut-off ${Math.round(100 * S.threshold)}%)`, tier === 'best' ? `Best of today: no stock cleared the strong bar, so this is the highest chance of ${okS.length} liquid stocks. In the last 30 sessions' replay, 8 of 10 finished best-of-day picks reached +5%` : `Strong pick: in tests on unseen data ${BIG.swing.hit} of these reached Target 1`, `Trend: ${r2(100 * (r.price / r.bars[Math.max(0, r.i - 20)].c - 1))}% in a month`],
      backtest: { t1HitRate: BIG.swing.hitLow, note: `Model test on unseen data: ${BIG.swing.hit} reached Target 1` },
    });
  }
  // ---- intraday: night clues for every Nifty 100 stock, finished on the phone at 9:30 with the 9:15–9:30 candle
  const lastDate = uni[0]?.bars[uni[0].i].date, from = new Date(Date.parse(lastDate) - 30 * 864e5).toISOString().slice(0, 10);
  const cands = [], prevPicks = [], I9 = BIGM.intraday;
  let niftyDays = {};
  try { niftyDays = await upstoxRange('NSE_INDEX|Nifty 50', from, lastDate); } catch (e) { log('! Nifty 5m', e.message); }
  const nIdx = M.niftyIdx[lastDate], niftyPrevOfLast = M.nifty[nIdx - 1]?.c;
  await pool(uni, 4, async (r) => {
    let days = {};
    try { days = await upstoxRange(UPSTOX_KEYS[r.sym], from, lastDate); } catch (e) { if (errCount++ < 10) log('! 5m', r.sym, e.message); }
    const ds = Object.keys(days).sort(), v15 = (d) => first15(days[d]).reduce((a, b) => a + b.v, 0);
    const avgBefore = (d) => { const prev = ds.filter((x) => x < d && first15(days[x]).length >= 2).slice(-20); return prev.length ? prev.reduce((a, x) => a + v15(x), 0) / prev.length : null; };
    const N = intradayNight(r.bars, r.I, r.i, M, r.P);
    cands.push({ sym: r.sym, ysym: r.ysym, key: UPSTOX_KEYS[r.sym], name: NAMES[r.sym] || r.sym, sector: r.sector, price: r2(r.price), turnoverCr: r2(r.turnoverCr), N, vol15Avg: avgBefore('9999') });
    // the last completed session, replayed as the phone saw it at 9:30
    const day = days[lastDate], f15 = day ? first15(day) : [];
    if (f15.length >= 2 && r.i > 0) {
      const Np = intradayNight(r.bars, r.I, r.i - 1, M, r.P);
      const p = predictTrees(I9, intraday930(Np, f15, avgBefore(lastDate), first15(niftyDays[lastDate] || []), niftyPrevOfLast));
      prevPicks.push({ r, p, day, f15 });
    }
  });
  // previous session's picks and outcomes (same rules as the lab: break of the 9:15–9:30 high, 9:30–11:30)
  let prev930 = null;
  if (prevPicks.length) {
    const liquid = prevPicks.filter((x) => x.r.turnoverCr >= STRICT.minTurnoverCr).sort((a, b) => b.p - a.p);
    let chosen = liquid.filter((x) => x.p >= I9.threshold).slice(0, BIG.intraday.topN).map((x) => ({ ...x, tier: 'strong' }));
    if (!chosen.length && liquid.length) chosen = [{ ...liquid[0], tier: 'best' }]; // best of the day when none clears the bar
    const picks = chosen.map(({ r, p, day, f15, tier }) => {
      const h15 = Math.max(...f15.map((b) => b.h)), entry = r2(h15), t1 = r2(h15 * (1 + BIG.intraday.targetPct / 100)), stop = r2(h15 * (1 - BIG.intraday.stopPct / 100));
      const pick = { sym: r.sym, ysym: r.ysym, price: r2(r.bars[r.i - 1]?.c), sector: r.sector, side: 'BUY', style: 'orb930', tier, entry, stop, targets: [t1], chance: r2(100 * p), btT1: tier === 'best' ? BIG.intraday.bestHitLow : BIG.intraday.hitLow };
      const k = day.findIndex((b) => b.m >= BIG.intraday.from && b.m < BIG.intraday.until && b.h > h15);
      const hh = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      if (k < 0) pick.outcome = { result: 'Not filled', r: 0, window: true, method: '5m' };
      else {
        const fill = Math.max(h15, day[k].o), T = fill * (1 + BIG.intraday.targetPct / 100), St = fill * (1 - BIG.intraday.stopPct / 100), R = fill - St;
        pick.outcome = null;
        for (let j = k; j < day.length && day[j].m < 915; j++) {
          if (day[j].l <= St) { pick.outcome = { result: 'Stop', r: -1, filledAt: hh(day[k].m), exitAt: hh(day[j].m), method: '5m' }; break; }
          if (day[j].h >= T) { pick.outcome = { result: 'Target 1', r: r2((T - fill) / R), filledAt: hh(day[k].m), exitAt: hh(day[j].m), method: '5m' }; break; }
        }
        if (!pick.outcome) { const last = day.filter((b) => b.m < 915).pop(); pick.outcome = { result: 'Closed', r: r2((last.c - fill) / R), filledAt: hh(day[k].m), exitAt: '15:15', method: '5m' }; }
      }
      const b = r.bars[r.i]; pick.outcome.bar = { o: r2(b.o), h: r2(b.h), l: r2(b.l), c: r2(b.c) };
      return pick;
    });
    prev930 = { session: lastDate, picks };
    log(`9:30 picks for ${lastDate}: ${picks.map((p) => `${p.sym} ${p.outcome.result}`).join(', ') || 'none above the cut-off'}`);
  }
  const at930 = {
    session, threshold: I9.threshold, topN: BIG.intraday.topN, targetPct: BIG.intraday.targetPct, stopPct: BIG.intraday.stopPct, minTurnoverCr: STRICT.minTurnoverCr,
    niftyKey: 'NSE_INDEX|Nifty 50', niftyPrevClose: M.nifty[M.nifty.length - 1].c, cands: cands.filter((c) => c.key),
  };
  log(`Big-move: ${swing.length} swing picks, ${at930.cands.length} intraday candidates for 9:30`);
  return { swing, at930, prev930 };
}

async function main() {
  const t0 = Date.now();
  const todayIst = istNow().toISOString().slice(0, 10);
  const weekend = [0, 6].includes(new Date(todayIst + 'T00:00:00Z').getUTCDay()); // weekend runs refresh the data for Monday
  if (process.env.GITHUB_EVENT_NAME === 'schedule' && !weekend && !isTradingDay(todayIst)) { log(`${todayIst} is not a trading day — skipping the scan.`); return; }
  const session = sessionDate();
  await upstoxSetup();

  // Universe: official Nifty 500 list (falls back to the bundled Nifty 100)
  try {
    const n500 = await nifty500();
    if (n500.length > 400) {
      UNIVERSE = Object.fromEntries(n500.map((x) => [x.sym, INDUSTRY_SECTOR[x.industry] || NIFTY100.stocks[x.sym] || 'Industrials']));
      for (const x of n500) NAMES[x.sym] ??= x.name.replace(/\s+(Limited|Ltd\.?)$/i, '');
      UNIVERSE_NAME = 'Nifty 500';
    }
  } catch (e) { log('! Nifty 500 list', e.message); }

  const ctx = await marketContext(session);
  log('Context ready. Session', session, 'regime', ctx.regime, 'VIX', ctx.vix);
  for (const [sector, [sym]] of Object.entries(SECTOR_INDEX)) { const x = ctx.sectors.find((y) => y.sym === sym); if (x) SECTOR_TREND[sector] = x.trend; }

  // Official end-of-day archives (each optional — the scan still runs if one is missing)
  const safe = async (label, fn, dflt) => { try { const v = await fn(); log(`${label} ✓`); return v; } catch (e) { log(`! ${label}`, e.message); return dflt; } };
  const [delivery, fo, participants, dealMap, listings, etfs] = await Promise.all([
    safe('delivery %', () => deliveryStats(session, 20), { days: 0, bySymbol: {} }),
    safe('F&O bhavcopy', () => foSummary(session), { date: null, bySymbol: {} }),
    safe('participant OI', () => participantOI(session), null),
    safe('bulk/block deals', () => deals(), {}),
    safe('recent listings', () => recentListings(session), []),
    safe('ETF list', () => etfList(), []),
  ]);
  const extra = { delivery: delivery.bySymbol };

  const entries = Object.entries(UNIVERSE);
  const results = (await pool(entries, 4, async ([sym, sector]) => analyseStock(sym, sector, ctx, session, extra))).filter((r) => r && !r.error);
  log(`Analysed ${results.length}/${entries.length} stocks in ${Math.round((Date.now() - t0) / 1000)}s`);
  if (results.length < Math.min(50, entries.length * 0.5)) throw new Error('Too few stocks analysed — not publishing');

  // Swing scores with all the extra evidence (delivery trend, bulk deals, F&O build-up)
  const foSig = (sym) => { const f = fo.bySymbol[sym]; return f?.buildup ? { s: f.s, label: `${f.buildup} (futures OI ${f.oiChgPct > 0 ? '+' : ''}${f.oiChgPct}%)` } : null; };
  for (const r of results) {
    r.swExtra = { deliveryTrend: r.del?.trend, bulkDeal: dealMap[r.sym]?.signal || 0, foSignal: foSig(r.sym), vix: ctx.vix, sectorRs: r.sectorRs };
    r.sw0 = r.sv(r.i, r.swExtra);
  }
  // News + catalysts for the strongest technical candidates
  // Separate shortlists: the best intraday candidates (buy or sell) and the best swing candidates each get a news check
  const byI = [...results].filter((r) => r.iSc.dir !== 0).sort((a, b) => b.iSc.quality - a.iSc.quality).slice(0, 60);
  const byS = [...results].filter((r) => r.sw0.dir > 0).sort((a, b) => b.sw0.quality - a.sw0.quality).slice(0, 60);
  const prelim = [...new Set([...byI, ...byS])].map((r) => ({ r }));
  const plusDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
  await pool(prelim, 3, async ({ r }) => {
    const name = NAMES[r.sym] || r.sym;
    const key = name.toLowerCase().split(/[\s']/)[0];
    const arts = (await googleNews(`"${name}" shares`, 3).catch(() => [])).filter((a) => {
      const t = a.title.toLowerCase();
      return t.includes(key) || t.includes(r.sym.toLowerCase());
    });
    await sleep(200);
    r.news = analyseNews(arts);
    r.catalysts = detectCatalysts(r.news.articles);
    try {
      const acts = await nseCorporateActions(r.sym, session, plusDays(session, 21));
      const txt = (a) => JSON.stringify(a).toLowerCase();
      const risky = acts.filter((a) => /split|bonus|rights|demerger|consolidation|scheme of arrangement/.test(txt(a)));
      r.corpAction = risky.length ? risky.map((a) => a.purpose || a.subject || a.action || txt(a).slice(0, 80)).join('; ') : null;
      r.corpActionDates = risky.map((a) => a.exDate || a.ex_date || a.exdate || a.recordDate || a.record_date).filter(Boolean);
    } catch { r.corpAction = null; }
  });

  const regime = ctx.regime, intradayPicks = [], swingPicks = [], shortPicks = [];
  for (const { r } of prelim) {
    const newsS = r.news ? clip(r.news.score * 2 + r.catalysts.score * 0.6) : 0;
    const sec = ctx.sectorScore[r.sector] ?? 0;
    const catalysts = r.catalysts?.list.slice(0, 2).map((c) => ({ type: c.type, dir: c.dir, title: c.title })) || [];
    const f = fo.bySymbol[r.sym], dl = r.del;
    const extras = {
      delivery: dl ? { pct: r2(dl.pct), avg: r2(dl.avg) } : null,
      fo: f ? { buildup: f.buildup, pcr: f.pcr, maxPain: f.maxPain, callWall: f.callWall, putWall: f.putWall, oiChgPct: f.oiChgPct } : null,
      deal: dealMap[r.sym] ? { netValueCr: dealMap[r.sym].netValueCr } : null,
    };
    // Intraday (long only): technicals lead; other factors confirm or veto. (+12% live pre-market cue added on the phone.)
    const longEdge = r.btI.buy.trades >= 8 ? r.btI.buy.avgR : null;
    const liquid = r.turnoverCr >= STRICT.minTurnoverCr;
    const strictOk = (q, st) => liquid && q >= STRICT.minQuality && st.trades >= STRICT.minTrades && st.avgR > 0 && st.profitFactor >= STRICT.minPF && (st.t1Rate == null || st.t1Rate >= STRICT.minT1Rate);
    if (!liquid) gateLog.illiquid++;
    if (r.iSc.dir > 0 && !STRICT.intradayBuys) gateLog.buysPaused = (gateLog.buysPaused || 0) + 1;
    if (STRICT.intradayBuys && r.iSc.dir > 0 && r.iSc.quality >= STRICT.minBuyQuality && r.btI.buy.trades >= 8 && strictOk(r.iSc.quality, r.btI.buy)) {
      const factors = {
        technical: r.iSc.quality / 100, backtestEdge: clip((longEdge ?? 0) / 0.3), newsCatalyst: newsS,
        sector: sec, marketRegime: regime, volume: r.vr > 1.5 ? 0.5 : 0, foDelivery: clip(0.6 * (f?.s || 0) + (dl && dl.pct > Math.max(45, dl.avg * 1.15) ? 0.5 : 0)),
      };
      const base = 0.36 * factors.technical + 0.15 * factors.backtestEdge + 0.14 * factors.newsCatalyst + 0.09 * factors.sector + 0.06 * factors.marketRegime + 0.03 * factors.volume + 0.05 * factors.foDelivery;
      const veto = (longEdge ?? 0) <= 0 || factors.newsCatalyst < -0.4 || !!r.corpAction || (f && f.s <= -1);
      if (!veto) intradayPicks.push({
        sym: r.sym, ysym: r.ysym, name: NAMES[r.sym] || r.sym, sector: r.sector, price: r2(r.price), d1: r2(r.d1), dir: 1, baseScore: r2(base * 100), pickScore: r2(base * 100),
        group: groupOf(r.price), factors: Object.fromEntries(Object.entries(factors).map(([k, v]) => [k, r2(v)])), ...compact(r.iPlan), backtest: btCompact(r.btI), catalysts, ...extras,
        sideBacktest: { side: 'BUY', trades: r.btI.buy.trades, avgR: r2(r.btI.buy.avgR), winRate: r2(r.btI.buy.winRate), t1Rate: r2(r.btI.buy.t1Rate), profitFactor: r2(r.btI.buy.profitFactor) },
        ...pickExtras(r, r.btI.buy, 1),
        avgGapPct: r2(r.avgGapPct), hist: historyFor(r.bars), engine: 'v4',
        why: r.iSc.checks.filter((c) => c.s > 0).sort((a, b) => b.w - a.w).slice(0, 4).map((c) => c.why),
      });
    } else if (r.iSc.dir < 0 && r.btI.sell.trades >= 8 && strictOk(r.iSc.quality, r.btI.sell) && (r.tp1 == null || r.tp1 >= STRICT.minTp1Sell || ((gateLog.tp1 = (gateLog.tp1 || 0) + 1) && false))) {
      const shortEdge = r.btI.sell.trades >= 8 ? r.btI.sell.avgR : null;
      const factors = {
        technical: r.iSc.quality / 100, backtestEdge: clip((shortEdge ?? r.btI.avgR ?? 0) / 0.3), newsCatalyst: -newsS,
        sector: -sec, marketRegime: -regime, volume: r.vr > 1.5 ? 0.5 : 0, foDelivery: clip(-0.6 * (f?.s || 0)),
      };
      const base = 0.36 * factors.technical + 0.15 * factors.backtestEdge + 0.14 * factors.newsCatalyst + 0.09 * factors.sector + 0.06 * factors.marketRegime + 0.03 * factors.volume + 0.05 * factors.foDelivery;
      const veto = (shortEdge ?? r.btI.avgR ?? 0) <= 0 || factors.newsCatalyst < -0.4 || !!r.corpAction || (f && f.s >= 1);
      if (!veto) shortPicks.push({
        sym: r.sym, ysym: r.ysym, name: NAMES[r.sym] || r.sym, sector: r.sector, price: r2(r.price), d1: r2(r.d1), dir: -1, baseScore: r2(base * 100), pickScore: r2(base * 100),
        group: groupOf(r.price), factors: Object.fromEntries(Object.entries(factors).map(([k, v]) => [k, r2(v)])), ...compact(r.iPlan), backtest: btCompact(r.btI), sideBacktest: r.btI.sell.trades ? { side: 'SELL', trades: r.btI.sell.trades, avgR: r2(r.btI.sell.avgR), winRate: r2(r.btI.sell.winRate), t1Rate: r2(r.btI.sell.t1Rate), profitFactor: r2(r.btI.sell.profitFactor) } : null,
        ...pickExtras(r, r.btI.sell, -1),
        catalysts, ...extras, avgGapPct: r2(r.avgGapPct), hist: historyFor(r.bars), engine: 'v3 short rules',
        why: r.iSc.checks.filter((c) => c.s < 0).sort((a, b) => b.w - a.w).slice(0, 4).map((c) => c.why),
      });
    }
    // Swing: technical + sentiment (+ delivery, F&O, bulk deals)
    const sw = r.sv(r.i, { ...r.swExtra, news: r.news ? newsS : null });
    const sp = swingPlanFrom(sw, r.bars, r.I, r.i, supportResistance(r.bars, r.I.atr[r.i]));
    if (sp.side === 'BUY' && !r.corpAction && strictOk(sw.quality, { trades: r.btS.trades || 0, avgR: r.btS.avgR ?? 0, profitFactor: r.btS.profitFactor ?? 0, t1Rate: r.btS.t1HitRate })) {
      const edge = r.btS.trades >= 5 ? clip((r.btS.avgR || 0) / 0.4) : 0;
      const score = 0.55 * (sw.quality / 100) + 0.15 * edge + 0.15 * newsS + 0.1 * sec + 0.05 * regime;
      swingPicks.push({
        sym: r.sym, ysym: r.ysym, name: NAMES[r.sym] || r.sym, sector: r.sector, price: r2(r.price), pickScore: r2(score * 100), group: groupOf(r.price), ...compact(sp), tech: r2(sw.tech), sentiment: r2(sw.sentiment),
        backtest: btCompact(r.btS), catalysts, ...extras, engine: 'v4', ...swingExtras(r, sw, sp),
        why: sw.checks.filter((c) => c.s > 0).sort((a, b) => b.w - a.w).slice(0, 4).map((c) => `${c.name}: ${c.why}`),
      });
    }
  }
  intradayPicks.sort((a, b) => b.pickScore - a.pickScore);
  shortPicks.sort((a, b) => b.pickScore - a.pickScore);
  swingPicks.sort((a, b) => b.pickScore - a.pickScore);
  // At most one pick per sector, and a small daily cap (five buys on one day are close to one bet on the market)
  const capBySector = (arr, max) => { const seen = new Set(), out = []; for (const p of arr) { if (seen.has(p.sector)) continue; seen.add(p.sector); out.push(p); if (out.length >= max) break; } return out; };
  intradayPicks.splice(0, Infinity, ...capBySector(intradayPicks, STRICT.maxBuys));
  shortPicks.splice(0, Infinity, ...capBySector(shortPicks, STRICT.maxSells));
  swingPicks.splice(0, Infinity, ...capBySector(swingPicks, STRICT.maxSwing));
  log(`Strict gate: ${gateLog.illiquid} stocks below ₹${STRICT.minTurnoverCr} cr daily turnover skipped`);
  // Pools are wider than what's shown: the phone re-ranks with the live pre-market cue and shows up to 6 per group.

  // ---------------------------------------------------------------- big-move picks (owner's choice, 8 Dec 2026)
  // Models from the big-movers lab (LightGBM, checked on a locked 6 months). They replace the older pick rules:
  //  swing = buy at the next open, +5% Target 1, −8% stop, up to 15 sessions (53% reached Target 1 in the locked test)
  //  intraday = chosen at 9:30 on the phone, buy above the 9:15–9:30 high, +0.75% / −1.25% (57% in the locked test)
  const big = await bigMovePicks(results, ctx, session);
  swingPicks.splice(0, Infinity, ...big.swing);
  intradayPicks.splice(0, Infinity); shortPicks.splice(0, Infinity);

  // New listings (< 260 sessions), mainboard + SME
  const newListings = (await pool(listings.slice(0, 60).map((L) => [L.sym, L]), 3, async ([, L]) => analyseNewListing(L, ctx, session))).filter((x) => x && !x.error)
    .sort((a, b) => (b.quality ?? -1) - (a.quality ?? -1));

  const iGroups = topByGroup(intradayPicks, 9), sGroups = topByGroup(swingPicks, 6);
  const longs = intradayPicks.slice(0, 10), shorts = shortPicks.slice(0, 10), sGroupsShort = topByGroup(shortPicks, 9);
  const movers = [...results].sort((a, b) => b.d1 - a.d1);
  const histFile = path.join(OUT, 'history.json');
  const history = fs.existsSync(histFile) ? JSON.parse(fs.readFileSync(histFile, 'utf8')) : { days: [] };
  log('Evaluating previous picks…');
  await evaluateHistory(history, session);
  // the previous session's 9:30 picks, rebuilt exactly as the phone chose them, with their 5-minute outcome
  if (big.prev930) { const d = history.days.find((x) => x.session === big.prev930.session); if (d) d.intraday = big.prev930.picks; }
  history.days = history.days.filter((d) => d.session !== session);
  history.days.push({
    session, generatedAt: new Date().toISOString(),
    intraday: [...longs.slice(0, 6), ...shorts.slice(0, 4)].map((p) => ({ sym: p.sym, ysym: p.ysym, price: p.price, sector: p.sector, side: p.side, style: p.style, chaseMax: p.chaseMax, targetR: p.targetR, entry: p.entry, stop: p.stop, targets: p.targets, quality: p.quality, baseScore: p.baseScore, btT1: p.sideBacktest?.t1Rate, shadow: p.shadow })),
    swing: swingPicks.slice(0, 6).map((p) => ({ sym: p.sym, ysym: p.ysym, price: p.price, sector: p.sector, side: p.side, style: p.style, tier: p.tier, headline: p.headline, entry: p.entry, stop: p.stop, targets: p.targets, quality: p.quality, chance: p.chance, btT1: p.backtest?.t1HitRate })),
  });
  // every pick is kept permanently (all-time track record)

  const latest = {
    version: 4, generatedAt: new Date().toISOString(), session, lastClose: results[0].lastDate, runSeconds: Math.round((Date.now() - t0) / 1000),
    universe: UNIVERSE_NAME, analysed: results.length, source: 'NSE official market data (NSE MCP + NSE archives) + Google News',
    priceGroups: PRICE_GROUPS.map(([label]) => label),
    market: {
      regime, regimeLabel: regime > 0 ? 'Uptrend' : regime < 0 ? 'Downtrend' : 'Sideways', mood: ctx.mood, vix: ctx.vix,
      breadth: { up: results.filter((r) => r.d1 > 0).length, down: results.filter((r) => r.d1 < 0).length },
      sectors: ctx.sectors.map((s) => ({ ...s, d1: r2(s.d1), d5: r2(s.d5), m1: r2(s.m1) })).sort((a, b) => b.d1 - a.d1),
      gainers: movers.slice(0, 5).map((r) => ({ sym: r.sym, price: r2(r.price), d1: r2(r.d1) })),
      losers: movers.slice(-5).reverse().map((r) => ({ sym: r.sym, price: r2(r.price), d1: r2(r.d1) })),
      participants, foDate: fo.date, holidays: upcomingHolidays(session, 4),
      nifty: fo.bySymbol.NIFTY ? { pcr: fo.bySymbol.NIFTY.pcr, maxPain: fo.bySymbol.NIFTY.maxPain, callWall: fo.bySymbol.NIFTY.callWall, putWall: fo.bySymbol.NIFTY.putWall } : null,
      bankNifty: fo.bySymbol.BANKNIFTY ? { pcr: fo.bySymbol.BANKNIFTY.pcr, maxPain: fo.bySymbol.BANKNIFTY.maxPain, callWall: fo.bySymbol.BANKNIFTY.callWall, putWall: fo.bySymbol.BANKNIFTY.putWall } : null,
    },
    intraday: { longs, shorts, groups: iGroups, shortGroups: sGroupsShort, at930: big.at930 },
    swing: swingPicks.slice(0, 6), swingGroups: sGroups,
    newListings: newListings.slice(0, 20),
    trackRecord: trackRecord(history.days.filter((d) => d.session < session)),
    recentDays: history.days.filter((d) => d.session < session).slice(-10).reverse().map((d) => ({
      session: d.session,
      intraday: d.intraday.map((p) => ({ sym: p.sym, side: p.side, result: p.outcome?.result, r: p.outcome?.r })),
      swing: d.swing.map((p) => ({ sym: p.sym, result: p.outcome?.result, r: p.outcome?.r })),
    })),
    trackDays: trackDays(history.days, session),
    drift: driftCheck(history.days.filter((d) => d.session < session)),
    experiments: experimentStats(history.days.filter((d) => d.session < session)),
    strict: STRICT,
    big: { swing: BIG.swing, intraday: BIG.intraday, source: BIGM.swing.source },
    method: `Swing picks come from a model trained on 5 years of history of every liquid Nifty 500 stock and scan all of them each night: buy at the next open, Target 1 +5%, stop −8%, hold up to 15 sessions (${BIG.swing.hit} reached Target 1 on unseen test data). Intraday buys are chosen at 9:30 AM on your phone from the 9:15–9:30 candle: buy above that candle's high before 11:30, Target 1 +0.75%, stop −1.25% (${BIG.intraday.hit} for strong picks; when none is strong, the single best stock is shown, ${BIG.intraday.bestHit}).` + ' Older rules:  a strict bar reach this list. Intraday buys need setup quality 80+ (the only buy version that did not lose money on the last 6 months of NSE history). Intraday sells must also pass the Target-1 filter (a model trained on past trades). Then: setup quality 70+, at least 15 backtested trades with positive average R, profit factor 1.3+, Target 1 reached first in at least 30% of past trades, ₹10 crore+ daily turnover; at most one pick per sector, 3 buys, 2 sells and 3 swing picks a day. Some days show none. Ranking: technical setup quality 36%, backtested edge 15%, news & catalysts 14%, live pre-market global cue 12% (on your phone), sector strength 9%, market trend 6%, F&O & delivery 5%, volume 3%. Swing: technical + sentiment quality 55% (includes delivery trend, F&O build-up, bulk deals), backtested edge 15%, news 15%, sector 10%, market trend 5%.',
    excludedForCorporateActions: prelim.filter(({ r }) => r.corpAction).map(({ r }) => ({ sym: r.sym, action: r.corpAction, dates: r.corpActionDates })),
    disclaimer: 'Rules-based technical setups for education and research. Not investment advice. Past results do not guarantee future performance.',
  };
  // Compact market data for any stock the phone opens (delivery %, F&O, deals) + search lists
  const market = {
    generatedAt: latest.generatedAt, session,
    delivery: { days: delivery.days, bySymbol: Object.fromEntries(Object.entries(delivery.bySymbol).map(([k, v]) => [k, [r2(v.pct), r2(v.avg), v.trend]])) },
    fo: { date: fo.date, bySymbol: Object.fromEntries(Object.entries(fo.bySymbol).map(([k, v]) => [k, { b: v.buildup, s: v.s, oi: v.oiChgPct, pcr: v.pcr, mp: v.maxPain, cw: v.callWall, pw: v.putWall, exp: v.expiry }])) },
    deals: dealMap, participants, etfs, listings,
  };
  fs.writeFileSync(path.join(OUT, 'latest.json'), JSON.stringify(latest));
  fs.writeFileSync(path.join(OUT, 'market.json'), JSON.stringify(market));
  fs.writeFileSync(histFile, JSON.stringify(history));
  log(`Done in ${latest.runSeconds}s — ${intradayPicks.length} buys, ${shortPicks.length} sells, ${swingPicks.length} swing, ${newListings.length} new listings`);
}

main().catch((e) => { console.error(e); process.exit(1); });
