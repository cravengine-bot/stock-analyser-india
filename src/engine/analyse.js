import { fetchDaily, fetchIntraday, fetchSummary, googleNews, marketState, splitSession } from './data';
import { globalAnalysis } from './global';
import { addIndicators, candlePatterns, fibonacci, generateSignals, intradayVWAP, supportResistance } from './indicators';
import { COMMODITIES, isCommodity, loadCommodity } from './commodities';
import { SECTOR_INDEX } from './global';
import { exitSignals } from './levels';
import { loadPriceData } from './sources';
import { upstoxIntraday } from './upstox';
import { nseCorporateActions } from './nse';
import { predictRange } from './range';
import { analyseNews, detectCatalysts, marketMood } from './sentiment';
import { backtestIntraday, backtestSwing, ewmaVariance, fastRange, intradayPlanFrom, intradayScore, prepareSwingContext, swingPlanFrom, swingScore, tf15From5m } from './strategy';
import { intradayScoreV4, pivots, swingScoreV4 } from './signals4';
import { fetchMarketData, stockExtras } from './daily';

// Long-only intraday rule (chosen by A/B testing on NSE history): quality gate + market-trend filter
export const INTRADAY_RULE = { minQuality: 62, needRegime: true };
function niftyUpMap(nifty) {
  const m = {};
  if (!nifty?.length) return m;
  const k = 2 / 21; let e = nifty[0].c;
  nifty.forEach((b, j) => { const prev = e; e = b.c * k + e * (1 - k); m[b.date] = j > 20 && b.c > e && e >= prev; });
  return m;
}
// Intraday SELL side: the v3 short rules (A/B on 97 stocks: gated v4 buys + v3 sells = +0.069R/trade vs +0.044R for v3 alone)
function withShorts(sc4, sc3) {
  if (sc4.dir > 0 || !sc3 || sc3.dir >= 0) return sc4;
  return { ...sc3, engine: 'v3 short rules', filtered: undefined };
}
function gateIntraday(sc, date, niftyUp) {
  if (sc.dir <= 0) return sc;
  if (sc.quality < INTRADAY_RULE.minQuality) return { ...sc, dir: 0, filtered: `Quality ${sc.quality.toFixed(0)} is below ${INTRADAY_RULE.minQuality}` };
  if (INTRADAY_RULE.needRegime && niftyUp[date] === false) return { ...sc, dir: 0, filtered: 'Nifty is not in an uptrend — long intraday setups are skipped on such days' };
  return sc;
}

export const biasLabel = (s) => (s >= 40 ? 'Strongly bullish' : s >= 15 ? 'Bullish' : s > -15 ? 'Neutral' : s > -40 ? 'Bearish' : 'Strongly bearish');

const crore = (v) => `₹${(v / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr`;
const x2 = (v) => v.toFixed(2);
const pct = (v) => `${(v * 100).toFixed(1)}%`;
const inr = (v) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const FIELDS = [
  ['Sector', 'sector', String], ['Industry', 'industry', String], ['Market cap', 'marketCap', crore],
  ['P/E (TTM)', 'trailingPE', x2], ['Forward P/E', 'forwardPE', x2], ['Price / Book', 'priceToBook', x2],
  ['EV / EBITDA', 'enterpriseToEbitda', x2], ['EPS (TTM)', 'trailingEps', inr], ['Book value', 'bookValue', inr],
  ['ROE', 'returnOnEquity', pct], ['ROA', 'returnOnAssets', pct], ['Profit margin', 'profitMargins', pct],
  ['Operating margin', 'operatingMargins', pct], ['Revenue growth', 'revenueGrowth', pct], ['Earnings growth', 'earningsGrowth', pct],
  ['Debt / Equity', 'debtToEquity', (v) => (v / 100).toFixed(2)], ['Current ratio', 'currentRatio', x2],
  ['Dividend yield', 'dividendYield', (v) => (v > 0.3 ? `${v.toFixed(2)}%` : pct(v))], ['Beta', 'beta', x2],
  ['Promoter/insider holding', 'heldPercentInsiders', pct], ['Institutional holding', 'heldPercentInstitutions', pct],
  ['Analyst target (mean)', 'targetMeanPrice', inr], ['Analyst view', 'recommendationKey', (v) => String(v).replace('_', ' ')],
  ['No. of analysts', 'numberOfAnalystOpinions', String],
];

