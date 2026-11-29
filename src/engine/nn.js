// Small neural networks written from scratch (no libraries) so they train on the phone.
//  · MLP  — feed-forward ANN: input → 16 tanh → 8 tanh → 2 outputs
//  · LSTM — one LSTM layer (hidden 10) over the last 8 days of features → dense → 2 outputs
// Both are trained with Adam on mean-squared error, with early stopping on a validation slice.

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const randn = (r) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

function mat(rows, cols, r, scale) { const m = new Float64Array(rows * cols); if (r) for (let i = 0; i < m.length; i++) m[i] = randn(r) * scale; return m; }

class Adam {
  constructor(params, lr = 0.003) {
    this.p = params; this.lr = lr; this.t = 0;
    this.m = params.map((x) => new Float64Array(x.length)); this.v = params.map((x) => new Float64Array(x.length));
  }
  step(grads) {
    this.t++;
    const b1 = 0.9, b2 = 0.999, lr = (this.lr * Math.sqrt(1 - b2 ** this.t)) / (1 - b1 ** this.t);
    for (let k = 0; k < this.p.length; k++) {
      const p = this.p[k], g = grads[k], m = this.m[k], v = this.v[k];
      for (let i = 0; i < p.length; i++) {
        const gi = Math.max(-5, Math.min(5, g[i]));
        m[i] = b1 * m[i] + (1 - b1) * gi; v[i] = b2 * v[i] + (1 - b2) * gi * gi;
        p[i] -= (lr * m[i]) / (Math.sqrt(v[i]) + 1e-8);
      }
    }
  }
}

// ---------------------------------------------------------------- MLP
export class MLP {
  constructor(nIn, sizes = [16, 8], nOut = 2, seed = 7) {
    const r = rng(seed);
    this.layers = [];
    let prev = nIn;
    for (const h of [...sizes, nOut]) { this.layers.push({ W: mat(h, prev, r, Math.sqrt(1 / prev)), b: new Float64Array(h), nIn: prev, nOut: h }); prev = h; }
  }
  params() { return this.layers.flatMap((L) => [L.W, L.b]); }
  forward(x) {
    const acts = [x];
    let a = x;
    this.layers.forEach((L, li) => {
      const z = new Float64Array(L.nOut);
      for (let o = 0; o < L.nOut; o++) { let s = L.b[o]; for (let i = 0; i < L.nIn; i++) s += L.W[o * L.nIn + i] * a[i]; z[o] = li < this.layers.length - 1 ? Math.tanh(s) : s; }
      acts.push(z); a = z;
    });
    return acts;
  }
  predict(x) { const a = this.forward(x); return a[a.length - 1]; }
  /** accumulates gradients of 0.5·Σ(y−t)² into grads; returns loss */
  backward(x, t, grads) {
    const acts = this.forward(x);
    const out = acts[acts.length - 1];
    let delta = new Float64Array(out.length);
    let loss = 0;
    for (let o = 0; o < out.length; o++) { delta[o] = out[o] - t[o]; loss += 0.5 * delta[o] ** 2; }
    for (let li = this.layers.length - 1; li >= 0; li--) {
      const L = this.layers[li], a = acts[li], gW = grads[2 * li], gb = grads[2 * li + 1];
      const prevDelta = new Float64Array(L.nIn);
      for (let o = 0; o < L.nOut; o++) {
        gb[o] += delta[o];
        for (let i = 0; i < L.nIn; i++) { gW[o * L.nIn + i] += delta[o] * a[i]; prevDelta[i] += L.W[o * L.nIn + i] * delta[o]; }
      }
      if (li > 0) for (let i = 0; i < L.nIn; i++) prevDelta[i] *= 1 - a[i] * a[i]; // tanh'
      delta = prevDelta;
    }
    return loss;
  }
}

