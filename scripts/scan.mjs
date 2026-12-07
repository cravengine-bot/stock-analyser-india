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
import {
  backtestIntraday, backtestSwing, ewmaVariance, fastRange, intradayPlanFrom, intradayScore,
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
  const memo = {};
  const btI = backtestIntraday(bars, I, { keepList: true, scorer: (k) => (memo[k] ??= intradayAt(bars, I, k, ctx, { P })) });
  const sideStat = (side) => { const t = (btI.list || []).filter((x) => x.side === side); return t.length ? { trades: t.length, avgR: t.reduce((a, x) => a + x.r, 0) / t.length, winRate: (100 * t.filter((x) => x.r > 0).length) / t.length } : { trades: 0, avgR: null }; };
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
    sym, ysym: `${sym}.NS`, sector, bars, I, P, i, iSc, iPlan, btI, btS, sctx, sectorRs, sv, del,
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
        const b = (await barsFor(p.sym)).find((x) => x.date === day.session);
        if (!b) { if ((Date.parse(session) - Date.parse(day.session)) / 864e5 > 7) p.outcome = { result: 'no data' }; continue; }
        p.outcome = { ...simulateDaily(p, b), bar: { o: r2(b.o), h: r2(b.h), l: r2(b.l), c: r2(b.c) } };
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
function trackRecord(days) {
  const stat = (arr) => {
    // Only two outcomes: a WIN (entry filled and Target 1 reached) or a LOSS (everything else).
    const done = arr.filter((p) => ['pass', 'fail'].includes(verdict(p.outcome)));
    if (!done.length) return { trades: 0 };
    const wins = done.filter((p) => verdict(p.outcome) === 'pass').length;
    const sumR = done.reduce((s, p) => s + (p.outcome.r ?? 0), 0);
    const lossReasons = {};
    for (const p of done) if (verdict(p.outcome) === 'fail') { const k = lossReason(p.outcome); lossReasons[k] = (lossReasons[k] || 0) + 1; }
    return { trades: done.length, wins, losses: done.length - wins, winRate: r2((100 * wins) / done.length), avgR: r2(sumR / done.length), totalR: r2(sumR), lossReasons };
  };
  const last = days.slice(-30);
  return { intraday: stat(last.flatMap((d) => d.intraday || [])), swing: stat(last.flatMap((d) => d.swing || [])), sessions: last.length, method: 'WIN = entry filled and Target 1 reached. Everything else is a LOSS. Checked against NSE daily candles; when a day touched both the stop and Target 1, it counts as a stop.' };
}

// 30-day pass/fail log for the phone: one entry per morning, with a plain reason per pick.
// A day drops off once it is more than 30 calendar days old.
const PENDING = ['Waiting for entry', 'Open'];
// WIN = entry filled and Target 1 reached. Every other finished pick is a LOSS.
function verdict(o) {
  if (!o || PENDING.includes(o.result)) return 'pending';
  return o.result === 'Target 1' ? 'pass' : 'fail';
}
// Sub-reason for a LOSS (shown on the Track record page)
const LOSS_LABELS = {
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
    case 'Target 1': return `Hit Target 1 ₹${t1} without touching the stop ₹${p.stop}${o.days != null ? ` in ${o.days + 1} day(s)` : ''}${rr}.${day}`;
    case 'Stop': return `Hit the stop-loss ₹${p.stop}${o.days != null ? ` after ${o.days + 1} day(s)` : ''}${rr}. If a day touched both the stop and the target, it counts as a stop.${day}`;
    case 'Closed': case 'Closed (T1 touched)': return `Entered at about ₹${p.entry}; neither stop nor target was hit, so it closed at the end of the day${rr}.${day}`;
    case 'Time exit': return `Entered but neither stop nor target was hit within 15 trading days, so it was closed at the last price${rr}.`;
    case 'Not filled': return kind === 'swing' ? `Price never came to the entry ₹${p.entry} within 5 days, so no trade.` : `Price never reached the entry ₹${p.entry} (${buy ? 'low' : 'high'} stayed away), so no trade.${day}`;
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

// ---------------------------------------------------------------- main
const topByGroup = (picks, per) => {
  const g = Object.fromEntries(PRICE_GROUPS.map(([label]) => [label, []]));
  for (const p of picks) { const k = groupOf(p.price); if (g[k].length < per) g[k].push(p); }
  return g;
};

// Upstox: symbol → instrument key map for the phone's live quotes (public file, no token needed),
// and a check that the UPSTOX_TOKEN secret works when it is set. Failures never stop the scan.
async function upstoxSetup() {
  try {
    const r = await fetch('https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const all = JSON.parse(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString());
    const keys = Object.fromEntries(all.filter((x) => x.segment === 'NSE_EQ' && ['EQ', 'BE', 'SM', 'ST'].includes(x.instrument_type)).map((x) => [x.trading_symbol, x.instrument_key]));
    fs.writeFileSync(path.join(OUT, 'upstox-keys.json'), JSON.stringify(keys));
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

async function main() {
  const t0 = Date.now();
  const todayIst = istNow().toISOString().slice(0, 10);
  if (process.env.GITHUB_EVENT_NAME === 'schedule' && !isTradingDay(todayIst)) { log(`${todayIst} is not a trading day — skipping the scan.`); return; }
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
  const prelim = results.map((r) => ({ r, pri: Math.max(r.iSc.dir > 0 ? r.iSc.quality : 0, r.sw0.dir > 0 ? r.sw0.quality : 0) })).sort((a, b) => b.pri - a.pri);
  const plusDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
  await pool(prelim.slice(0, 90), 3, async ({ r }) => {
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
    if (r.iSc.dir > 0 && r.btI.buy.trades >= 8) {
      const factors = {
        technical: r.iSc.quality / 100, backtestEdge: clip((longEdge ?? 0) / 0.3), newsCatalyst: newsS,
        sector: sec, marketRegime: regime, volume: r.vr > 1.5 ? 0.5 : 0, foDelivery: clip(0.6 * (f?.s || 0) + (dl && dl.pct > Math.max(45, dl.avg * 1.15) ? 0.5 : 0)),
      };
      const base = 0.36 * factors.technical + 0.15 * factors.backtestEdge + 0.14 * factors.newsCatalyst + 0.09 * factors.sector + 0.06 * factors.marketRegime + 0.03 * factors.volume + 0.05 * factors.foDelivery;
      const veto = (longEdge ?? 0) <= 0 || factors.newsCatalyst < -0.4 || !!r.corpAction || (f && f.s <= -1);
      if (!veto) intradayPicks.push({
        sym: r.sym, ysym: r.ysym, name: NAMES[r.sym] || r.sym, sector: r.sector, price: r2(r.price), d1: r2(r.d1), dir: 1, baseScore: r2(base * 100), pickScore: r2(base * 100),
        group: groupOf(r.price), factors: Object.fromEntries(Object.entries(factors).map(([k, v]) => [k, r2(v)])), ...compact(r.iPlan), backtest: btCompact(r.btI), catalysts, ...extras,
        sideBacktest: { side: 'BUY', trades: r.btI.buy.trades, avgR: r2(r.btI.buy.avgR), winRate: r2(r.btI.buy.winRate) },
        avgGapPct: r2(r.avgGapPct), hist: historyFor(r.bars), engine: 'v4',
        why: r.iSc.checks.filter((c) => c.s > 0).sort((a, b) => b.w - a.w).slice(0, 4).map((c) => c.why),
      });
    } else if (r.iSc.dir < 0 && r.btI.sell.trades >= 8) {
      const shortEdge = r.btI.sell.trades >= 8 ? r.btI.sell.avgR : null;
      const factors = {
        technical: r.iSc.quality / 100, backtestEdge: clip((shortEdge ?? r.btI.avgR ?? 0) / 0.3), newsCatalyst: -newsS,
        sector: -sec, marketRegime: -regime, volume: r.vr > 1.5 ? 0.5 : 0, foDelivery: clip(-0.6 * (f?.s || 0)),
      };
      const base = 0.36 * factors.technical + 0.15 * factors.backtestEdge + 0.14 * factors.newsCatalyst + 0.09 * factors.sector + 0.06 * factors.marketRegime + 0.03 * factors.volume + 0.05 * factors.foDelivery;
      const veto = (shortEdge ?? r.btI.avgR ?? 0) <= 0 || factors.newsCatalyst < -0.4 || !!r.corpAction || (f && f.s >= 1);
      if (!veto) shortPicks.push({
        sym: r.sym, ysym: r.ysym, name: NAMES[r.sym] || r.sym, sector: r.sector, price: r2(r.price), d1: r2(r.d1), dir: -1, baseScore: r2(base * 100), pickScore: r2(base * 100),
        group: groupOf(r.price), factors: Object.fromEntries(Object.entries(factors).map(([k, v]) => [k, r2(v)])), ...compact(r.iPlan), backtest: btCompact(r.btI), sideBacktest: r.btI.sell.trades ? { side: 'SELL', trades: r.btI.sell.trades, avgR: r2(r.btI.sell.avgR), winRate: r2(r.btI.sell.winRate) } : null,
        catalysts, ...extras, avgGapPct: r2(r.avgGapPct), hist: historyFor(r.bars), engine: 'v3 short rules',
        why: r.iSc.checks.filter((c) => c.s < 0).sort((a, b) => b.w - a.w).slice(0, 4).map((c) => c.why),
      });
    }
    // Swing: technical + sentiment (+ delivery, F&O, bulk deals)
    const sw = r.sv(r.i, { ...r.swExtra, news: r.news ? newsS : null });
    const sp = swingPlanFrom(sw, r.bars, r.I, r.i, supportResistance(r.bars, r.I.atr[r.i]));
    if (sp.side === 'BUY' && !(r.btS.trades >= 5 && r.btS.avgR <= 0) && !r.corpAction) {
      const edge = r.btS.trades >= 5 ? clip((r.btS.avgR || 0) / 0.4) : 0;
      const score = 0.55 * (sw.quality / 100) + 0.15 * edge + 0.15 * newsS + 0.1 * sec + 0.05 * regime;
      swingPicks.push({
        sym: r.sym, ysym: r.ysym, name: NAMES[r.sym] || r.sym, sector: r.sector, price: r2(r.price), pickScore: r2(score * 100), group: groupOf(r.price), ...compact(sp), tech: r2(sw.tech), sentiment: r2(sw.sentiment),
        backtest: btCompact(r.btS), catalysts, ...extras, engine: 'v4',
        why: sw.checks.filter((c) => c.s > 0).sort((a, b) => b.w - a.w).slice(0, 4).map((c) => `${c.name}: ${c.why}`),
      });
    }
  }
  intradayPicks.sort((a, b) => b.pickScore - a.pickScore);
  shortPicks.sort((a, b) => b.pickScore - a.pickScore);
  swingPicks.sort((a, b) => b.pickScore - a.pickScore);
  // Pools are wider than what's shown: the phone re-ranks with the live pre-market cue and shows up to 6 per group.
  const iGroups = topByGroup(intradayPicks, 9), sGroups = topByGroup(swingPicks, 6);
  const longs = intradayPicks.slice(0, 10), shorts = shortPicks.slice(0, 10), sGroupsShort = topByGroup(shortPicks, 9);

  // New listings (< 260 sessions), mainboard + SME
  const newListings = (await pool(listings.slice(0, 60).map((L) => [L.sym, L]), 3, async ([, L]) => analyseNewListing(L, ctx, session))).filter((x) => x && !x.error)
    .sort((a, b) => (b.quality ?? -1) - (a.quality ?? -1));

  const movers = [...results].sort((a, b) => b.d1 - a.d1);
  const histFile = path.join(OUT, 'history.json');
  const history = fs.existsSync(histFile) ? JSON.parse(fs.readFileSync(histFile, 'utf8')) : { days: [] };
  log('Evaluating previous picks…');
  await evaluateHistory(history, session);
  history.days = history.days.filter((d) => d.session !== session);
  history.days.push({
    session, generatedAt: new Date().toISOString(),
    intraday: [...longs.slice(0, 6), ...shorts.slice(0, 4)].map((p) => ({ sym: p.sym, ysym: p.ysym, side: p.side, style: p.style, chaseMax: p.chaseMax, targetR: p.targetR, entry: p.entry, stop: p.stop, targets: p.targets, quality: p.quality, baseScore: p.baseScore })),
    swing: swingPicks.slice(0, 6).map((p) => ({ sym: p.sym, ysym: p.ysym, side: p.side, headline: p.headline, entry: p.entry, stop: p.stop, targets: p.targets, quality: p.quality })),
  });
  history.days = history.days.slice(-120);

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
    intraday: { longs, shorts, groups: iGroups, shortGroups: sGroupsShort },
    swing: swingPicks.slice(0, 6), swingGroups: sGroups,
    newListings: newListings.slice(0, 20),
    trackRecord: trackRecord(history.days.filter((d) => d.session < session)),
    recentDays: history.days.filter((d) => d.session < session).slice(-10).reverse().map((d) => ({
      session: d.session,
      intraday: d.intraday.map((p) => ({ sym: p.sym, side: p.side, result: p.outcome?.result, r: p.outcome?.r })),
      swing: d.swing.map((p) => ({ sym: p.sym, result: p.outcome?.result, r: p.outcome?.r })),
    })),
    trackDays: trackDays(history.days, session),
    method: 'Intraday buys and sells. Ranking: technical setup quality 36%, backtested edge 15%, news & catalysts 14%, live pre-market global cue 12% (on your phone), sector strength 9%, market trend 6%, F&O & delivery 5%, volume 3%. Swing: technical + sentiment quality 55% (includes delivery trend, F&O build-up, bulk deals), backtested edge 15%, news 15%, sector 10%, market trend 5%.',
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
