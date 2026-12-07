// Strategy engine shared by the app and the morning scanner.
//  · Intraday: PURE technical analysis (multi-timeframe trend, CPR, closing strength, volume,
//    VWAP, momentum, opening-range confirmation). Produces a direction score, a 0–100 setup
//    quality and a plan with entry / stop / targets — or "No trade" when signals disagree.
//  · Swing: technical (weekly + daily trend, relative strength, volume, momentum) blended
//    with sentiment (news, global cues, fundamentals) and an earnings-date blackout.
//  · Backtests: the same rules replayed day by day over ~2 years (no look-ahead).

// NSE tick size is ₹0.05 for almost all stocks: round every price level to a valid tick
const r2 = (x) => (isFinite(x) ? Math.round(Math.round(x * 20) / 20 * 100) / 100 : x);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

// ---------------------------------------------------------------- helpers
export function cpr(h, l, c) {
  const P = (h + l + c) / 3, BC = (h + l) / 2, TC = 2 * P - BC;
  const top = Math.max(TC, BC), bot = Math.min(TC, BC);
  return { P, TC: top, BC: bot, widthPct: ((top - bot) / P) * 100, R1: 2 * P - l, S1: 2 * P - h, R2: P + (h - l), S2: P - (h - l) };
}

export function weeklyBars(bars) {
  const out = [];
  let cur = null, key = null;
  for (const b of bars) {
    const d = new Date(b.date + 'T00:00:00Z');
    const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
    if (monday !== key) {
      if (cur) out.push(cur);
      key = monday;
      cur = { date: b.date, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v };
    } else {
      cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v; cur.date = b.date;
    }
  }
  if (cur) out.push(cur);
  return out;
}

const emaArr = (a, n) => { const k = 2 / (n + 1); const o = [a[0]]; for (let i = 1; i < a.length; i++) o.push(a[i] * k + o[i - 1] * (1 - k)); return o; };

/** Weekly trend as of daily index i (uses only completed data up to i) */
function weeklyTrendAt(weekly, wEma, date) {
  let k = weekly.length - 1;
  while (k > 0 && weekly[k].date > date) k--;
  if (k < 21) return 0;
  const up = weekly[k].c > wEma[k] && wEma[k] > wEma[k - 3];
  const dn = weekly[k].c < wEma[k] && wEma[k] < wEma[k - 3];
  return up ? 1 : dn ? -1 : 0;
}

// Fast range estimate (no ML) — used inside backtests and the scanner
export function fastRange(bars, I, i, ewmaVar) {
  const b = bars[i], pc = b.c;
  const ku = [], kd = [];
  for (let j = Math.max(26, i - 120); j <= i; j++) {
    const ap = I.atr[j - 1] / bars[j - 1].c;
    if (!(ap > 0)) continue;
    ku.push((bars[j].h / bars[j - 1].c - 1) / ap);
    kd.push((1 - bars[j].l / bars[j - 1].c) / ap);
  }
  if (!ku.length || !Number.isFinite(I.atr[i]) || !Number.isFinite(ewmaVar[i])) {
    // short history (new listings): average daily high/low distance from the previous close
    let up = 0, dn = 0, n = 0;
    for (let j = Math.max(1, i - 20); j <= i; j++) { up += bars[j].h / bars[j - 1].c - 1; dn += 1 - bars[j].l / bars[j - 1].c; n++; }
    const u = n ? up / n : 0.015, d = n ? dn / n : 0.015;
    return { low: pc * (1 - d), high: pc * (1 + u), wideLow: pc * (1 - 2 * d), wideHigh: pc * (1 + 2 * u) };
  }
  ku.sort((x, y) => x - y); kd.sort((x, y) => x - y);
  const mu = ku[Math.floor(ku.length / 2)], md = kd[Math.floor(kd.length / 2)];
  const atrPct = I.atr[i] / pc;
  const atrR = [pc * (1 - md * atrPct), pc * (1 + mu * atrPct)];
  const exc = 0.798 * Math.sqrt(ewmaVar[i]);
  const volR = [pc * Math.exp(-exc), pc * Math.exp(exc)];
  const C = cpr(b.h, b.l, b.c);
  const cam = [pc - ((b.h - b.l) * 1.1) / 4, pc + ((b.h - b.l) * 1.1) / 4];
  const low = 0.4 * atrR[0] + 0.3 * volR[0] + 0.15 * C.S1 + 0.15 * cam[0];
  const high = 0.4 * atrR[1] + 0.3 * volR[1] + 0.15 * C.R1 + 0.15 * cam[1];
  return { low, high, wideLow: pc * Math.exp(-2 * exc), wideHigh: pc * Math.exp(2 * exc) };
}