function fundamentals(info, price) {
  const table = FIELDS.filter(([, k]) => info[k] != null && info[k] !== '').map(([label, k, f]) => ({ label, value: f(info[k]) }));
  const pts = [], notes = [];
  const add = (good, bad, g, b) => {
    if (good) { pts.push(1); notes.push({ ok: true, text: g }); } else if (bad) { pts.push(-1); notes.push({ ok: false, text: b }); }
  };
  const g = (k) => info[k];
  if (g('returnOnEquity') != null) add(g('returnOnEquity') > 0.15, g('returnOnEquity') < 0.08, `High ROE (${pct(g('returnOnEquity'))})`, `Low ROE (${pct(g('returnOnEquity'))})`);
  if (g('debtToEquity') != null) { const de = g('debtToEquity') / 100; add(de < 0.5, de > 1.5, `Low leverage (D/E ${de.toFixed(2)})`, `High leverage (D/E ${de.toFixed(2)})`); }
  if (g('profitMargins') != null) add(g('profitMargins') > 0.12, g('profitMargins') < 0.03, 'Healthy profit margin', 'Thin profit margin');
  if (g('revenueGrowth') != null) add(g('revenueGrowth') > 0.1, g('revenueGrowth') < 0, 'Revenue growing >10%', 'Revenue shrinking');
  if (g('earningsGrowth') != null) add(g('earningsGrowth') > 0.12, g('earningsGrowth') < 0, 'Earnings growing >12%', 'Earnings declining');
  if (g('trailingPE') != null) add(g('trailingPE') > 0 && g('trailingPE') < 20, g('trailingPE') > 60 || g('trailingPE') < 0, `Reasonable P/E (${x2(g('trailingPE'))})`, `Expensive / loss-making P/E (${x2(g('trailingPE'))})`);
  if (g('priceToBook') != null) add(g('priceToBook') < 3, g('priceToBook') > 10, 'Moderate price-to-book', 'Very high price-to-book');
  if (g('currentRatio') != null) add(g('currentRatio') > 1.5, g('currentRatio') < 1, 'Comfortable liquidity', 'Current ratio below 1');
  if (g('targetMeanPrice') && price) { const up = g('targetMeanPrice') / price - 1; add(up > 0.1, up < -0.05, `Analyst target ${(up * 100).toFixed(0)}% above price`, `Analyst target ${(up * 100).toFixed(0)}% vs price`); }
  return { table, notes, score: pts.length ? (100 * pts.reduce((s, x) => s + x, 0)) / pts.length : 0 };
}

function riskReturn(bars, nifty) {
  const c = bars.map((b) => b.c), n = c.length;
  const out = { returns: [] };
  for (const [label, k] of [['1D', 1], ['1W', 5], ['1M', 21], ['3M', 63], ['6M', 126], ['1Y', 252], ['3Y', 740]]) {
    if (n > k) out.returns.push({ label, value: (c[n - 1] / c[n - 1 - k] - 1) * 100 });
  }
  const r = c.slice(1).map((x, i) => x / c[i] - 1).slice(-252);
  const m = r.reduce((s, x) => s + x, 0) / r.length;
  const sd = Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1));
  out.vol = sd * Math.sqrt(252) * 100;
  out.sharpe = ((m - 0.065 / 252) / sd) * Math.sqrt(252);
  let peak = -Infinity, mdd = 0;
  for (const x of c.slice(-252)) { peak = Math.max(peak, x); mdd = Math.min(mdd, x / peak - 1); }
  out.maxDD = mdd * 100;
  out.var95 = [...r].sort((a, b) => a - b)[Math.floor(r.length * 0.05)] * 100;
  const yr = bars.slice(-252);
  out.hi52 = Math.max(...yr.map((b) => b.h));
  out.lo52 = Math.min(...yr.map((b) => b.l));
  out.pos52 = ((c[n - 1] - out.lo52) / (out.hi52 - out.lo52)) * 100;
  if (nifty?.length > 60) {
    const nm = Object.fromEntries(nifty.map((b) => [b.date, b.c]));
    const pairs = [];
    for (let i = 1; i < bars.length; i++) {
      const a = nm[bars[i].date], b = nm[bars[i - 1].date];
      if (a && b) pairs.push([bars[i].c / bars[i - 1].c - 1, a / b - 1]);
    }
    const p = pairs.slice(-252);
    const mx = p.reduce((s, q) => s + q[0], 0) / p.length, my = p.reduce((s, q) => s + q[1], 0) / p.length;
    let cov = 0, vx = 0, vy = 0;
    for (const [x, y] of p) { cov += (x - mx) * (y - my); vx += (x - mx) ** 2; vy += (y - my) ** 2; }
    out.beta = cov / vy;
    out.corr = cov / Math.sqrt(vx * vy);
  }
  return out;
}

