// Technical indicators on plain arrays. bars = [{t, date, o, h, l, c, v}]
const nan = NaN;

export const sma = (a, n) => {
  const out = new Array(a.length).fill(nan);
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    s += a[i];
    if (i >= n) s -= a[i - n];
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
};

export const ema = (a, n) => {
  const k = 2 / (n + 1);
  const out = new Array(a.length);
  out[0] = a[0];
  for (let i = 1; i < a.length; i++) out[i] = a[i] * k + out[i - 1] * (1 - k);
  return out;
};

// Wilder smoothing (alpha = 1/n), same as pandas ewm(alpha=1/n, adjust=False)
export const wilder = (a, n) => {
  const out = new Array(a.length);
  out[0] = isFinite(a[0]) ? a[0] : 0;
  for (let i = 1; i < a.length; i++) out[i] = out[i - 1] + (a[i] - out[i - 1]) / n;
  return out;
};

export const stdev = (a, n) => {
  const out = new Array(a.length).fill(nan);
  for (let i = n - 1; i < a.length; i++) {
    let m = 0;
    for (let j = i - n + 1; j <= i; j++) m += a[j];
    m /= n;
    let v = 0;
    for (let j = i - n + 1; j <= i; j++) v += (a[j] - m) ** 2;
    out[i] = Math.sqrt(v / (n - 1));
  }
  return out;
};

const rollMax = (a, n) => a.map((_, i) => (i < n - 1 ? nan : Math.max(...a.slice(i - n + 1, i + 1))));
const rollMin = (a, n) => a.map((_, i) => (i < n - 1 ? nan : Math.min(...a.slice(i - n + 1, i + 1))));

export function trueRange(bars) {
  return bars.map((b, i) => {
    if (i === 0) return b.h - b.l;
    const pc = bars[i - 1].c;
    return Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
  });
}

export function rsi(c, n = 14) {
  const up = [0], dn = [0];
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    up.push(Math.max(d, 0));
    dn.push(Math.max(-d, 0));
  }
  const au = wilder(up, n), ad = wilder(dn, n);
  return au.map((u, i) => (ad[i] === 0 ? 100 : 100 - 100 / (1 + u / ad[i])));
}

export function supertrend(bars, atrArr, mult = 3) {
  const n = bars.length;
  const upper = bars.map((b, i) => (b.h + b.l) / 2 + mult * atrArr[i]);
  const lower = bars.map((b, i) => (b.h + b.l) / 2 - mult * atrArr[i]);
  const st = new Array(n).fill(nan), dir = new Array(n).fill(1);
  for (let i = 1; i < n; i++) {
    const pc = bars[i - 1].c, c = bars[i].c;
    if (pc <= upper[i - 1]) upper[i] = Math.min(upper[i], upper[i - 1]);
    if (pc >= lower[i - 1]) lower[i] = Math.max(lower[i], lower[i - 1]);
    if (c > upper[i - 1]) dir[i] = 1;
    else if (c < lower[i - 1]) dir[i] = -1;
    else dir[i] = dir[i - 1];
    st[i] = dir[i] === 1 ? lower[i] : upper[i];
  }
  return { st, dir };
}