export function ewmaVariance(bars) {
  const v = new Array(bars.length).fill(NaN);
  let s = 0;
  for (let i = 1; i < Math.min(31, bars.length); i++) s += Math.log(bars[i].c / bars[i - 1].c) ** 2 / 30;
  for (let i = 31; i < bars.length; i++) { s = 0.94 * s + 0.06 * Math.log(bars[i].c / bars[i - 1].c) ** 2; v[i] = s; }
  for (let i = 0; i < Math.min(31, bars.length); i++) v[i] = s;
  return v;
}

// ---------------------------------------------------------------- INTRADAY (pure technical)
/**
 * Score the NEXT session using data up to and including day i.
 * tf15 (optional): {close, ema20, vwap} from the latest session's 15-min candles.
 * live (optional): {open, orbHigh, orbLow, price} once today's session is running.
 */
export function intradayScore(bars, I, i, { tf15, live } = {}) {
  const b = bars[i], c = b.c;
  const C = cpr(b.h, b.l, b.c);
  const checks = [];
  const add = (name, s, w, why) => checks.push({ name, s, w, why });

  const e21 = I.ema21[i], e50 = I.ema50[i];
  add('Daily trend (EMA 21/50)', c > e21 && e21 > e50 ? 1 : c < e21 && e21 < e50 ? -1 : 0, 1.5,
    c > e21 && e21 > e50 ? 'Price above rising short-term averages' : c < e21 && e21 < e50 ? 'Price below falling short-term averages' : 'Averages mixed');
  add('Supertrend', I.stDir[i], 1.2, I.stDir[i] > 0 ? 'Supertrend green' : 'Supertrend red');
  const mh = I.macdHist[i], mhp = I.macdHist[i - 1];
  add('MACD momentum', mh > 0 && mh > mhp ? 1 : mh < 0 && mh < mhp ? -1 : 0, 1, mh > 0 ? (mh > mhp ? 'Positive and rising' : 'Positive but fading') : mh < mhp ? 'Negative and falling' : 'Negative but improving');
  const r = I.rsi[i];
  add('RSI (14)', r >= 55 && r <= 72 ? 1 : r >= 28 && r <= 45 ? -1 : r > 78 ? -0.5 : r < 22 ? 0.5 : 0, 1, `RSI ${r.toFixed(0)}${r > 78 ? ' — stretched' : r < 22 ? ' — deeply oversold' : ''}`);
  add('Close vs CPR', c > C.TC ? 1 : c < C.BC ? -1 : 0, 1, c > C.TC ? 'Closed above the central pivot range' : c < C.BC ? 'Closed below the central pivot range' : 'Closed inside CPR');
  const clv = (c - b.l) / (b.h - b.l || 1);
  add('Closing strength', clv > 0.7 ? 1 : clv < 0.3 ? -1 : 0, 1, `Closed in the ${clv > 0.7 ? 'top' : clv < 0.3 ? 'bottom' : 'middle'} ${clv > 0.7 || clv < 0.3 ? '30%' : 'part'} of the day's range`);
  const vr = b.v / (I.volSma20[i] || 1), dayDir = c > bars[i - 1].c ? 1 : -1;
  add('Volume confirmation', vr > 1.3 ? dayDir : 0, 1, vr > 1.3 ? `${vr.toFixed(1)}× average volume on an ${dayDir > 0 ? 'up' : 'down'} day` : `${vr.toFixed(1)}× average volume`);
  add('20-day VWAP', isFinite(I.vwap20[i]) ? (c > I.vwap20[i] ? 1 : -1) : 0, 0.8, c > I.vwap20[i] ? 'Above volume-weighted average' : 'Below volume-weighted average');
  const adxOk = I.adx[i] > 20;
  add('ADX direction', adxOk ? (I.pdi[i] > I.mdi[i] ? 1 : -1) : 0, 0.8, adxOk ? `Trend strength ${I.adx[i].toFixed(0)}, ${I.pdi[i] > I.mdi[i] ? 'buyers' : 'sellers'} in control` : 'No clear trend (ADX < 20)');
  const ha = [I.haBull[i - 1], I.haBull[i]];
  add('Heikin-Ashi', ha[0] && ha[1] ? 1 : !ha[0] && !ha[1] ? -1 : 0, 0.7, ha[1] ? 'Bullish candles' : 'Bearish candles');
  if (tf15) {
    const s = tf15.close > tf15.ema20 && tf15.close > tf15.vwap ? 1 : tf15.close < tf15.ema20 && tf15.close < tf15.vwap ? -1 : 0;
    add('15-min chart (last session)', s, 1.2, s > 0 ? 'Above 15-min EMA20 and VWAP' : s < 0 ? 'Below 15-min EMA20 and VWAP' : 'Mixed on 15-min');
  }
  if (live && isFinite(live.open)) {
    const g = live.open > C.TC ? 1 : live.open < C.BC ? -1 : 0;
    add('Open vs CPR (today)', g, 1.3, g > 0 ? 'Opened above CPR' : g < 0 ? 'Opened below CPR' : 'Opened inside CPR');
    if (isFinite(live.orbHigh)) {
      const o = live.price > live.orbHigh ? 1 : live.price < live.orbLow ? -1 : 0;
      add('15-min opening range', o, 1.3, o > 0 ? 'Broke above opening range' : o < 0 ? 'Broke below opening range' : 'Still inside opening range');
    }
  }

  const tw = checks.reduce((s, x) => s + x.w, 0);
  const score = checks.reduce((s, x) => s + x.s * x.w, 0) / tw; // −1 … 1
  const dir = Math.sign(score);
  const voted = checks.filter((x) => x.s !== 0);
  const agree = voted.length ? voted.filter((x) => Math.sign(x.s) === dir).length / voted.length : 0;
  const narrow = C.widthPct < 0.25; // narrow CPR → trending day more likely
  const nr7 = (() => { const rng = (k) => bars[k].h - bars[k].l; for (let k = i - 6; k < i; k++) if (rng(k) <= rng(i)) return false; return true; })();
  let quality = 100 * (0.55 * Math.abs(score) + 0.45 * agree);
  if (narrow) quality += 5;
  if (nr7) quality += 3;
  if (I.atr[i] / c < 0.006) quality -= 10; // too quiet to trade intraday
  quality = clamp(quality, 0, 100);
  const trade = Math.abs(score) >= 0.25 && quality >= 55;
  return { score: score * 100, quality, agree, dir: trade ? dir : 0, checks, cpr: C, narrowCpr: narrow, nr7 };
}