const sliceI = (I, n) => Object.fromEntries(Object.entries(I).map(([k, a]) => [k, Array.isArray(a) ? a.slice(0, n) : a]));

export async function analyse(symbol, onStep = () => {}, opts = {}) {
  const commodity = isCommodity(symbol);
  onStep(commodity ? 'Fetching commodity prices…' : 'Fetching prices from NSE, BSE & Yahoo…');
  const [px, niftyRes, vixRes, M] = await Promise.all([
    commodity ? loadCommodity(symbol) : loadPriceData(symbol),
    fetchDaily('^NSEI', '3y').catch(() => null),
    fetchDaily('^INDIAVIX', '3mo').catch(() => null),
    commodity ? Promise.resolve(null) : fetchMarketData().catch(() => null),
  ]);
  const { bars, meta, price, check } = px;
  // New listings (< 260 sessions) get a short-history mode instead of an error
  const newListing = !commodity && bars.length < 260 ? { days: bars.length, badge: `New listing — ${bars.length} of 260 days`, listingOpen: bars[0].o, listingHigh: bars[0].h, listingLow: bars[0].l, listedOn: bars[0].date } : null;
  if (bars.length < 15) {
    const e = new Error(`Listed only ${bars.length} sessions ago — too new for indicator analysis. Key levels: listing-day high ₹${bars[0]?.h?.toFixed(2)}, low ₹${bars[0]?.l?.toFixed(2)}.`);
    e.newListing = newListing; throw e;
  }
  const extras = commodity ? null : stockExtras(M, symbol);
  const nifty = niftyRes?.bars || null;
  onStep('Fetching fundamentals & intraday…');
  const [info, intraday] = await Promise.all([commodity ? Promise.resolve({}) : fetchSummary(symbol), upstoxIntraday(symbol).catch(() => []).then((u) => (u.length ? u : fetchIntraday(symbol)))]); // Upstox real-time candles, Yahoo as backup
  const sectorSym = SECTOR_INDEX[info.sector]?.[0];
  const sectorBars = sectorSym ? (await fetchDaily(sectorSym, '1y').catch(() => null))?.bars : null;

  onStep('Running technical analysis…');
  const I = addIndicators(bars);
  const { completed, live, target } = splitSession(bars);
  const nC = completed.length;
  const Ic = live ? sliceI(I, nC) : I;
  const { signals, score: techScore } = generateSignals(completed, Ic);
  const sr = supportResistance(bars, I.atr[I.atr.length - 1]);
  const patterns = candlePatterns(completed);
  const fib = fibonacci(bars);
  const vwapLine = intraday.length ? intradayVWAP(intraday) : [];
  const tf15 = commodity ? null : tf15From5m(intraday);

  let glob = null;
  if (!commodity) {
    onStep('Checking global markets…');
    glob = await globalAnalysis(bars, info.sector, completed[nC - 1].date).catch(() => null);
  }

  onStep('Training neural networks (ANN + LSTM)…');
  await new Promise((r) => setTimeout(r, 30)); // let the progress message render
  let mktRet = null;
  if (nifty) {
    const nm = Object.fromEntries(nifty.map((b) => [b.date, b.c]));
    mktRet = completed.map((b, i) => {
      const cur = nm[b.date], prev = i > 0 ? nm[completed[i - 1].date] : null;
      return cur && prev ? Math.log(cur / prev) : 0;
    });
  }
  const gapHint = glob?.cue && glob.cue.r2Test > 0.02 ? glob.cue.gapPct / 100 : 0;
  let range;
  try {
    range = predictRange(completed, Ic, live, mktRet, target, gapHint, newListing ? { neural: false, lstm: false } : { neural: opts.neural !== false, lstm: opts.lstm !== false });
    if (![range.low, range.high, range.wideLow, range.wideHigh].every(Number.isFinite)) throw new Error('range');
  } catch {
    const f = fastRange(completed, Ic, nC - 1, ewmaVariance(completed));
    range = { targetDate: target, anchor: completed[nC - 1].c, anchorType: 'previous close', prevClose: completed[nC - 1].c, cueGapPct: 0, gapPct: null, ...f, estimates: {}, weights: {}, pivots: null, neural: null, sigmaPct: null, atr: Ic.atr[nC - 1], ml: null, realized: null, short: true };
  }

  onStep('Reading the news…');
  const name = info.longName || meta.longName || meta.shortName || symbol.split('.')[0];
  const clean = name.replace(/\b(Limited|Ltd\.?)\b/gi, '').replace(/\(.*\)/, '').trim();
  const queries = commodity ? [COMMODITIES[symbol].news, `${COMMODITIES[symbol].name} MCX`] : [`"${clean}" stock`, `${symbol.split('.')[0]} share price`];
  const [n1, n2] = await Promise.all(queries.map((q) => googleNews(q)));
  const news = analyseNews([...n1, ...n2]);
  const catalysts = detectCatalysts(news.articles);
  const byDate = Object.fromEntries(bars.map((b) => [b.date, b.c]));
  const mood = marketMood(nifty, vixRes?.bars, byDate);

  const fund = fundamentals(info, price);
  const risk = riskReturn(bars, nifty);
  const newsScore = (news.score * 100 * Math.min(news.articles.length, 10)) / 10;
  const globalScore = glob?.cue ? Math.max(-100, Math.min(100, (glob.cue.gapPct / Math.max(glob.cue.avgAbsGapPct, 0.1)) * 50)) : 0;
  const combined = Math.max(-100, Math.min(100, 0.4 * techScore + 0.2 * newsScore + 0.1 * (mood.score || 0) * 100 + 0.1 * globalScore + 0.2 * fund.score));
  const prevClose = completed[nC - (live ? 1 : 2)].c;
  const atrNow = Ic.atr[nC - 1];

  onStep('Building intraday & swing plans, backtesting…');
  // Intraday = pure technicals (daily + 15-min + live opening range when the market is open)
  const todayIst = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const liveInfo = live && tf15 && tf15.date === todayIst ? { open: tf15.open, orbHigh: tf15.orbHigh, orbLow: tf15.orbLow, price } : live ? { open: live.o } : null;
  const tf15Prev = tf15 && tf15.date !== todayIst ? tf15 : null;
  const niftyByDate = nifty && !commodity ? Object.fromEntries(nifty.map((b) => [b.date, b.c])) : null;
  const niftyUp = commodity ? {} : niftyUpMap(nifty);
  const vixNow = vixRes?.bars?.length ? vixRes.bars[vixRes.bars.length - 1].c : undefined;
  const P = pivots(completed, newListing ? 2 : 3);
  const iSc = withShorts(
    gateIntraday(intradayScoreV4(completed, Ic, nC - 1, { P, tf15: tf15Prev, live: liveInfo, niftyByDate, vix: vixNow, deliveryPct: extras?.delivery?.pct, deliveryAvg: extras?.delivery?.avg }), completed[nC - 1].date, niftyUp),
    intradayScore(completed, Ic, nC - 1, { tf15: tf15Prev, live: liveInfo }));
  const intradayPlan = intradayPlanFrom(iSc, range, atrNow, price, { prevHigh: completed[nC - 1].h });
  if (iSc.filtered) intradayPlan.filtered = iSc.filtered;
  if (commodity) intradayPlan.timing = 'MCX trades about 9:00 AM–11:30 PM; levels use the international daily range, so treat them as approximate for MCX.';
  // Swing = technical + sentiment
  const ctx = prepareSwingContext(completed, nifty);
  let sectorRs = null;
  if (sectorBars && sectorBars.length > 70) {
    const sb = Object.fromEntries(sectorBars.map((b) => [b.date, b.c]));
    const d0 = completed[nC - 64]?.date, d1 = completed[nC - 1].date;
    if (sb[d0] && sb[d1]) sectorRs = completed[nC - 1].c / completed[nC - 64].c / (sb[d1] / sb[d0]) - 1;
  }
  let earningsSoon = null;
  const now = Date.now() / 1000;
  const ed = (info.earningsDate || []).find((t) => t > now - 86400 && t < now + 15 * 86400);
  if (ed) earningsSoon = new Date(ed * 1000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  const swingExtra = {
    P, vix: vixNow, deliveryTrend: extras?.delivery?.trend, bulkDeal: extras?.deals?.signal || 0,
    foSignal: extras?.fo?.buildup ? { s: extras.fo.s, label: `${extras.fo.buildup} (futures OI ${extras.fo.oiChgPct > 0 ? '+' : ''}${extras.fo.oiChgPct}%)` } : null,
  };
  const sSc = swingScoreV4(completed, Ic, nC - 1, swingExtra, swingScore(completed, Ic, nC - 1, {
    ...ctx, sectorRs, news: news.articles.length ? Math.max(-1, Math.min(1, news.score * 2 + catalysts.score * 0.5)) : null,
    global: glob?.cue ? globalScore / 100 : null, fund: commodity || !fund.table.length ? null : fund.score / 100, earningsSoon,
  }));
  let swingPlan = swingPlanFrom(sSc, completed, Ic, nC - 1, sr);
  if (newListing && nC < 50) swingPlan = { ...swingPlan, side: 'WAIT', headline: 'Swing plan after ~50 sessions of trading', entry: null, stop: null, targets: [], rr: null, note: `Only ${nC} sessions of history — trend and swing levels are not reliable yet.` };
  // Official NSE corporate actions: a split/bonus/rights ex-date changes the price basis and invalidates levels
  let corpActions = [];
  if (!commodity && symbol.endsWith('.NS')) {
    try {
      const to = new Date(Date.now() + 21 * 864e5 + 19800000).toISOString().slice(0, 10);
      const acts = await nseCorporateActions(symbol, todayIst, to);
      corpActions = acts.filter((a) => /split|bonus|rights|demerger|consolidation|arrangement/i.test(`${a.actionType} ${a.purpose}`));
    } catch {}
  }
  const exOnTarget = corpActions.find((a) => a.exDate === target);
  if (exOnTarget) {
    Object.assign(intradayPlan, { side: 'NO TRADE', headline: `${exOnTarget.purpose} — ex-date ${exOnTarget.exDate}`, entry: null, stop: null, targets: [], rr: null,
      note: `The stock goes ex-${exOnTarget.purpose.toLowerCase()} on this session, so its price will adjust (factor ${exOnTarget.adjustmentFactor ?? '?'}). All levels from earlier prices are invalid — wait for the adjusted price.` });
  }
  if (corpActions.length) {
    swingPlan = { ...swingPlan, side: 'WAIT', headline: `Corporate action ahead: ${corpActions.map((a) => `${a.purpose} (ex ${a.exDate})`).join(', ')}`, entry: null, stop: null, targets: [], rr: null,
      note: 'A split/bonus/rights ex-date falls inside the swing window; price levels will change on that date. Reassess after the ex-date.' };
  }
  const memoI = {};
  const scorerI = (k) => (memoI[k] ??= withShorts(gateIntraday(intradayScoreV4(completed, Ic, k, { P, niftyByDate }), completed[k].date, niftyUp), intradayScore(completed, Ic, k)));
  const scorerS = (k) => swingScoreV4(completed, Ic, k, { P }, swingScore(completed, Ic, k, { weekly: ctx.weekly, wEma: ctx.wEma, niftyByDate }));
  const backtest = newListing
    ? { intraday: { trades: 0, note: 'New listing — not enough history to backtest' }, swing: { trades: 0, note: 'New listing — not enough history to backtest' } }
    : { intraday: backtestIntraday(completed, Ic, { scorer: scorerI }), swing: backtestSwing(completed, Ic, ctx, { scorer: scorerS }) };
  const plans = { intraday: intradayPlan, swing: swingPlan, exits: exitSignals(completed, Ic, range) };

  return {
    symbol, name: commodity ? `${COMMODITIES[symbol].name} (${COMMODITIES[symbol].unit})` : name, commodity,
    exchange: commodity ? 'Commodity (international, ₹)' : symbol.endsWith('.BO') ? 'BSE' : 'NSE', sector: commodity ? null : info.sector, summary: info.longBusinessSummary,
    marketState: marketState(), asOf: new Date(), price, changePct: (price / prevClose - 1) * 100, prevClose,
    bars, I, intraday, vwapLine, tf15, signals, techScore, techLabel: biasLabel(techScore), ...sr, patterns, fib, range, plans, backtest,
    news, newsScore, catalysts, mood, fund, risk, global: glob, globalScore, check, earningsSoon, sectorRs, corpActions,
    combined, combinedLabel: biasLabel(combined), newListing, extras, iScore: iSc, sScore: sSc, engine: 'v4',
  };
}