export function addIndicators(bars) {
  const c = bars.map((b) => b.c), h = bars.map((b) => b.h), l = bars.map((b) => b.l), v = bars.map((b) => b.v);
  const I = { close: c };
  for (const n of [20, 50, 200]) I[`sma${n}`] = sma(c, n);
  I.ema9 = ema(c, 9);
  I.ema21 = ema(c, 21);
  I.rsi = rsi(c);
  const e12 = ema(c, 12), e26 = ema(c, 26);
  I.macd = e12.map((x, i) => x - e26[i]);
  I.macdSig = ema(I.macd, 9);
  I.macdHist = I.macd.map((x, i) => x - I.macdSig[i]);
  const sd = stdev(c, 20);
  I.bbMid = I.sma20;
  I.bbUp = I.sma20.map((m, i) => m + 2 * sd[i]);
  I.bbLow = I.sma20.map((m, i) => m - 2 * sd[i]);
  I.bbPctB = c.map((x, i) => (x - I.bbLow[i]) / (I.bbUp[i] - I.bbLow[i]));
  I.bbWidth = I.bbUp.map((u, i) => (u - I.bbLow[i]) / I.bbMid[i]);
  I.atr = wilder(trueRange(bars), 14);
  const hi14 = rollMax(h, 14), lo14 = rollMin(l, 14);
  I.stochK = c.map((x, i) => (100 * (x - lo14[i])) / (hi14[i] - lo14[i] || nan));
  I.stochD = sma(I.stochK.map((x) => (isFinite(x) ? x : 50)), 3);
  const tp = bars.map((b) => (b.h + b.l + b.c) / 3);
  const tpS = sma(tp, 20);
  I.cci = tp.map((x, i) => {
    if (i < 19) return nan;
    let md = 0;
    for (let j = i - 19; j <= i; j++) md += Math.abs(tp[j] - tpS[i]);
    return (x - tpS[i]) / (0.015 * (md / 20) || nan);
  });
  I.mfi = tp.map((_, i) => {
    if (i < 14) return nan;
    let pos = 0, neg = 0;
    for (let j = i - 13; j <= i; j++) {
      const mf = tp[j] * v[j];
      if (tp[j] > tp[j - 1]) pos += mf;
      else if (tp[j] < tp[j - 1]) neg += mf;
    }
    return neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  });
  let obv = 0;
  I.obv = c.map((x, i) => (obv += i === 0 ? 0 : Math.sign(x - c[i - 1]) * v[i]));
  // ADX
  const pdm = [0], mdm = [0];
  for (let i = 1; i < bars.length; i++) {
    const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
    pdm.push(up > dn && up > 0 ? up : 0);
    mdm.push(dn > up && dn > 0 ? dn : 0);
  }
  const sp = wilder(pdm, 14), sm = wilder(mdm, 14);
  I.pdi = sp.map((x, i) => (100 * x) / I.atr[i]);
  I.mdi = sm.map((x, i) => (100 * x) / I.atr[i]);
  const dx = I.pdi.map((p, i) => (100 * Math.abs(p - I.mdi[i])) / (p + I.mdi[i] || 1));
  I.adx = wilder(dx, 14);
  const s = supertrend(bars, wilder(trueRange(bars), 10));
  I.st = s.st;
  I.stDir = s.dir;
  I.volSma20 = sma(v, 20);
  addAdvanced(bars, I);
  return I;
}


