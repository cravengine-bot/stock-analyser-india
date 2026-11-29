// Expected intraday LOW / HIGH — blend of 5 estimators, all computed on the phone.
//  1. Adaptive ATR      2. EWMA volatility (RiskMetrics)   3. Classic pivot S1/R1
//  4. Camarilla L3/H3   5. ML: ridge regression trained on this stock's own history
import { pivots } from './indicators';
import { LSTM, MLP, train } from './nn';

const median = (a) => {
  const s = a.filter(isFinite).sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};
const quantile = (a, q) => {
  const s = a.filter(isFinite).sort((x, y) => x - y);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN;
};
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

// Features known at the close of day i-1 (+ the gap, known at the open of day i)
function featureRow(bars, I, mkt, i, gap) {
  const c = (k) => bars[k].c;
  const lr = (k) => Math.log(c(k) / c(k - 1));
  const vol = (k, n) => {
    const r = [];
    for (let j = k - n + 1; j <= k; j++) r.push(lr(j));
    const m = mean(r);
    return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1));
  };
  const j = i - 1;
  const rng = (k) => (bars[k].h - bars[k].l) / c(k);
  let rng5 = 0;
  for (let k = j - 4; k <= j; k++) rng5 += rng(k) / 5;
  const row = [
    I.atr[j] / c(j), vol(j, 5), vol(j, 20), rng(j), rng5, lr(j), Math.log(c(j) / c(j - 5)),
    I.rsi[j] / 100, bars[j].h / c(j - 1) - 1, 1 - bars[j].l / c(j - 1),
    mkt ? mkt[j] ?? 0 : 0,
  ];
  if (gap !== undefined) row.push(gap);
  return row;
}

// Ridge regression via normal equations (features standardised)
function ridgeFit(X, y, lambda = 1.0) {
  const n = X.length, d = X[0].length;
  const mu = new Array(d).fill(0), sd = new Array(d).fill(0);
  for (const r of X) r.forEach((v, k) => (mu[k] += v / n));
  for (const r of X) r.forEach((v, k) => (sd[k] += (v - mu[k]) ** 2 / n));
  for (let k = 0; k < d; k++) sd[k] = Math.sqrt(sd[k]) || 1;
  const Z = X.map((r) => [1, ...r.map((v, k) => (v - mu[k]) / sd[k])]);
  const D = d + 1;
  const A = Array.from({ length: D }, () => new Array(D).fill(0));
  const b = new Array(D).fill(0);
  for (let r = 0; r < n; r++) {
    for (let p = 0; p < D; p++) {
      b[p] += Z[r][p] * y[r];
      for (let q = 0; q < D; q++) A[p][q] += Z[r][p] * Z[r][q];
    }
  }
  for (let p = 1; p < D; p++) A[p][p] += lambda;
  // Gaussian elimination
  for (let p = 0; p < D; p++) {
    let piv = p;
    for (let q = p + 1; q < D; q++) if (Math.abs(A[q][p]) > Math.abs(A[piv][p])) piv = q;
    [A[p], A[piv]] = [A[piv], A[p]];
    [b[p], b[piv]] = [b[piv], b[p]];
    for (let q = p + 1; q < D; q++) {
      const f = A[q][p] / A[p][p];
      for (let k = p; k < D; k++) A[q][k] -= f * A[p][k];
      b[q] -= f * b[p];
    }
  }
  const w = new Array(D).fill(0);
  for (let p = D - 1; p >= 0; p--) {
    let s = b[p];
    for (let k = p + 1; k < D; k++) s -= A[p][k] * w[k];
    w[p] = s / A[p][p];
  }
  return (row) => w[0] + row.reduce((s, v, k) => s + w[k + 1] * ((v - mu[k]) / sd[k]), 0);
}

