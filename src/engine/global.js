// How Indian and international markets move this stock.
//  · "same"  = market trades in the same session as NSE (Asia, India) → same-day returns
//  · "prev"  = market closes after NSE (US, Europe, commodities) → its move feeds into
//              India's NEXT session (an "overnight cue"), so we pair it with the next NSE day.
import { fetchDaily } from './data';

export const MARKETS = [
  { sym: '^NSEI', name: 'Nifty 50', country: 'India', flag: '🇮🇳', align: 'same', group: 'India' },
  { sym: '^BSESN', name: 'Sensex', country: 'India', flag: '🇮🇳', align: 'same', group: 'India' },
  { sym: '^NSEBANK', name: 'Nifty Bank', country: 'India', flag: '🇮🇳', align: 'same', group: 'India' },
  { sym: '^GSPC', name: 'S&P 500', country: 'USA', flag: '🇺🇸', align: 'prev', group: 'Americas' },
  { sym: '^IXIC', name: 'Nasdaq', country: 'USA', flag: '🇺🇸', align: 'prev', group: 'Americas' },
  { sym: '^DJI', name: 'Dow Jones', country: 'USA', flag: '🇺🇸', align: 'prev', group: 'Americas' },
  { sym: '^FTSE', name: 'FTSE 100', country: 'UK', flag: '🇬🇧', align: 'prev', group: 'Europe' },
  { sym: '^GDAXI', name: 'DAX', country: 'Germany', flag: '🇩🇪', align: 'prev', group: 'Europe' },
  { sym: '^FCHI', name: 'CAC 40', country: 'France', flag: '🇫🇷', align: 'prev', group: 'Europe' },
  { sym: '^N225', name: 'Nikkei 225', country: 'Japan', flag: '🇯🇵', align: 'same', group: 'Asia' },
  { sym: '^HSI', name: 'Hang Seng', country: 'Hong Kong', flag: '🇭🇰', align: 'same', group: 'Asia' },
  { sym: '000001.SS', name: 'Shanghai Composite', country: 'China', flag: '🇨🇳', align: 'same', group: 'Asia' },
  { sym: '^KS11', name: 'KOSPI', country: 'South Korea', flag: '🇰🇷', align: 'same', group: 'Asia' },
  { sym: '^TWII', name: 'Taiwan Weighted', country: 'Taiwan', flag: '🇹🇼', align: 'same', group: 'Asia' },
  { sym: '^STI', name: 'Straits Times', country: 'Singapore', flag: '🇸🇬', align: 'same', group: 'Asia' },
  { sym: '^AXJO', name: 'ASX 200', country: 'Australia', flag: '🇦🇺', align: 'same', group: 'Asia' },
  { sym: 'BZ=F', name: 'Brent crude', country: 'Oil', flag: '🛢️', align: 'prev', group: 'Macro' },
  { sym: 'INR=X', name: 'USD/INR', country: 'Rupee', flag: '💱', align: 'same', group: 'Macro' },
  { sym: 'GC=F', name: 'Gold', country: 'Gold', flag: '🥇', align: 'prev', group: 'Macro' },
  { sym: '^VIX', name: 'US VIX (fear index)', country: 'USA', flag: '🇺🇸', align: 'prev', group: 'Macro' },
];

// Yahoo sector → NSE sector index
export const SECTOR_INDEX = {
  Technology: ['^CNXIT', 'Nifty IT'], 'Financial Services': ['^NSEBANK', 'Nifty Bank'], 'Consumer Cyclical': ['^CNXAUTO', 'Nifty Auto'],
  Healthcare: ['^CNXPHARMA', 'Nifty Pharma'], 'Consumer Defensive': ['^CNXFMCG', 'Nifty FMCG'], 'Basic Materials': ['^CNXMETAL', 'Nifty Metal'],
  Energy: ['^CNXENERGY', 'Nifty Energy'], Utilities: ['^CNXENERGY', 'Nifty Energy'], 'Real Estate': ['^CNXREALTY', 'Nifty Realty'],
  Industrials: ['^CNXINFRA', 'Nifty Infra'], 'Communication Services': ['^CNXMEDIA', 'Nifty Media'],
};

const lr = (a, b) => Math.log(a / b);

function returnsByDate(bars) {
  const m = {};
  for (let i = 1; i < bars.length; i++) m[bars[i].date] = lr(bars[i].c, bars[i - 1].c);
  return m;
}