// targetMode (Target 1 placement), chosen by A/B test on NSE history:
//  'base'      T1 = max(entry + 1.5R, min(predicted high, entry + 2.5R))  (can sit above the predicted high)
//  'noStretch' as base, but NO TRADE when the predicted high is below entry + 1.5R
//  'closer'    T1 = predicted high, kept between entry + 1R and entry + 2.5R; NO TRADE if the predicted high is below entry + 1R
//  'near'      T1 = entry + 1R
export function intradayPlanFrom(sc, rng, atr, price, { style = 'dip', prevHigh, targetR = null, shorts = true, targetMode = 'base' } = {}) {
  const { cpr: C } = sc;
  const span = rng.high - rng.low;
  const base = { kind: 'Intraday', quality: sc.quality, score: sc.score, checks: sc.checks, cpr: C, narrowCpr: sc.narrowCpr,
    timing: 'Enter 9:30–11:30 AM after the first 15-min candle confirms; square off by 3:15 PM.' };
  if (sc.dir > 0 && style === 'breakout' && isFinite(prevHigh)) {
    // Optional breakout style (buy-stop above yesterday's high). Not the default: on daily-bar
    // backtests it lost money, because the stop sits close to the trigger.
    const entry = r2(prevHigh + 0.05 * atr), stop = r2(entry - 0.5 * atr), risk = entry - stop;
    const t1 = r2(entry + (targetR || 1.5) * risk), t2 = r2(entry + Math.max(3, (targetR || 1.5) + 1) * risk);
    const chaseMax = r2(entry + 0.3 * atr);
    return { ...base, side: 'BUY', style: 'breakout', headline: 'Buy above yesterday\'s high (breakout)', entry, entryZone: [entry, chaseMax], stop, targets: [t1, t2], rr: (t1 - entry) / risk,
      targetR, chaseMax, exitRule: targetR ? `Book at ₹${t1}; otherwise square off by 3:15 PM` : `Hold until 3:15 PM (stop ₹${stop}); ₹${t1} / ₹${t2} are booking levels if you prefer to take profit early`,
      timing: 'Place a buy-stop order at the entry; it triggers only if the breakout happens. Square off by 3:15 PM.',
      note: `Bullish setup (${sc.checks.filter((x) => x.s > 0).length}/${sc.checks.length} checks agree). Buy only if price trades above ₹${entry} (yesterday's high ₹${r2(prevHigh)}); skip if it opens above ₹${chaseMax}. Stop ₹${stop}.` };
  }
  if (sc.dir > 0) {
    const entry = r2(clamp(C.TC, rng.low + 0.15 * span, rng.low + 0.55 * span));
    const risk = clamp(entry - (Math.min(C.BC, rng.low) - 0.1 * atr), 0.3 * atr, 0.6 * atr);
    const stop = r2(entry - risk);
    const room = rng.high - entry; // how far the predicted high is above the entry
    const tooShort = (targetMode === 'noStretch' && room < 1.5 * risk) || (targetMode === 'closer' && room < 1 * risk);
    const t1 = tooShort ? null : r2(targetMode === 'closer' ? clamp(rng.high, entry + risk, entry + 2.5 * risk) : targetMode === 'near' ? entry + risk : Math.max(entry + 1.5 * risk, Math.min(rng.high, entry + 2.5 * risk)));
    const t2 = t1 == null ? null : r2(Math.max(t1 + 0.5 * risk, Math.min(Math.max(rng.wideHigh, C.R2), entry + 3.5 * risk)));
    if (tooShort) return { ...base, side: 'NO TRADE', headline: 'Bullish, but too little room to Target 1', entry: null, stop: null, targets: [], rr: null, roomShort: true,
      breakoutUp: r2(rng.high + 0.1 * atr), breakdown: r2(rng.low - 0.1 * atr),
      note: `Signals are bullish, but the predicted high ₹${r2(rng.high)} is too close to the entry ₹${entry} for a worthwhile Target 1. Skipped to keep picks accurate.` };
    return { ...base, side: 'BUY', headline: 'Buy on dip to CPR / support', entry, entryZone: [r2(entry - 0.1 * atr), r2(entry + 0.1 * atr)], stop, targets: [t1, t2], rr: (t1 - entry) / risk,
      note: `Bullish setup (${sc.checks.filter((x) => x.s > 0).length}/${sc.checks.length} checks agree). Buy near ₹${entry}; only if the first 15-min candle holds above ₹${r2(C.BC)}. Stop ₹${stop}.` };
  }
  if (sc.dir < 0 && shorts) {
    const entry = r2(clamp(C.BC, rng.low + 0.45 * span, rng.high - 0.15 * span));
    const risk = clamp(Math.max(C.TC, rng.high) + 0.1 * atr - entry, 0.3 * atr, 0.6 * atr);
    const stop = r2(entry + risk);
    const room = entry - rng.low;
    const tooShort = (targetMode === 'noStretch' && room < 1.5 * risk) || (targetMode === 'closer' && room < 1 * risk);
    const t1 = tooShort ? null : r2(targetMode === 'closer' ? clamp(rng.low, entry - 2.5 * risk, entry - risk) : targetMode === 'near' ? entry - risk : Math.min(entry - 1.5 * risk, Math.max(rng.low, entry - 2.5 * risk)));
    const t2 = t1 == null ? null : r2(Math.min(t1 - 0.5 * risk, Math.max(Math.min(rng.wideLow, C.S2), entry - 3.5 * risk)));
    if (tooShort) return { ...base, side: 'NO TRADE', headline: 'Bearish, but too little room to Target 1', entry: null, stop: null, targets: [], rr: null, roomShort: true,
      breakoutUp: r2(rng.high + 0.1 * atr), breakdown: r2(rng.low - 0.1 * atr),
      note: `Signals are bearish, but the predicted low ₹${r2(rng.low)} is too close to the entry ₹${entry} for a worthwhile Target 1. Skipped to keep picks accurate.` };
    return { ...base, side: 'SELL', headline: 'Sell on rise to CPR / resistance (intraday short)', entry, entryZone: [r2(entry - 0.1 * atr), r2(entry + 0.1 * atr)], stop, targets: [t1, t2], rr: (entry - t1) / risk,
      note: `Bearish setup (${sc.checks.filter((x) => x.s < 0).length}/${sc.checks.length} checks agree). Short near ₹${entry} only if price fails to hold above ₹${r2(C.TC)}. Stop ₹${stop}. Intraday short: must be squared off the same day.` };
  }
  if (sc.dir < 0) {
    // shorts switched off: a bearish read means "don't buy today"
    const reclaim = r2(Math.max(C.TC, rng.high * 0.5 + rng.low * 0.5) + 0.1 * atr);
    return { ...base, side: 'AVOID', headline: 'Avoid buying today', entry: null, stop: null, targets: [], rr: null, trigger: reclaim,
      note: `Bearish intraday read (${sc.checks.filter((x) => x.s < 0).length}/${sc.checks.length} checks negative, quality ${sc.quality.toFixed(0)}). Don't buy today; only reconsider if price climbs back above ₹${reclaim} and holds for 30 minutes.` };
  }
  return { ...base, side: 'NO TRADE', headline: 'No high-quality intraday setup', entry: null, stop: null, targets: [], rr: null,
    breakoutUp: r2(rng.high + 0.1 * atr), breakdown: r2(rng.low - 0.1 * atr),
    note: `Signals disagree (quality ${sc.quality.toFixed(0)}/100). Stand aside unless price breaks above ₹${r2(rng.high + 0.1 * atr)} or below ₹${r2(rng.low - 0.1 * atr)} with volume.` };
}