function trainML(bars, I, mktRet, useGap) {
  const X = [], yu = [], yd = [], naive = [];
  for (let i = 25; i < bars.length; i++) {
    const pc = bars[i - 1].c, o = bars[i].o;
    const gap = o / pc - 1;
    X.push(featureRow(bars, I, mktRet, i, useGap ? gap : undefined));
    const base = useGap ? o : pc;
    yu.push(bars[i].h / base - 1);
    yd.push(1 - bars[i].l / base);
    naive.push(bars[i - 1].h / bars[i - 2].c - 1);
  }
  if (X.length < 150) throw new Error('Not enough history for the ML model');
  const split = Math.floor(X.length * 0.85);
  const evalSide = (y) => {
    const f = ridgeFit(X.slice(0, split), y.slice(0, split));
    const resid = [];
    for (let k = split; k < X.length; k++) resid.push(y[k] - f(X[k]));
    const trainResid = X.slice(0, split).map((r, k) => y[k] - f(r));
    return { mae: mean(resid.map(Math.abs)) * 100, q90: quantile(trainResid, 0.9) };
  };
  const eu = evalSide(yu), ed = evalSide(yd);
  // band coverage on test set
  const fu = ridgeFit(X.slice(0, split), yu.slice(0, split));
  const fd = ridgeFit(X.slice(0, split), yd.slice(0, split));
  let covU = 0, covD = 0;
  for (let k = split; k < X.length; k++) {
    if (yu[k] <= fu(X[k]) + eu.q90) covU++;
    if (yd[k] <= fd(X[k]) + ed.q90) covD++;
  }
  const nTest = X.length - split;
  const naiveMae = mean(naive.slice(split).map((v, k) => Math.abs(v - yu[split + k]))) * 100;
  return {
    up: ridgeFit(X, yu), dn: ridgeFit(X, yd), q90u: eu.q90, q90d: ed.q90,
    metrics: { maeUp: eu.mae, maeDn: ed.mae, naiveUp: naiveMae, covUp: (100 * covU) / nTest, covDn: (100 * covD) / nTest, testDays: nTest },
  };
}