export function stats(xs, ys) {
  const n = xs.length;
  if (n < 40) return null;
  const mx = xs.reduce((s, x) => s + x, 0) / n, my = ys.reduce((s, y) => s + y, 0) / n;
  let cov = 0, vx = 0, vy = 0;
  for (let i = 0; i < n; i++) { cov += (xs[i] - mx) * (ys[i] - my); vx += (xs[i] - mx) ** 2; vy += (ys[i] - my) ** 2; }
  const corr = cov / Math.sqrt(vx * vy), beta = cov / vx;
  // Conditional behaviour on big down / up days of the market (|move| > 1σ)
  const sd = Math.sqrt(vx / (n - 1));
  const down = [], up = [];
  for (let i = 0; i < n; i++) { if (xs[i] < -sd) down.push(ys[i]); if (xs[i] > sd) up.push(ys[i]); }
  const avg = (a) => (a.length ? (a.reduce((s, x) => s + x, 0) / a.length) * 100 : NaN);
  return {
    n, corr, beta, r2: corr * corr, sdPct: sd * 100,
    downDays: down.length, downAvg: avg(down), downFellPct: down.length ? (100 * down.filter((y) => y < 0).length) / down.length : NaN,
    upDays: up.length, upAvg: avg(up), upRosePct: up.length ? (100 * up.filter((y) => y > 0).length) / up.length : NaN,
  };
}

// Pair stock returns with a market's returns, respecting time zones.
export function align(stockBars, mktBars, mode, lookback = 500) {
  const sRet = returnsByDate(stockBars);
  const mDates = mktBars.map((b) => b.date);
  const mRet = returnsByDate(mktBars);
  const xs = [], ys = [], dates = [];
  let j = 0;
  const sDates = stockBars.slice(-lookback - 1).map((b) => b.date).slice(1);
  for (const d of sDates) {
    if (sRet[d] === undefined) continue;
    let md;
    if (mode === 'same') md = mRet[d] !== undefined ? d : null;
    else {
      while (j < mDates.length && mDates[j] < d) j++;
      md = j > 0 ? mDates[j - 1] : null; // last market session that closed before this NSE session
    }
    if (md && mRet[md] !== undefined && isFinite(mRet[md])) { xs.push(mRet[md]); ys.push(sRet[d]); dates.push(d); }
  }
  return { xs, ys, dates };
}

function ridge(X, y, lambda = 2) {
  const n = X.length, d = X[0].length;
  const mu = Array(d).fill(0), sd = Array(d).fill(0);
  X.forEach((r) => r.forEach((v, k) => (mu[k] += v / n)));
  X.forEach((r) => r.forEach((v, k) => (sd[k] += (v - mu[k]) ** 2 / n)));
  for (let k = 0; k < d; k++) sd[k] = Math.sqrt(sd[k]) || 1;
  const Z = X.map((r) => [1, ...r.map((v, k) => (v - mu[k]) / sd[k])]), D = d + 1;
  const A = Array.from({ length: D }, () => Array(D).fill(0)), b = Array(D).fill(0);
  Z.forEach((z, r) => { for (let p = 0; p < D; p++) { b[p] += z[p] * y[r]; for (let q = 0; q < D; q++) A[p][q] += z[p] * z[q]; } });
  for (let p = 1; p < D; p++) A[p][p] += lambda;
  for (let p = 0; p < D; p++) {
    let pv = p;
    for (let q = p + 1; q < D; q++) if (Math.abs(A[q][p]) > Math.abs(A[pv][p])) pv = q;
    [A[p], A[pv]] = [A[pv], A[p]]; [b[p], b[pv]] = [b[pv], b[p]];
    for (let q = p + 1; q < D; q++) { const f = A[q][p] / A[p][p]; for (let k = p; k < D; k++) A[q][k] -= f * A[p][k]; b[q] -= f * b[p]; }
  }
  const w = Array(D).fill(0);
  for (let p = D - 1; p >= 0; p--) { let s = b[p]; for (let k = p + 1; k < D; k++) s -= A[p][k] * w[k]; w[p] = s / A[p][p]; }
  const f = (row) => w[0] + row.reduce((s, v, k) => s + w[k + 1] * ((v - mu[k]) / sd[k]), 0);
  return { f, w, mu, sd };
}