// ---------------------------------------------------------------- SWING (technical + sentiment)
export function swingScore(bars, I, i, ctx = {}) {
  const b = bars[i], c = b.c;
  const checks = [];
  const add = (name, s, w, why, group = 'Technical') => checks.push({ name, s, w, why, group });
  const wt = ctx.weekly ? weeklyTrendAt(ctx.weekly, ctx.wEma, b.date) : 0;
  add('Weekly trend', wt, 1.5, wt > 0 ? 'Weekly close above rising 20-week EMA' : wt < 0 ? 'Weekly close below falling 20-week EMA' : 'Weekly trend flat');
  const lt = c > I.sma50[i] && I.sma50[i] > I.sma200[i] ? 1 : c < I.sma50[i] && I.sma50[i] < I.sma200[i] ? -1 : 0;
  add('Daily trend (50/200-day)', lt, 1.5, lt > 0 ? 'Above 50-day, which is above 200-day' : lt < 0 ? 'Below 50-day, which is below 200-day' : 'Mixed');
  const top = Math.max(I.spanA[i], I.spanB[i]), bot = Math.min(I.spanA[i], I.spanB[i]);
  add('Ichimoku cloud', c > top ? 1 : c < bot ? -1 : 0, 1, c > top ? 'Above the cloud' : c < bot ? 'Below the cloud' : 'Inside the cloud');
  if (ctx.niftyByDate) {
    const d0 = bars[i - 63]?.date, n0 = ctx.niftyByDate[d0], n1 = ctx.niftyByDate[b.date];
    if (n0 && n1) {
      const rs = (c / bars[i - 63].c) / (n1 / n0) - 1;
      add('Relative strength vs Nifty (3M)', rs > 0.03 ? 1 : rs < -0.03 ? -1 : 0, 1.2, `${rs > 0 ? 'Outperformed' : 'Underperformed'} Nifty by ${(Math.abs(rs) * 100).toFixed(1)}%`);
    }
  }
  if (ctx.sectorRs != null) add('Relative strength vs sector (3M)', ctx.sectorRs > 0.02 ? 1 : ctx.sectorRs < -0.02 ? -1 : 0, 0.8, `${ctx.sectorRs > 0 ? 'Ahead of' : 'Behind'} its sector by ${(Math.abs(ctx.sectorRs) * 100).toFixed(1)}%`);
  add('ADX trend strength', I.adx[i] > 20 ? (I.pdi[i] > I.mdi[i] ? 1 : -1) : 0, 1, `ADX ${I.adx[i].toFixed(0)}`);
  const v20 = avg(bars.slice(i - 19, i + 1).map((x) => x.v)), v50 = avg(bars.slice(i - 49, i + 1).map((x) => x.v));
  const obvUp = I.obv[i] > I.obv[i - 20];
  add('Accumulation (volume)', v20 > 1.1 * v50 && obvUp ? 1 : v20 > 1.1 * v50 && !obvUp ? -1 : obvUp ? 0.5 : -0.5, 0.8, `${obvUp ? 'OBV rising' : 'OBV falling'}, 20-day volume ${(v20 / (v50 || 1)).toFixed(2)}× 50-day`);
  const r = I.rsi[i];
  add('RSI health', r >= 50 && r <= 70 ? 1 : r > 75 ? -0.5 : r < 40 ? -1 : 0, 1, `RSI ${r.toFixed(0)}`);
  add('MACD', I.macd[i] > I.macdSig[i] ? 1 : -1, 0.8, I.macd[i] > I.macdSig[i] ? 'Above signal line' : 'Below signal line');
  const hi52 = Math.max(...bars.slice(Math.max(0, i - 251), i + 1).map((x) => x.h));
  add('Near 52-week high', c > 0.9 * hi52 ? 1 : c < 0.7 * hi52 ? -1 : 0, 0.7, `${((c / hi52 - 1) * 100).toFixed(1)}% from 52-week high`);
  const tw = checks.reduce((s, x) => s + x.w, 0);
  const tech = checks.reduce((s, x) => s + x.s * x.w, 0) / tw;

  const sent = [];
  if (ctx.news != null) sent.push({ name: 'News sentiment', v: clamp(ctx.news, -1, 1), w: 1 });
  if (ctx.global != null) sent.push({ name: 'Global cues', v: clamp(ctx.global, -1, 1), w: 0.6 });
  if (ctx.fund != null) sent.push({ name: 'Fundamentals', v: clamp(ctx.fund, -1, 1), w: 0.8 });
  const sw = sent.reduce((s, x) => s + x.w, 0);
  const sentiment = sw ? sent.reduce((s, x) => s + x.v * x.w, 0) / sw : 0;
  for (const x of sent) checks.push({ name: x.name, s: Math.sign(Math.round(x.v * 4) / 4), w: x.w, why: `${x.v > 0 ? '+' : ''}${(x.v * 100).toFixed(0)}`, group: 'Sentiment' });

  const combined = sw ? 0.7 * tech + 0.3 * sentiment : tech;
  const dir = Math.sign(combined);
  const voted = checks.filter((x) => x.s !== 0);
  const agree = voted.length ? voted.filter((x) => Math.sign(x.s) === dir).length / voted.length : 0;
  let quality = clamp(100 * (0.6 * Math.abs(combined) + 0.4 * agree), 0, 100);
  if (ctx.earningsSoon) quality = Math.min(quality, 40);
  return { score: combined * 100, tech: tech * 100, sentiment: sentiment * 100, quality, agree, dir, checks, earningsSoon: ctx.earningsSoon };
}