// ---------------------------------------------------------------- advanced indicators
function addAdvanced(bars, I) {
  const n = bars.length;
  const c = bars.map((b) => b.c), h = bars.map((b) => b.h), l = bars.map((b) => b.l), v = bars.map((b) => b.v);
  I.ema50 = ema(c, 50);
  I.ema200 = ema(c, 200);
  // Ichimoku (9, 26, 52). spanA/spanB are stored at the bar they are PLOTTED on (shifted +26).
  const h9 = rollMax(h, 9), l9 = rollMin(l, 9), h26 = rollMax(h, 26), l26 = rollMin(l, 26), h52 = rollMax(h, 52), l52 = rollMin(l, 52);
  I.tenkan = h9.map((x, i) => (x + l9[i]) / 2);
  I.kijun = h26.map((x, i) => (x + l26[i]) / 2);
  I.spanA = c.map((_, i) => (i >= 26 ? (I.tenkan[i - 26] + I.kijun[i - 26]) / 2 : NaN));
  I.spanB = c.map((_, i) => (i >= 26 ? (h52[i - 26] + l52[i - 26]) / 2 : NaN));
  // Parabolic SAR (0.02 / 0.2)
  const psar = new Array(n).fill(NaN);
  let up = true, af = 0.02, ep = h[0], sar = l[0];
  for (let i = 1; i < n; i++) {
    sar = sar + af * (ep - sar);
    if (up) {
      sar = Math.min(sar, l[i - 1], i > 1 ? l[i - 2] : l[i - 1]);
      if (l[i] < sar) { up = false; sar = ep; ep = l[i]; af = 0.02; }
      else if (h[i] > ep) { ep = h[i]; af = Math.min(af + 0.02, 0.2); }
    } else {
      sar = Math.max(sar, h[i - 1], i > 1 ? h[i - 2] : h[i - 1]);
      if (h[i] > sar) { up = true; sar = ep; ep = h[i]; af = 0.02; }
      else if (l[i] < ep) { ep = l[i]; af = Math.min(af + 0.02, 0.2); }
    }
    psar[i] = sar;
  }
  I.psar = psar;
  // Aroon (25)
  I.aroonUp = c.map((_, i) => { if (i < 25) return NaN; let k = 0; for (let j = 0; j <= 25; j++) if (h[i - j] >= h[i - k]) k = j; return (100 * (25 - k)) / 25; });
  I.aroonDn = c.map((_, i) => { if (i < 25) return NaN; let k = 0; for (let j = 0; j <= 25; j++) if (l[i - j] <= l[i - k]) k = j; return (100 * (25 - k)) / 25; });
  I.roc = c.map((x, i) => (i >= 12 ? (x / c[i - 12] - 1) * 100 : NaN));
  const h14 = rollMax(h, 14), l14 = rollMin(l, 14);
  I.willr = c.map((x, i) => (-100 * (h14[i] - x)) / (h14[i] - l14[i] || NaN));
  // Keltner (EMA20 ± 2×ATR10) and Donchian (20)
  const e20 = ema(c, 20), a10 = wilder(trueRange(bars), 10);
  I.kcUp = e20.map((x, i) => x + 2 * a10[i]);
  I.kcLow = e20.map((x, i) => x - 2 * a10[i]);
  I.dcUp = rollMax(h, 20);
  I.dcLow = rollMin(l, 20);
  // Chaikin Money Flow (20)
  const mfv = bars.map((b) => ((b.c - b.l - (b.h - b.c)) / (b.h - b.l || 1)) * b.v);
  I.cmf = c.map((_, i) => { if (i < 19) return NaN; let a = 0, b = 0; for (let j = i - 19; j <= i; j++) { a += mfv[j]; b += v[j]; } return b ? a / b : 0; });
  // Rolling 20-day VWAP (daily) — intraday VWAP is computed separately
  const tpv = bars.map((b) => ((b.h + b.l + b.c) / 3) * b.v);
  I.vwap20 = c.map((_, i) => { if (i < 19) return NaN; let a = 0, b = 0; for (let j = i - 19; j <= i; j++) { a += tpv[j]; b += v[j]; } return b ? a / b : NaN; });
  // Heikin-Ashi close/open
  const haC = bars.map((b) => (b.o + b.h + b.l + b.c) / 4);
  const haO = [ (bars[0].o + bars[0].c) / 2 ];
  for (let i = 1; i < n; i++) haO.push((haO[i - 1] + haC[i - 1]) / 2);
  I.haBull = haC.map((x, i) => x > haO[i]);
}

export function intradayVWAP(bars) {
  let pv = 0, vv = 0;
  return bars.map((b) => { const tp = [b.h, b.l, b.c].every(Number.isFinite) ? (b.h + b.l + b.c) / 3 : b.c; const v = Number.isFinite(b.v) ? b.v : 0; if (Number.isFinite(tp)) { pv += tp * v; vv += v; } return vv ? pv / vv : b.c; });
}

export function fibonacci(bars, lookback = 126) {
  const d = bars.slice(-lookback);
  let hi = -Infinity, lo = Infinity, hiI = 0, loI = 0;
  d.forEach((b, i) => { if (b.h > hi) { hi = b.h; hiI = i; } if (b.l < lo) { lo = b.l; loI = i; } });
  const upMove = loI < hiI; // swing low came first → retracements measured down from the high
  const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1].map((r) => ({ ratio: r, price: upMove ? hi - (hi - lo) * r : lo + (hi - lo) * r }));
  return { hi, lo, upMove, levels };
}