export async function globalAnalysis(stockBars, sector, nseLastDate, preloaded = null) {
  const list = [...MARKETS];
  const sec = SECTOR_INDEX[sector];
  if (sec && !list.find((m) => m.sym === sec[0])) list.splice(2, 0, { sym: sec[0], name: sec[1], country: 'India', flag: '🇮🇳', align: 'same', group: 'India', sector: true });

  const results = preloaded
    ? list.map((m) => (preloaded[m.sym] ? { status: 'fulfilled', value: { bars: preloaded[m.sym] } } : { status: 'rejected' }))
    : await Promise.allSettled(list.map((m) => fetchDaily(m.sym, '2y')));
  const data = {};
  const rows = [];
  list.forEach((m, k) => {
    if (results[k].status !== 'fulfilled') return;
    const bars = results[k].value.bars;
    if (bars.length < 60) return;
    data[m.sym] = bars;
    const { xs, ys } = align(stockBars, bars, m.align);
    const st = stats(xs, ys);
    if (!st) return;
    const n = bars.length;
    const last = bars[n - 1], prev = bars[n - 2];
    const lastMove = (last.c / prev.c - 1) * 100;
    // Has this market moved since NSE's last completed session? (that move is still to be priced in)
    const fresh = m.align === 'prev' ? last.date >= nseLastDate : last.date > nseLastDate;
    const c = bars.map((b) => b.c);
    rows.push({
      ...m, ...st, last: last.c, lastDate: last.date, lastMove, fresh,
      impliedPct: st.beta * lastMove, ret1m: (c[n - 1] / c[Math.max(0, n - 22)] - 1) * 100,
    });
  });

  const india = rows.filter((r) => r.group === 'India');
  const intl = rows.filter((r) => r.group !== 'India').sort((a, b) => Math.abs(b.corr) - Math.abs(a.corr));
  const topCountries = [];
  for (const r of intl) {
    if (r.group === 'Macro') continue;
    if (!topCountries.find((t) => t.country === r.country)) topCountries.push(r);
    if (topCountries.length >= 4) break;
  }

  // Overnight-cue model: NSE opening gap explained by markets that closed after NSE's last close
  let cue = null;
  try {
    const feats = ['^GSPC', '^IXIC', '^GDAXI', '^FTSE', 'BZ=F', '^VIX'].filter((s) => data[s]);
    const gapByDate = {};
    for (let i = 1; i < stockBars.length; i++) gapByDate[stockBars[i].date] = stockBars[i].o / stockBars[i - 1].c - 1;
    const aligned = feats.map((s) => align(stockBars, data[s], 'prev'));
    const common = aligned[0].dates.filter((d) => aligned.every((a) => a.dates.includes(d)));
    const X = [], y = [];
    for (const d of common) {
      X.push(aligned.map((a) => a.xs[a.dates.indexOf(d)]));
      y.push(gapByDate[d]);
    }
    if (X.length > 150) {
      const split = Math.floor(X.length * 0.8);
      const m1 = ridge(X.slice(0, split), y.slice(0, split));
      const yt = y.slice(split), pt = X.slice(split).map(m1.f);
      const myt = yt.reduce((s, v) => s + v, 0) / yt.length;
      const ssr = yt.reduce((s, v, i) => s + (v - pt[i]) ** 2, 0), sst = yt.reduce((s, v) => s + (v - myt) ** 2, 0);
      const model = ridge(X, y);
      // Latest overnight moves = each market's most recent session that closed after NSE's last close
      const latest = feats.map((s) => {
        const b = data[s], n = b.length;
        return b[n - 1].date >= nseLastDate ? lr(b[n - 1].c, b[n - 2].c) : 0;
      });
      const contrib = feats.map((s, k) => ({ sym: s, name: list.find((m) => m.sym === s).name, move: (Math.exp(latest[k]) - 1) * 100, effect: (model.w[k + 1] * (latest[k] - model.mu[k]) / model.sd[k]) * 100 }));
      const r2t = sst > 0 ? 1 - ssr / sst : 0;
      cue = { gapPct: model.f(latest) * 100, r2Test: isFinite(r2t) ? Math.max(0, r2t) : 0, days: X.length, contrib, avgAbsGapPct: (y.reduce((s, v) => s + Math.abs(v), 0) / y.length) * 100 };
    }
  } catch {
    cue = null;
  }

  // Normalised 3-month performance for the comparison chart
  const perf = (bars) => {
    const b = bars.slice(-64);
    return b.map((x) => ({ date: x.date, v: (x.c / b[0].c - 1) * 100 }));
  };
  const compare = [{ name: 'This stock', series: perf(stockBars) }];
  for (const s of ['^NSEI', '^GSPC', ...topCountries.slice(0, 2).map((t) => t.sym)]) {
    if (data[s] && !compare.find((c) => c.sym === s)) compare.push({ sym: s, name: list.find((m) => m.sym === s).name, series: perf(data[s]) });
  }

  const nifty = rows.find((r) => r.sym === '^NSEI');
  const sp = rows.find((r) => r.sym === '^GSPC');
  const scenarios = [];
  if (nifty) for (const mv of [-2, -1, 1, 2]) scenarios.push({ label: `Nifty ${mv > 0 ? '+' : ''}${mv}%`, effect: nifty.beta * mv });
  if (sp) for (const mv of [-2, 2]) scenarios.push({ label: `S&P 500 ${mv > 0 ? '+' : ''}${mv}% overnight`, effect: sp.beta * mv });

  return { rows, india, intl, topCountries, cue, compare, scenarios, niftyBars: data['^NSEI'] || null, vixBars: null };
}
