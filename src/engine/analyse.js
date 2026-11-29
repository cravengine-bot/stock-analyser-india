import { fetchDaily, fetchIntraday, fetchSummary, googleNews, marketState, splitSession } from './data';
import { globalAnalysis } from './global';
import { addIndicators, candlePatterns, fibonacci, generateSignals, intradayVWAP, supportResistance } from './indicators';
import { exitSignals, intradayPlan, swingPlan } from './levels';
import { loadPriceData } from './sources';
import { predictRange } from './range';
import { analyseNews, marketMood } from './sentiment';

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

export async function analyse(symbol, onStep = () => {}) {
  onStep('Fetching prices from NSE, BSE & Yahoo…');
  const [{ bars, meta, price, check }, niftyRes, vixRes] = await Promise.all([
    loadPriceData(symbol),
    fetchDaily('^NSEI', '3y').catch(() => null),
    fetchDaily('^INDIAVIX', '3mo').catch(() => null),
  ]);
  if (bars.length < 150) throw new Error(`Only ${bars.length} days of history — need at least 150.`);
  const nifty = niftyRes?.bars || null;
  onStep('Fetching fundamentals & intraday…');
  const [info, intraday] = await Promise.all([fetchSummary(symbol), fetchIntraday(symbol)]);

  onStep('Running technical analysis…');
  const I = addIndicators(bars);
  const { completed, live, target } = splitSession(bars);
  const Ic = live ? Object.fromEntries(Object.entries(I).map(([k, a]) => [k, a.slice(0, -1)])) : I;
  const { signals, score: techScore } = generateSignals(completed, Ic);
  const sr = supportResistance(bars, I.atr[I.atr.length - 1]);
  const patterns = candlePatterns(completed);
  const fib = fibonacci(bars);
  const vwapLine = intraday.length ? intradayVWAP(intraday) : [];

  onStep('Checking global markets…');
  const nseLast = completed[completed.length - 1].date;
  const glob = await globalAnalysis(bars, info.sector, nseLast).catch(() => null);

  onStep('Forecasting the day’s range…');
  let mktRet = null;
  if (nifty) {
    const nm = Object.fromEntries(nifty.map((b) => [b.date, b.c]));
    mktRet = completed.map((b, i) => {
      const cur = nm[b.date], prev = i > 0 ? nm[completed[i - 1].date] : null;
      return cur && prev ? Math.log(cur / prev) : 0;
    });
  }
  const gapHint = glob?.cue && glob.cue.r2Test > 0.02 ? glob.cue.gapPct / 100 : 0;
  const range = predictRange(completed, Ic, live, mktRet, target, gapHint);

  onStep('Reading the news…');
  const name = info.longName || meta.longName || meta.shortName || symbol.split('.')[0];
  const clean = name.replace(/\b(Limited|Ltd\.?)\b/gi, '').trim();
  const [n1, n2] = await Promise.all([googleNews(`"${clean}" stock`), googleNews(`${symbol.split('.')[0]} share price`)]);
  const news = analyseNews([...n1, ...n2]);
  const byDate = Object.fromEntries(bars.map((b) => [b.date, b.c]));
  const mood = marketMood(nifty, vixRes?.bars, byDate);

  const fund = fundamentals(info, price);
  const risk = riskReturn(bars, nifty);
  const newsScore = (news.score * 100 * Math.min(news.articles.length, 10)) / 10;
  const globalScore = glob?.cue ? Math.max(-100, Math.min(100, (glob.cue.gapPct / Math.max(glob.cue.avgAbsGapPct, 0.1)) * 50)) : 0;
  const combined = Math.max(-100, Math.min(100, 0.4 * techScore + 0.2 * newsScore + 0.1 * (mood.score || 0) * 100 + 0.1 * globalScore + 0.2 * fund.score));
  const prevClose = completed[completed.length - (live ? 1 : 2)].c;
  const atrNow = I.atr[I.atr.length - 1];

  const plans = {
    intraday: intradayPlan({ range, atr: atrNow, bias: combined, price, vwap: vwapLine[vwapLine.length - 1] }),
    swing: swingPlan({ bars, I, support: sr.support, resistance: sr.resistance, atr: atrNow, techScore }),
    exits: exitSignals(completed, Ic, range),
  };

  return {
    symbol, name, exchange: symbol.endsWith('.BO') ? 'BSE' : 'NSE', sector: info.sector, summary: info.longBusinessSummary,
    marketState: marketState(), asOf: new Date(), price, changePct: (price / prevClose - 1) * 100, prevClose,
    bars, I, intraday, vwapLine, signals, techScore, techLabel: biasLabel(techScore), ...sr, patterns, fib, range, plans,
    news, newsScore, mood, fund, risk, global: glob, globalScore, check,
    combined, combinedLabel: biasLabel(combined),
  };
}