export function swingPlanFrom(sc, bars, I, i, sr = {}) {
  const c = bars[i].c, atr = I.atr[i];
  const base = { kind: 'Swing (days–weeks)', quality: sc.quality, score: sc.score, checks: sc.checks, tech: sc.tech, sentiment: sc.sentiment, horizon: 'Hold up to 3 weeks (15 sessions).' };
  if (sc.earningsSoon) {
    return { ...base, side: 'WAIT', headline: 'Results due soon — avoid new swing positions', entry: null, stop: null, targets: [], rr: null,
      note: `Quarterly results are due within the plan window (${sc.earningsSoon}). Results-day gaps often break technical levels; reassess after the announcement.` };
  }
  const resistance = (sr.resistance || []).map((x) => x.price);
  const lowestLow10 = Math.min(...bars.slice(i - 9, i + 1).map((x) => x.l));
  const breakout = c > I.dcUp[i - 1] && bars[i].v > 1.5 * (I.volSma20[i] || 1);
  if (sc.dir > 0 && sc.quality >= 55) {
    let entry, setup;
    if (breakout) { entry = r2(bars[i].h + 0.05 * atr); setup = 'Breakout with volume — buy above today\'s high'; }
    else { entry = r2(Math.min(c, Math.max(I.ema21[i], c - 1.2 * atr))); setup = 'Uptrend — buy the pullback to the 21-day EMA'; }
    const rawStop = breakout ? I.dcUp[i - 1] - atr : Math.min(lowestLow10, I.ema50[i]) - 0.5 * atr;
    const risk = clamp(entry - rawStop, 1.5 * atr, 3 * atr);
    const stop = r2(entry - risk);
    const t1 = r2(resistance.find((p) => p > entry + 1.5 * risk) ?? entry + 2 * risk);
    const t2 = r2(Math.max(t1 + risk, entry + 3 * risk));
    return { ...base, side: 'BUY', headline: setup, entry, entryZone: [r2(entry - 0.25 * atr), r2(entry + 0.25 * atr)], stop, targets: [t1, t2], rr: (t1 - entry) / risk,
      note: `Technical ${sc.tech > 0 ? '+' : ''}${sc.tech.toFixed(0)}, sentiment ${sc.sentiment > 0 ? '+' : ''}${sc.sentiment.toFixed(0)}. ${breakout ? `Buy only above ₹${entry}.` : `Buy near ₹${entry} within the next 5 sessions.`} Exit on a daily close below ₹${stop}. Trail the stop to entry once Target 1 is hit.` };
  }
  if (sc.dir < 0 && sc.score < -15) {
    const trigger = r2(Math.max(I.st[i], resistance[0] ?? c + atr));
    return { ...base, side: 'AVOID', headline: 'Downtrend — avoid fresh buying', entry: null, stop: r2(Math.min(I.st[i], c + atr)), targets: [], rr: null, trigger,
      note: `Weak trend and sentiment. Holders can use ₹${r2(Math.min(I.st[i], c + atr))} as an exit level. Reconsider only after a close above ₹${trigger}.` };
  }
  const trigger = r2(resistance[0] ?? I.dcUp[i]);
  const entry = r2(trigger + 0.1 * atr), stop = r2(entry - 2 * atr);
  return { ...base, side: 'WAIT', headline: 'No clear swing setup — wait for a breakout', entry, entryZone: [entry, r2(entry + 0.3 * atr)], stop, targets: [r2(entry + 4 * atr), r2(entry + 6 * atr)], rr: 2, trigger,
    note: `Signals are mixed (quality ${sc.quality.toFixed(0)}/100). A daily close above ₹${trigger} with volume would turn this into a breakout buy.` };
}