// Neural networks (ANN + LSTM) vs ridge vs naive, all evaluated on the SAME unseen test days.
// Targets are scaled by ATR% so one network works across price levels.
function trainNeural(bars, I, mktRet, useGap, liveRow, { lstm = true } = {}) {
  const rows = [], Y = [], atrp = [], naiveU = [], naiveD = [];
  for (let i = 25; i < bars.length; i++) {
    const pc = bars[i - 1].c, o = bars[i].o, base = useGap ? o : pc;
    rows.push(featureRow(bars, I, mktRet, i, useGap ? o / pc - 1 : undefined));
    const a = I.atr[i - 1] / pc;
    atrp.push(a);
    Y.push([(bars[i].h / base - 1) / a, (1 - bars[i].l / base) / a]);
    naiveU.push(bars[i - 1].h / bars[i - 2].c - 1); naiveD.push(1 - bars[i - 1].l / bars[i - 2].c);
  }
  const keep = Math.min(rows.length, 560), off = rows.length - keep;
  const R = rows.slice(off), T = Y.slice(off), A = atrp.slice(off);
  const split = Math.floor(keep * 0.85);
  const d = R[0].length;
  const mu = new Array(d).fill(0), sd = new Array(d).fill(0);
  for (let k = 0; k < split; k++) R[k].forEach((v, j) => (mu[j] += v / split));
  for (let k = 0; k < split; k++) R[k].forEach((v, j) => (sd[j] += (v - mu[j]) ** 2 / split));
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  const z = (r) => Float64Array.from(r.map((v, j) => Math.max(-6, Math.min(6, (v - mu[j]) / sd[j]))));
  const Z = R.map(z), zl = z(liveRow);
  const test = (pred) => { // pred(k) -> [upRatio, dnRatio]; returns MAE in %
    let eu = 0, ed = 0;
    for (let k = split; k < keep; k++) { const p = pred(k); eu += Math.abs((p[0] - T[k][0]) * A[k]); ed += Math.abs((p[1] - T[k][1]) * A[k]); }
    const m = keep - split; return { maeUp: (eu / m) * 100, maeDn: (ed / m) * 100 };
  };
  const out = { testDays: keep - split, models: {} };
  out.models['Naive (yesterday)'] = (() => { let eu = 0, ed = 0; for (let k = split; k < keep; k++) { eu += Math.abs(naiveU[off + k] - T[k][0] * A[k]); ed += Math.abs(naiveD[off + k] - T[k][1] * A[k]); } const m = keep - split; return { maeUp: (eu / m) * 100, maeDn: (ed / m) * 100 }; })();
  const fu = ridgeFit(Z.slice(0, split).map((x) => Array.from(x)), T.slice(0, split).map((t) => t[0]));
  const fd = ridgeFit(Z.slice(0, split).map((x) => Array.from(x)), T.slice(0, split).map((t) => t[1]));
  out.models['Ridge regression'] = test((k) => [fu(Array.from(Z[k])), fd(Array.from(Z[k]))]);
  const mlp = new MLP(d, [16, 8], 2, 7);
  const trM = train(mlp, Z.slice(0, split), T.slice(0, split), { epochs: 60, lr: 0.003, patience: 8 });
  out.models['ANN (MLP 16-8)'] = { ...test((k) => mlp.predict(Z[k])), epochs: trM.epochs, pred: mlp.predict(zl) };
  if (lstm) {
    const SEQ = 8;
    const seqAt = (k) => Z.slice(k - SEQ + 1, k + 1);
    const idx = []; for (let k = SEQ - 1; k < split; k++) idx.push(k);
    const net = new LSTM(d, 8, 2, 11);
    const trL = train(net, idx.map(seqAt), idx.map((k) => T[k]), { epochs: 20, lr: 0.004, patience: 5 });
    out.models['LSTM (8 units, 8-day memory)'] = { ...test((k) => net.predict(seqAt(k))), epochs: trL.epochs, pred: net.predict([...Z.slice(keep - SEQ + 1), zl]) };
  }
  out.liveAtrPct = I.atr[bars.length - 1] / bars[bars.length - 1].c;
  return out;
}