const sig = (name, value, signal, note, weight = 1) => ({ name, value, signal, note, weight });
const f2 = (x) => (isFinite(x) ? x.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—');

export function generateSignals(bars, I, at) {
  const i = at ?? bars.length - 1, p = i - 1;
  const c = bars[i].c;
  const out = [];
  for (const n of [20, 50, 200]) {
    const m = I[`sma${n}`][i];
    if (isFinite(m)) {
      const s = c > m ? 1 : -1;
      out.push(sig(`Price vs SMA${n}`, f2(m), s, `Price ${s > 0 ? 'above' : 'below'} ${n}-day average`, n === 200 ? 1.5 : 1));
    }
  }
  if (isFinite(I.sma200[i])) {
    const d = I.sma50[i] - I.sma200[i];
    const dPrev = I.sma50[i - 10] - I.sma200[i - 10];
    const cross = d * dPrev < 0 ? (d > 0 ? ' — fresh Golden Cross' : ' — fresh Death Cross') : '';
    out.push(sig('SMA50 vs SMA200', f2(d), d > 0 ? 1 : -1, (d > 0 ? 'Long-term uptrend' : 'Long-term downtrend') + cross, 1.5));
  }
  const e = I.ema9[i] - I.ema21[i];
  out.push(sig('EMA 9/21', f2(e), e > 0 ? 1 : -1, `Short-term momentum ${e > 0 ? 'up' : 'down'}`));
  out.push(sig('Supertrend (10,3)', f2(I.st[i]), I.stDir[i], I.stDir[i] > 0 ? 'Buy-side trend' : 'Sell-side trend', 1.5));
  const di = I.pdi[i] > I.mdi[i] ? 1 : -1;
  out.push(sig('ADX (14)', I.adx[i].toFixed(1), I.adx[i] > 20 ? di : 0, `${I.adx[i] > 25 ? 'Strong' : 'Weak'} trend, +DI ${di > 0 ? '>' : '<'} −DI`));

  const r = I.rsi[i];
  const [rs, rn] = r > 70 ? [-1, 'Overbought — pullback risk'] : r < 30 ? [1, 'Oversold — bounce potential'] : r > 55 ? [1, 'Bullish momentum zone'] : r < 45 ? [-1, 'Bearish momentum zone'] : [0, 'Neutral'];
  out.push(sig('RSI (14)', r.toFixed(1), rs, rn, 1.2));
  const md = I.macd[i] - I.macdSig[i], mdp = I.macd[p] - I.macdSig[p];
  out.push(sig('MACD (12,26,9)', I.macdHist[i].toFixed(2), md > 0 ? 1 : -1, (md > 0 ? 'MACD above signal' : 'MACD below signal') + (md * mdp < 0 ? ' — crossover today' : ''), 1.2));
  const k = I.stochK[i], d = I.stochD[i];
  out.push(sig('Stochastic (14,3)', k.toFixed(1), k > 80 ? -1 : k < 20 ? 1 : k > d ? 1 : -1, k > 80 ? 'Overbought' : k < 20 ? 'Oversold' : k > d ? '%K above %D' : '%K below %D'));
  const cci = I.cci[i];
  out.push(sig('CCI (20)', cci.toFixed(0), cci > 100 ? 1 : cci < -100 ? -1 : 0, cci > 100 ? 'Strong up-move' : cci < -100 ? 'Strong down-move' : 'Normal band'));
  const mfi = I.mfi[i];
  out.push(sig('MFI (14)', mfi.toFixed(1), mfi > 80 ? -1 : mfi < 20 ? 1 : 0, mfi > 80 ? 'Money flow overbought' : mfi < 20 ? 'Money flow oversold' : 'Neutral money flow'));
  const b = I.bbPctB[i];
  const widths = I.bbWidth.slice(Math.max(0, i - 119), i + 1).filter(isFinite).sort((x, y) => x - y);
  const squeeze = widths.length > 20 && I.bbWidth[i] < widths[Math.floor(widths.length * 0.15)];
  out.push(sig('Bollinger %B', b.toFixed(2), b > 1 ? -1 : b < 0 ? 1 : 0, (b > 1 ? 'Above upper band' : b < 0 ? 'Below lower band' : 'Inside bands') + (squeeze ? ' · squeeze' : '')));
  const obvS = I.obv[i] - I.obv[i - 20];
  out.push(sig('OBV (20-day)', obvS > 0 ? 'rising' : 'falling', obvS > 0 ? 1 : -1, obvS > 0 ? 'Accumulation' : 'Distribution'));
  const vr = bars[i].v / I.volSma20[i];
  const dayDir = c > bars[p].c ? 1 : -1;
  out.push(sig('Volume vs 20D avg', `${vr.toFixed(2)}x`, vr > 1.5 ? dayDir : 0, vr > 1.5 ? `High-volume ${dayDir > 0 ? 'up' : 'down'} day` : 'Normal volume'));

  // ---- advanced
  const e50 = I.ema50[i], e200 = I.ema200[i];
  if (isFinite(e200)) out.push(sig('EMA 50/200', f2(e50 - e200), e50 > e200 ? 1 : -1, e50 > e200 ? 'Bull market structure' : 'Bear market structure', 1.3));
  const top = Math.max(I.spanA[i], I.spanB[i]), bot = Math.min(I.spanA[i], I.spanB[i]);
  if (isFinite(top)) {
    const s = c > top && I.tenkan[i] > I.kijun[i] ? 1 : c < bot && I.tenkan[i] < I.kijun[i] ? -1 : 0;
    out.push(sig('Ichimoku cloud', c > top ? 'above' : c < bot ? 'below' : 'inside', s, (c > top ? 'Price above cloud' : c < bot ? 'Price below cloud' : 'Price inside cloud (no trend)') + `, Tenkan ${I.tenkan[i] > I.kijun[i] ? '>' : '<'} Kijun`, 1.3));
  }
  out.push(sig('Parabolic SAR', f2(I.psar[i]), c > I.psar[i] ? 1 : -1, c > I.psar[i] ? 'SAR below price — uptrend' : 'SAR above price — downtrend'));
  if (isFinite(I.aroonUp[i])) {
    const au = I.aroonUp[i], ad = I.aroonDn[i];
    out.push(sig('Aroon (25)', `${au.toFixed(0)}/${ad.toFixed(0)}`, au > 70 && au > ad ? 1 : ad > 70 && ad > au ? -1 : 0, au > ad ? 'Recent highs dominate' : 'Recent lows dominate'));
  }
  out.push(sig('ROC (12)', `${I.roc[i].toFixed(1)}%`, I.roc[i] > 2 ? 1 : I.roc[i] < -2 ? -1 : 0, I.roc[i] > 0 ? 'Positive 12-day momentum' : 'Negative 12-day momentum'));
  const wr = I.willr[i];
  out.push(sig('Williams %R (14)', wr.toFixed(0), wr > -20 ? -1 : wr < -80 ? 1 : 0, wr > -20 ? 'Overbought' : wr < -80 ? 'Oversold' : 'Neutral'));
  out.push(sig('Keltner channel', c > I.kcUp[i] ? 'above' : c < I.kcLow[i] ? 'below' : 'inside', c > I.kcUp[i] ? 1 : c < I.kcLow[i] ? -1 : 0, c > I.kcUp[i] ? 'Strong breakout above channel' : c < I.kcLow[i] ? 'Breakdown below channel' : 'Inside channel'));
  const dU = I.dcUp[i - 1], dL = I.dcLow[i - 1];
  out.push(sig('Donchian (20) breakout', `${f2(dL)}–${f2(dU)}`, c > dU ? 1 : c < dL ? -1 : 0, c > dU ? 'New 20-day high' : c < dL ? 'New 20-day low' : 'No breakout'));
  const cmf = I.cmf[i];
  out.push(sig('Chaikin Money Flow', cmf.toFixed(2), cmf > 0.05 ? 1 : cmf < -0.05 ? -1 : 0, cmf > 0.05 ? 'Buying pressure' : cmf < -0.05 ? 'Selling pressure' : 'Balanced'));
  const vw = I.vwap20[i];
  if (isFinite(vw)) out.push(sig('VWAP (20-day)', f2(vw), c > vw ? 1 : -1, c > vw ? 'Price above volume-weighted average' : 'Price below volume-weighted average'));
  const ha = I.haBull.slice(i - 2, i + 1);
  out.push(sig('Heikin-Ashi (3 bars)', ha.map((x) => (x ? '▲' : '▼')).join(''), ha.every(Boolean) ? 1 : ha.every((x) => !x) ? -1 : 0, ha.every(Boolean) ? 'Smooth uptrend' : ha.every((x) => !x) ? 'Smooth downtrend' : 'Mixed'));

  const tw = out.reduce((s, o) => s + o.weight, 0);
  const score = (100 * out.reduce((s, o) => s + o.signal * o.weight, 0)) / tw;
  return { signals: out, score };
}

export function supportResistance(bars, atr, lookback = 180, w = 5) {
  const d = bars.slice(-lookback);
  const price = bars[bars.length - 1].c;
  const lv = [];
  for (let i = w; i < d.length - w; i++) {
    const win = d.slice(i - w, i + w + 1);
    if (d[i].h === Math.max(...win.map((x) => x.h))) lv.push(d[i].h);
    if (d[i].l === Math.min(...win.map((x) => x.l))) lv.push(d[i].l);
  }
  lv.sort((a, b) => a - b);
  const tol = atr * 0.5, groups = [];
  for (const x of lv) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(x - g.reduce((s, y) => s + y, 0) / g.length) <= tol) g.push(x);
    else groups.push([x]);
  }
  const levels = groups.map((g) => ({ price: g.reduce((s, y) => s + y, 0) / g.length, touches: g.length }));
  return {
    support: levels.filter((x) => x.price < price).sort((a, b) => b.price - a.price).slice(0, 3),
    resistance: levels.filter((x) => x.price > price).sort((a, b) => a.price - b.price).slice(0, 3),
  };
}