// ---------------------------------------------------------------- BACKTESTS
function summarise(trades, extra = {}) {
  const n = trades.length;
  if (!n) return { trades: 0, ...extra };
  const wins = trades.filter((t) => t.r > 0);
  const gp = wins.reduce((s, t) => s + t.r, 0), gl = -trades.filter((t) => t.r <= 0).reduce((s, t) => s + t.r, 0);
  let streak = 0, maxStreak = 0;
  for (const t of trades) { streak = t.r <= 0 ? streak + 1 : 0; maxStreak = Math.max(maxStreak, streak); }
  return {
    trades: n, winRate: (100 * wins.length) / n, t1HitRate: (100 * trades.filter((t) => t.hit === 'T1').length) / n,
    avgR: avg(trades.map((t) => t.r)), profitFactor: gl ? gp / gl : gp ? 99 : 0, maxLosingStreak: maxStreak,
    recent: trades.slice(-10).map((t) => ({ date: t.date, side: t.side, r: t.r, hit: t.hit })), ...extra,
    list: extra.keepList ? trades : undefined,
  };
}

/**
 * Replay the intraday rules: plan made after day i's close, traded on day i+1.
 * Daily bars can't show whether the stop or the target came first, so a day that touched
 * both is counted as a LOSS (conservative).
 */