export function predictRange(completed, I, live, mktRet, targetDate, gapHint = 0, { neural = true, lstm = true } = {}) {
  const n = completed.length, last = completed[n - 1];
  const prevClose = last.c;
  const hasOpen = !!live && isFinite(live.o);
  // Before the open, shift the centre by the opening gap the global markets imply
  const cueGap = hasOpen ? 0 : Math.max(-0.05, Math.min(0.05, gapHint || 0));
  const anchor = hasOpen ? live.o : prevClose * (1 + cueGap);
  const gap = hasOpen ? live.o / prevClose - 1 : undefined;
  const est = {};

  // 1. Adaptive ATR: this stock's median (move / ATR%) over the last 250 days
  const ku = [], kd = [];
  for (let i = Math.max(25, n - 250); i < n; i++) {
    const ap = I.atr[i - 1] / completed[i - 1].c;
    const base = hasOpen ? completed[i].o : completed[i - 1].c;
    ku.push((completed[i].h / base - 1) / ap);
    kd.push((1 - completed[i].l / base) / ap);
  }
  const atrPct = I.atr[n - 1] / prevClose;
  est['Adaptive ATR'] = [anchor * (1 - median(kd) * atrPct), anchor * (1 + median(ku) * atrPct)];

  // 2. EWMA volatility (λ = 0.94)
  let v = 0;
  for (let i = 1; i < 31; i++) v += Math.log(completed[i].c / completed[i - 1].c) ** 2 / 30;
  for (let i = 31; i < n; i++) v = 0.94 * v + 0.06 * Math.log(completed[i].c / completed[i - 1].c) ** 2;
  const sigma = Math.sqrt(v);
  const exc = 0.798 * sigma;
  est['EWMA volatility'] = [anchor * Math.exp(-exc), anchor * Math.exp(exc)];

  // 3 & 4. Pivots
  const pv = pivots(last.h, last.l, last.c);
  est['Classic pivot S1/R1'] = [pv.Classic.S1, pv.Classic.R1];
  est['Camarilla L3/H3'] = [pv.Camarilla.S3, pv.Camarilla.R3];

  // 5. ML
  let ml = null, band = null;
  try {
    const m = trainML(completed, I, mktRet, hasOpen);
    const row = featureRow([...completed, { o: hasOpen ? live.o : prevClose, h: 0, l: 0, c: 0 }], I, mktRet, n, gap);
    const up = Math.max(m.up(row), 0), dn = Math.max(m.dn(row), 0);
    est['ML (ridge regression)'] = [anchor * (1 - dn), anchor * (1 + up)];
    band = [anchor * (1 - dn - m.q90d), anchor * (1 + up + m.q90u)];
    ml = m.metrics;
  } catch (e) {
    ml = { error: e.message };
  }

  // 6. Neural networks — the better of ANN / LSTM joins the blend if it beats ridge on unseen days
  let neuralInfo = null, nnKey = null;
  if (neural) {
    try {
      const liveRow = featureRow([...completed, { o: hasOpen ? live.o : prevClose, h: 0, l: 0, c: 0 }], I, mktRet, n, gap);
      neuralInfo = trainNeural(completed, I, mktRet, hasOpen, liveRow, { lstm });
      const cand = Object.entries(neuralInfo.models).filter(([, m]) => m.pred);
      cand.sort((a, b) => a[1].maeUp + a[1].maeDn - (b[1].maeUp + b[1].maeDn));
      if (cand.length) {
        const [name, m] = cand[0];
        const a = neuralInfo.liveAtrPct;
        nnKey = `Neural net: ${name.split(' (')[0]}`;
        est[nnKey] = [anchor * (1 - Math.max(0, m.pred[1]) * a), anchor * (1 + Math.max(0, m.pred[0]) * a)];
        const ridge = neuralInfo.models['Ridge regression'];
        neuralInfo.chosen = name;
        neuralInfo.beatsRidge = m.maeUp + m.maeDn < ridge.maeUp + ridge.maeDn;
      }
    } catch (e) {
      neuralInfo = { error: e.message };
    }
  }

  const weights = { 'ML (ridge regression)': 0.35, 'Adaptive ATR': 0.25, 'EWMA volatility': 0.2, 'Classic pivot S1/R1': hasOpen ? 0.05 : 0.1, 'Camarilla L3/H3': hasOpen ? 0.05 : 0.1 };
  if (nnKey) { weights[nnKey] = neuralInfo.beatsRidge ? 0.25 : 0.08; if (neuralInfo.beatsRidge) weights['ML (ridge regression)'] = 0.2; }
  const keys = Object.keys(est);
  const wt = keys.reduce((s, k) => s + weights[k], 0);
  let low = keys.reduce((s, k) => s + est[k][0] * weights[k], 0) / wt;
  let high = keys.reduce((s, k) => s + est[k][1] * weights[k], 0) / wt;
  if (!band) band = [anchor * Math.exp(-1.6 * sigma), anchor * Math.exp(1.6 * sigma)];
  let wideLow = Math.min(band[0], low), wideHigh = Math.max(band[1], high);
  let realized = null;
  if (live) {
    realized = { high: live.h, low: live.l, last: live.c };
    low = Math.min(low, live.l);
    high = Math.max(high, live.h);
    wideLow = Math.min(wideLow, live.l);
    wideHigh = Math.max(wideHigh, live.h);
  }
  return {
    targetDate, anchor, anchorType: hasOpen ? "today's open" : cueGap ? 'previous close + global cue' : 'previous close', prevClose, cueGapPct: cueGap * 100,
    gapPct: hasOpen ? gap * 100 : null, low, high, wideLow, wideHigh,
    estimates: est, weights, pivots: pv, neural: neuralInfo, sigmaPct: sigma * 100, atr: I.atr[n - 1], ml, realized,
  };
}