// ---------------------------------------------------------------- LSTM
const sig = (x) => 1 / (1 + Math.exp(-x));
export class LSTM {
  constructor(nIn, hidden = 10, nOut = 2, seed = 11) {
    const r = rng(seed), H = hidden, Z = nIn + H;
    this.nIn = nIn; this.H = H; this.nOut = nOut;
    this.W = mat(4 * H, Z, r, Math.sqrt(1 / Z)); // gates stacked: input, forget, cell, output
    this.b = new Float64Array(4 * H); for (let h = 0; h < H; h++) this.b[H + h] = 1; // forget-gate bias 1
    this.Wy = mat(nOut, H, r, Math.sqrt(1 / H)); this.by = new Float64Array(nOut);
  }
  params() { return [this.W, this.b, this.Wy, this.by]; }
  forward(seq) {
    const H = this.H, Z = this.nIn + H;
    let h = new Float64Array(H), c = new Float64Array(H);
    const cache = [];
    for (const x of seq) {
      const z = new Float64Array(Z); z.set(x); z.set(h, this.nIn);
      const g = new Float64Array(4 * H);
      for (let k = 0; k < 4 * H; k++) { let s = this.b[k]; const off = k * Z; for (let j = 0; j < Z; j++) s += this.W[off + j] * z[j]; g[k] = s; }
      const i = new Float64Array(H), f = new Float64Array(H), gg = new Float64Array(H), o = new Float64Array(H), cn = new Float64Array(H), hn = new Float64Array(H);
      for (let k = 0; k < H; k++) {
        i[k] = sig(g[k]); f[k] = sig(g[H + k]); gg[k] = Math.tanh(g[2 * H + k]); o[k] = sig(g[3 * H + k]);
        cn[k] = f[k] * c[k] + i[k] * gg[k]; hn[k] = o[k] * Math.tanh(cn[k]);
      }
      cache.push({ z, i, f, gg, o, cPrev: c, c: cn, h: hn });
      h = hn; c = cn;
    }
    const y = new Float64Array(this.nOut);
    for (let k = 0; k < this.nOut; k++) { let s = this.by[k]; for (let j = 0; j < H; j++) s += this.Wy[k * H + j] * h[j]; y[k] = s; }
    return { y, cache, h };
  }
  predict(seq) { return this.forward(seq).y; }
  backward(seq, t, grads) {
    const H = this.H, Z = this.nIn + H;
    const { y, cache, h } = this.forward(seq);
    const [gW, gb, gWy, gby] = grads;
    let loss = 0;
    const dy = new Float64Array(this.nOut);
    for (let k = 0; k < this.nOut; k++) { dy[k] = y[k] - t[k]; loss += 0.5 * dy[k] ** 2; }
    let dh = new Float64Array(H), dc = new Float64Array(H);
    for (let k = 0; k < this.nOut; k++) { gby[k] += dy[k]; for (let j = 0; j < H; j++) { gWy[k * H + j] += dy[k] * h[j]; dh[j] += this.Wy[k * H + j] * dy[k]; } }
    for (let s = cache.length - 1; s >= 0; s--) {
      const C = cache[s];
      const dg = new Float64Array(4 * H);
      const dcPrev = new Float64Array(H);
      for (let k = 0; k < H; k++) {
        const tc = Math.tanh(C.c[k]);
        const dck = dc[k] + dh[k] * C.o[k] * (1 - tc * tc);
        dg[3 * H + k] = dh[k] * tc * C.o[k] * (1 - C.o[k]);
        dg[k] = dck * C.gg[k] * C.i[k] * (1 - C.i[k]);
        dg[H + k] = dck * C.cPrev[k] * C.f[k] * (1 - C.f[k]);
        dg[2 * H + k] = dck * C.i[k] * (1 - C.gg[k] * C.gg[k]);
        dcPrev[k] = dck * C.f[k];
      }
      const dz = new Float64Array(Z);
      for (let k = 0; k < 4 * H; k++) {
        if (dg[k] === 0) continue;
        gb[k] += dg[k];
        const off = k * Z;
        for (let j = 0; j < Z; j++) { gW[off + j] += dg[k] * C.z[j]; dz[j] += this.W[off + j] * dg[k]; }
      }
      dh = dz.slice(this.nIn); dc = dcPrev;
    }
    return loss;
  }
}

/** Generic mini-batch trainer with early stopping. X: inputs (vectors or sequences), Y: targets. */
export function train(model, X, Y, { epochs = 40, batch = 32, lr = 0.003, valFrac = 0.15, patience = 6, seed = 3 } = {}) {
  const nVal = Math.max(10, Math.floor(X.length * valFrac));
  const nTr = X.length - nVal;
  const params = model.params();
  const opt = new Adam(params, lr);
  const r = rng(seed);
  const idx = Array.from({ length: nTr }, (_, i) => i);
  const valLoss = () => { let s = 0; for (let k = nTr; k < X.length; k++) { const p = model.predict(X[k]); for (let o = 0; o < p.length; o++) s += (p[o] - Y[k][o]) ** 2; } return s / nVal; };
  let best = Infinity, bestParams = null, bad = 0, ep = 0;
  for (; ep < epochs; ep++) {
    for (let k = idx.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [idx[k], idx[j]] = [idx[j], idx[k]]; }
    for (let s = 0; s < nTr; s += batch) {
      const grads = params.map((p) => new Float64Array(p.length));
      const end = Math.min(nTr, s + batch);
      for (let k = s; k < end; k++) model.backward(X[idx[k]], Y[idx[k]], grads);
      const m = end - s;
      grads.forEach((g) => { for (let q = 0; q < g.length; q++) g[q] /= m; });
      opt.step(grads);
    }
    const vl = valLoss();
    if (vl < best - 1e-6) { best = vl; bestParams = params.map((p) => Float64Array.from(p)); bad = 0; } else if (++bad >= patience) break;
  }
  if (bestParams) params.forEach((p, k) => p.set(bestParams[k]));
  return { epochs: ep + 1, valLoss: best };
}

/** Numerical gradient check (used in tests) */
export function gradCheck(model, x, t, eps = 1e-5) {
  const params = model.params();
  const grads = params.map((p) => new Float64Array(p.length));
  model.backward(x, t, grads);
  let maxRel = 0;
  const lossAt = () => { const y = model.predict(x); let s = 0; for (let o = 0; o < y.length; o++) s += 0.5 * (y[o] - t[o]) ** 2; return s; };
  for (let k = 0; k < params.length; k++) {
    for (let q = 0; q < Math.min(params[k].length, 25); q++) {
      const i = Math.floor((q * 7919) % params[k].length);
      const old = params[k][i];
      params[k][i] = old + eps; const lp = lossAt();
      params[k][i] = old - eps; const lm = lossAt();
      params[k][i] = old;
      const num = (lp - lm) / (2 * eps), ana = grads[k][i];
      const rel = Math.abs(num - ana) / Math.max(1e-7, Math.abs(num) + Math.abs(ana));
      if (Math.abs(num) + Math.abs(ana) > 1e-7) maxRel = Math.max(maxRel, rel);
    }
  }
  return maxRel;
}