export function backtestIntraday(bars, I, { days = 500, scorer, longOnly = false, keepList = false, variant, style = 'dip', targetR = null, targetMode = 'base' } = {}) {
  const ev = ewmaVariance(bars);
  const trades = [];
  let signals = 0;
  const start = Math.max(220, bars.length - 1 - days);
  for (let i = start; i < bars.length - 1; i++) {
    const sc = scorer ? scorer(i) : intradayScore(bars, I, i);
    if (!sc.dir || (longOnly && sc.dir < 0)) continue;
    signals++;
    let plan = intradayPlanFrom(sc, fastRange(bars, I, i, ev), I.atr[i], bars[i].c, { style, prevHigh: bars[i].h, targetR, targetMode });
    if (!plan || plan.entry == null) continue;
    const d = bars[i + 1];
    if (variant && plan.side === 'BUY') plan = variant(plan, bars, I, i, d);
    if (!plan) continue;
    const { entry, stop } = plan, t1 = plan.targets[0];
    const R = Math.abs(entry - stop);
    let r = null, hit = 'close';
    if (plan.side === 'BUY' && plan.style === 'breakout') {
      // buy-stop: fills only if the day trades above the trigger; skip big gap-ups (don't chase)
      if (d.h < entry || d.o > plan.chaseMax) continue;
      const fill = Math.max(entry, d.o), Rb = fill - stop;
      if (d.l <= stop) { r = (stop - fill) / Rb; hit = 'SL'; } // conservative: stop assumed first
      else if (plan.targetR && d.h >= t1) { r = (t1 - fill) / Rb; hit = 'T1'; }
      else r = (d.c - fill) / Rb;
    } else if (plan.side === 'BUY') {
      if (d.l > entry) continue; // never filled
      const fill = Math.min(entry, d.o);
      if (fill <= stop) continue; // gapped through the stop — no trade
      if (d.l <= stop) { r = (stop - fill) / R; hit = 'SL'; }
      else if (t1 != null && d.h >= t1) { r = (t1 - fill) / R; hit = 'T1'; }
      else r = (d.c - fill) / R;
    } else {
      if (d.h < entry) continue;
      const fill = Math.max(entry, d.o);
      if (fill >= stop) continue;
      if (d.h >= stop) { r = (fill - stop) / R; hit = 'SL'; }
      else if (d.l <= t1) { r = (fill - t1) / R; hit = 'T1'; }
      else r = (fill - d.c) / R;
    }
    trades.push({ date: d.date, side: plan.side, r, hit, q: sc.quality });
  }
  return summarise(trades, { keepList, signals, fillRate: signals ? (100 * trades.length) / signals : 0, days: bars.length - 1 - start, method: 'Daily bars; buy-stop entries fill only above the trigger; stop assumed hit first when both were touched' });
}