export function candlePatterns(bars) {
  const r = bars[bars.length - 1], p = bars[bars.length - 2], back = bars[bars.length - 6];
  const body = Math.abs(r.c - r.o), rng = Math.max(r.h - r.l, 1e-9);
  const upper = r.h - Math.max(r.o, r.c), lower = Math.min(r.o, r.c) - r.l;
  const out = [];
  if (body / rng < 0.1) out.push('Doji — indecision');
  if (lower > 2 * body && upper < body && back.c > p.c) out.push('Hammer — possible bullish reversal');
  if (upper > 2 * body && lower < body && back.c < p.c) out.push('Shooting star — possible bearish reversal');
  if (r.c > r.o && p.c < p.o && r.c >= p.o && r.o <= p.c) out.push('Bullish engulfing');
  if (r.c < r.o && p.c > p.o && r.c <= p.o && r.o >= p.c) out.push('Bearish engulfing');
  if (body / rng > 0.9) out.push(`Marubozu — strong ${r.c > r.o ? 'buying' : 'selling'}`);
  if (r.h < p.h && r.l > p.l) out.push('Inside bar — consolidation');
  return out;
}

export function pivots(h, l, c) {
  const p = (h + l + c) / 3, r = h - l;
  return {
    Classic: { R3: h + 2 * (p - l), R2: p + r, R1: 2 * p - l, P: p, S1: 2 * p - h, S2: p - r, S3: l - 2 * (h - p) },
    Fibonacci: { R3: p + r, R2: p + 0.618 * r, R1: p + 0.382 * r, P: p, S1: p - 0.382 * r, S2: p - 0.618 * r, S3: p - r },
    Camarilla: { R3: c + (r * 1.1) / 4, R2: c + (r * 1.1) / 6, R1: c + (r * 1.1) / 12, P: p, S1: c - (r * 1.1) / 12, S2: c - (r * 1.1) / 6, S3: c - (r * 1.1) / 4 },
  };
}
