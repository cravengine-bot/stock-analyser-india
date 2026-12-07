// "Will Target 1 come before the stop?" filter (meta-labeling).
// A small logistic-regression model trained by scripts/ab.mjs on thousands of backtested intraday trades
// (older history only), checked on a locked 6-month period it never saw. Same features in the A/B test and the scanner.

const num = (x, d = 0) => (Number.isFinite(x) ? x : d);
const clip = (x, a = -5, b = 5) => Math.max(a, Math.min(b, x));

/** Feature vector (object) for one setup on day i. sc = intraday score, plan = intraday plan. */
export function metaFeatures(bars, I, i, sc, plan, { niftyUp, vix } = {}) {
  const b = bars[i], p = bars[i - 1] || b, atr = num(I.atr[i], b.c * 0.02) || 1;
  const R = Math.abs(plan.entry - plan.stop) || atr, t1 = plan.targets?.[0] ?? plan.entry;
  const f = {
    quality: num(sc.quality) / 100,
    rsi: num(I.rsi?.[i], 50) / 100,
    atrPct: clip((100 * atr) / b.c, 0, 10),
    ema9: clip((b.c - num(I.ema9?.[i], b.c)) / atr),
    ema21: clip((b.c - num(I.ema21?.[i], b.c)) / atr),
    d1: clip((b.c - p.c) / atr),
    rangePos: b.h > b.l ? (b.c - b.l) / (b.h - b.l) : 0.5,
    volRatio: clip(b.v / (num(I.volSma20?.[i]) || b.v || 1), 0, 6),
    t1R: clip(Math.abs(t1 - plan.entry) / R, 0, 6),
    entryGap: clip(Math.abs(b.c - plan.entry) / atr, 0, 4),
    riskAtr: clip(R / atr, 0, 4),
    niftyUp: niftyUp ? 1 : 0,
    narrowCpr: sc.narrowCpr ? 1 : 0,
    vix: clip(num(vix, 15) / 20, 0, 3),
  };
  for (const c of sc.checks || []) f[`c:${c.name}`] = clip(num(c.s), -2, 2);
  return f;
}

/** Probability (0–1) that Target 1 is hit before the stop. model = { names, mean, std, w, b } */
export function metaPredict(model, f) {
  if (!model?.w) return null;
  let z = model.b;
  model.names.forEach((n, k) => { z += model.w[k] * ((num(f[n]) - model.mean[k]) / (model.std[k] || 1)); });
  return 1 / (1 + Math.exp(-z));
}

/** Fit L2 logistic regression. rows = [{ f, y }] */
export function metaFit(rows, { l2 = 1, iters = 400, lr = 0.2, minCount = 50 } = {}) {
  const count = {};
  for (const r of rows) for (const k of Object.keys(r.f)) count[k] = (count[k] || 0) + 1;
  const names = Object.keys(count).filter((k) => count[k] >= Math.min(minCount, rows.length * 0.05)).sort();
  const X = rows.map((r) => names.map((n) => num(r.f[n])));
  const mean = names.map((_, k) => X.reduce((a, x) => a + x[k], 0) / X.length);
  const std = names.map((_, k) => Math.sqrt(X.reduce((a, x) => a + (x[k] - mean[k]) ** 2, 0) / X.length) || 1);
  const Z = X.map((x) => x.map((v, k) => (v - mean[k]) / std[k]));
  const y = rows.map((r) => r.y), n = rows.length;
  const w = names.map(() => 0);
  let b = Math.log((y.reduce((a, v) => a + v, 0) + 1) / (n - y.reduce((a, v) => a + v, 0) + 1));
  for (let it = 0; it < iters; it++) {
    const g = names.map(() => 0); let gb = 0;
    for (let j = 0; j < n; j++) {
      let z = b; for (let k = 0; k < names.length; k++) z += w[k] * Z[j][k];
      const e = 1 / (1 + Math.exp(-z)) - y[j];
      gb += e; for (let k = 0; k < names.length; k++) g[k] += e * Z[j][k];
    }
    b -= (lr * gb) / n;
    for (let k = 0; k < names.length; k++) w[k] -= lr * (g[k] / n + (l2 * w[k]) / n);
  }
  const r4 = (v) => Math.round(v * 1e4) / 1e4;
  return { names, mean: mean.map(r4), std: std.map(r4), w: w.map(r4), b: r4(b) };
}