/** Replay the swing rules: entry must fill within 5 sessions, then hold up to 15 sessions. */
export function backtestSwing(bars, I, ctx, { days = 500, scorer, keepList = false } = {}) {
  const trades = [];
  let signals = 0;
  const start = Math.max(260, bars.length - 1 - days);
  let busyUntil = -1;
  for (let i = start; i < bars.length - 6; i++) {
    if (i <= busyUntil) continue;
    const sc = scorer ? scorer(i) : swingScore(bars, I, i, { weekly: ctx.weekly, wEma: ctx.wEma, niftyByDate: ctx.niftyByDate });
    if (sc.dir <= 0 || sc.quality < 55) continue;
    const plan = swingPlanFrom(sc, bars, I, i, {});
    if (plan.side !== 'BUY') continue;
    signals++;
    const { entry, stop } = plan, t1 = plan.targets[0], R = entry - stop;
    const breakout = plan.headline.startsWith('Breakout');
    let k = i + 1, filled = -1, fill = 0;
    for (; k <= Math.min(i + 5, bars.length - 1); k++) {
      if (breakout ? bars[k].h >= entry : bars[k].l <= entry) { filled = k; fill = breakout ? Math.max(entry, bars[k].o) : Math.min(entry, bars[k].o); break; }
    }
    if (filled < 0 || fill <= stop) continue;
    let r = null, hit = 'time', j = filled;
    for (; j <= Math.min(filled + 15, bars.length - 1); j++) {
      if (bars[j].l <= stop) { r = (stop - fill) / R; hit = 'SL'; break; }
      if (bars[j].h >= t1) { r = (t1 - fill) / R; hit = 'T1'; break; }
    }
    if (r === null) { j = Math.min(filled + 15, bars.length - 1); r = (bars[j].c - fill) / R; }
    trades.push({ date: bars[filled].date, side: 'BUY', r, hit, held: j - filled });
    busyUntil = j;
  }
  return summarise(trades, { keepList, signals, days: bars.length - 1 - start, method: 'Daily bars; one position at a time; stop assumed hit first on ambiguous days' });
}

/** 15-minute view of the latest session from 5-minute candles */
export function tf15From5m(bars5) {
  if (!bars5?.length) return null;
  const lastDay = new Date(bars5[bars5.length - 1].t * 1000 + 19800000).toISOString().slice(0, 10);
  const day = bars5.filter((b) => new Date(b.t * 1000 + 19800000).toISOString().slice(0, 10) === lastDay);
  const b15 = [];
  for (let k = 0; k < day.length; k += 3) {
    const g = day.slice(k, k + 3);
    b15.push({ o: g[0].o, h: Math.max(...g.map((x) => x.h)), l: Math.min(...g.map((x) => x.l)), c: g[g.length - 1].c, v: g.reduce((s, x) => s + (x.v || 0), 0) });
  }
  if (b15.length < 6) return null;
  const e = emaArr(b15.map((x) => x.c), Math.min(20, b15.length));
  let pv = 0, vv = 0;
  for (const x of day) { pv += ((x.h + x.l + x.c) / 3) * (x.v || 0); vv += x.v || 0; }
  const first3 = day.slice(0, 3);
  return {
    date: lastDay, close: b15[b15.length - 1].c, ema20: e[e.length - 1], vwap: vv ? pv / vv : b15[b15.length - 1].c,
    orbHigh: Math.max(...first3.map((x) => x.h)), orbLow: Math.min(...first3.map((x) => x.l)), open: day[0].o, price: day[day.length - 1].c,
  };
}

export function prepareSwingContext(bars, niftyBars) {
  const weekly = weeklyBars(bars);
  return { weekly, wEma: emaArr(weekly.map((w) => w.c), 20), niftyByDate: niftyBars ? Object.fromEntries(niftyBars.map((b) => [b.date, b.c])) : null };
}
