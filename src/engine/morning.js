// Phone-side morning enrichment:
//  · live pre-market global cues (US futures, Asian markets, crude, rupee), fetched when the home page opens
//  · each pick's sensitivity (beta) to US and Asian markets, measured from the history the scanner ships
//  · picks re-ranked with the live cue (the 12% "pre-market" factor)
//  · commodities analysed on the phone (international futures in ₹)
import { COMMODITIES, loadCommodity } from './commodities';
import { fetchDaily, splitSession } from './data';
import { align, stats } from './global';
import { addIndicators, supportResistance } from './indicators';
import { intradayScoreV4, pivots, swingScoreV4 } from './signals4';
import { backtestIntraday, ewmaVariance, fastRange, intradayPlanFrom, intradayScore, prepareSwingContext, swingPlanFrom, swingScore } from './strategy';

const clip = (x, a = -1, b = 1) => Math.max(a, Math.min(b, x));
const UA = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36' };
export const CUE_SYMBOLS = [['ES=F', 'US futures (S&P)'], ['NQ=F', 'Nasdaq futures'], ['^N225', 'Nikkei'], ['^KS11', 'KOSPI'], ['^HSI', 'Hang Seng'], ['BZ=F', 'Brent crude'], ['INR=X', 'USD/INR']];

/** Live % change vs the previous session's close (works while the market is trading) */
async function liveQuote(sym) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=15m`, { headers: UA });
  const j = await r.json();
  const res = j.chart.result[0], ts = res.timestamp, cl = res.indicators.quote[0].close;
  const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
  const lastDay = day(ts[ts.length - 1]);
  let prev = res.meta.chartPreviousClose;
  for (let i = ts.length - 1; i >= 0; i--) if (day(ts[i]) !== lastDay && cl[i] != null) { prev = cl[i]; break; }
  const price = res.meta.regularMarketPrice ?? cl.filter((x) => x != null).pop();
  return { sym, price, changePct: (price / prev - 1) * 100, time: res.meta.regularMarketTime ? new Date(res.meta.regularMarketTime * 1000) : null };
}

let cueCache = null;
export async function liveCues() {
  if (cueCache && Date.now() - cueCache.at < 10 * 60e3) return cueCache.data;
  const live = {}, daily = {};
  await Promise.all([
    ...CUE_SYMBOLS.map(([s]) => liveQuote(s).then((q) => (live[s] = q)).catch(() => {})),
    ...['^GSPC', '^N225', '^HSI', '^KS11'].map((s) => fetchDaily(s, '2y').then((d) => (daily[s] = d.bars)).catch(() => {})),
  ]);
  const data = { live, daily, at: new Date() };
  cueCache = { at: Date.now(), data };
  return data;
}

/** Add the live pre-market cue to each intraday pick and re-rank */
export function applyCues(D, cues) {
  if (!D || !cues) return D;
  const sp = cues.daily['^GSPC'];
  const enrich = (p) => {
    if (!p.hist) return p;
    const bars = p.hist.dates.map((d, k) => ({ date: d, c: p.hist.closes[k], o: p.hist.opens[k] }));
    const lastNse = bars[bars.length - 1].date;
    const beta = (sym, mode) => { const b = cues.daily[sym]; if (!b) return null; const a = align(bars, b, mode, 250); const s = stats(a.xs, a.ys); return s ? s.beta : null; };
    const bUS = beta('^GSPC', 'prev') ?? 0;
    const asiaB = ['^N225', '^HSI', '^KS11'].map((s) => beta(s, 'same')).filter((x) => x != null);
    const bAsia = asiaB.length ? asiaB.reduce((s, x) => s + x, 0) / asiaB.length : 0;
    const spFresh = sp && sp[sp.length - 1].date >= lastNse ? (sp[sp.length - 1].c / sp[sp.length - 2].c - 1) * 100 : 0;
    const usMove = spFresh + (cues.live['ES=F']?.changePct ?? 0);
    const asiaLive = ['^N225', '^HSI', '^KS11'].map((s) => cues.live[s]?.changePct).filter((x) => x != null);
    const asiaMove = asiaLive.length ? asiaLive.reduce((s, x) => s + x, 0) / asiaLive.length : 0;
    const cuePct = bUS * usMove + bAsia * asiaMove;
    const cueScore = clip(cuePct / Math.max(0.3, p.avgGapPct || 0.6));
    const d = p.dir || (p.side === 'BUY' ? 1 : -1);
    return {
      ...p, preMarketPct: cuePct, betaUS: bUS, betaAsia: bAsia,
      factors: { ...p.factors, preMarketCue: Math.round(d * cueScore * 100) / 100 },
      pickScore: (p.baseScore ?? p.pickScore) + 12 * d * cueScore,
      cueAgainst: d * cueScore < -0.7,
    };
  };
  const memo = new Map();
  const en = (p) => { if (!memo.has(p.sym)) memo.set(p.sym, enrich(p)); return memo.get(p.sym); };
  const rank = (arr = []) => arr.map(en).sort((a, b) => (a.cueAgainst - b.cueAgainst) || b.pickScore - a.pickScore);
  const groups = D.intraday.groups ? Object.fromEntries(Object.entries(D.intraday.groups).map(([g, arr]) => [g, rank(arr).slice(0, 6)])) : null;
  // Overall best: the strongest across every price group after the live cue
  const pool = groups ? [...new Map([...D.intraday.longs, ...Object.values(D.intraday.groups).flat()].map((p) => [p.sym, p])).values()] : D.intraday.longs;
    const sg = D.intraday.shortGroups ? Object.fromEntries(Object.entries(D.intraday.shortGroups).map(([g, arr]) => [g, rank(arr).slice(0, 6)])) : null;
  return { ...D, intraday: { ...D.intraday, longs: rank(pool).slice(0, 6), shorts: rank(D.intraday.shorts || []).slice(0, 6), groups, shortGroups: sg }, cuesApplied: true };
}

let comCache = null;
export async function commoditySnapshot() {
  if (comCache && Date.now() - comCache.at < 10 * 60e3) return comCache.data;
  const out = await Promise.all(Object.keys(COMMODITIES).map(async (sym) => {
    try {
      const c = await loadCommodity(sym, '2y');
      const { completed: bars } = splitSession(c.bars);
      const I = addIndicators(bars), i = bars.length - 1;
      const P = pivots(bars);
      const s4 = intradayScoreV4(bars, I, i, { P });
      const s3 = intradayScore(bars, I, i);
      const sc = s4.dir > 0 && s4.quality >= 62 ? s4 : s3.dir < 0 ? s3 : { ...s4, dir: 0 };
      const plan = intradayPlanFrom(sc, fastRange(bars, I, i, ewmaVariance(bars)), I.atr[i], bars[i].c, { prevHigh: bars[i].h });
      const sw = swingScoreV4(bars, I, i, { P }, swingScore(bars, I, i, prepareSwingContext(bars, null)));
      const sp = swingPlanFrom(sw, bars, I, i, supportResistance(bars, I.atr[i]));
      const memo = {};
      const bt = backtestIntraday(bars, I, { scorer: (k) => { const x = (memo[k] ??= intradayScoreV4(bars, I, k, { P })); if (x.dir > 0 && x.quality >= 62) return x; const y = intradayScore(bars, I, k); return y.dir < 0 ? y : { ...x, dir: 0 }; } });
      return { sym, ...COMMODITIES[sym], price: c.price, d1: (bars[i].c / bars[i - 1].c - 1) * 100, intraday: plan, swing: sp, backtest: bt };
    } catch {
      return null;
    }
  }));
  const data = out.filter(Boolean);
  comCache = { at: Date.now(), data };
  return data;
}
