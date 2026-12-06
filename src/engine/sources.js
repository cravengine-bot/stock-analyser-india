// Combines Yahoo Finance (long history) with NSE's official data (exact recent OHLC + live quote)
// and cross-checks the price against BSE.
import { fetchDaily, istNow, marketState } from './data';
import { nseHistory, nseQuote } from './nse';
import { upstoxQuotes } from './upstox';

const pct = (a, b) => (a / b - 1) * 100;
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

export async function loadPriceData(symbol) {
  const isNSE = symbol.endsWith('.NS');
  const bseSym = symbol.replace(/\.NS$/, '.BO');
  const [y, nq, nh, bse, uq] = await Promise.allSettled([
    fetchDaily(symbol, '3y'),
    isNSE ? nseQuote(symbol) : Promise.reject(new Error('BSE-only symbol')),
    isNSE ? nseHistory(symbol, 2) : Promise.reject(new Error('BSE-only symbol')),
    isNSE ? fetchDaily(bseSym, '5d') : Promise.reject(new Error('same')),
    isNSE ? upstoxQuotes([symbol]) : Promise.resolve({}),
  ]);
  if (y.status !== 'fulfilled') {
    throw new Error(`Price history unavailable (${y.reason?.message || 'Yahoo error'})`);
  }
  let bars = y.value.bars.map((b) => ({ ...b, src: 'Yahoo' }));
  const meta = y.value.meta;
  const check = {
    yahoo: { price: meta.regularMarketPrice, time: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000) : null },
    nse: nq.status === 'fulfilled' ? nq.value : null,
    nseError: nq.status === 'rejected' ? nq.reason?.message : null,
    bse: bse.status === 'fulfilled' ? { price: bse.value.meta.regularMarketPrice, time: bse.value.meta.regularMarketTime ? new Date(bse.value.meta.regularMarketTime * 1000) : null } : null,
    historyDaysReplaced: 0, historyDaysAdded: 0, overlap: 0, mismatches: [], splitNote: null, primary: 'Yahoo Finance',
  };

  // 1) Replace recent daily bars with NSE's official bhavcopy where they agree in scale
  if (nh.status === 'fulfilled' && nh.value.length) {
    const nse = nh.value;
    const yMap = Object.fromEntries(bars.map((b, i) => [b.date, i]));
    const ratios = [];
    for (const n of nse) if (yMap[n.date] !== undefined) ratios.push(bars[yMap[n.date]].c / n.c);
    check.overlap = ratios.length;
    const m = median(ratios);
    if (ratios.length >= 5 && Math.abs(m - 1) > 0.01) {
      check.splitNote = `Yahoo prices are adjusted by ×${m.toFixed(3)} (split/bonus), so NSE raw bars were used only for comparison.`;
    } else {
      for (const n of nse) {
        const i = yMap[n.date];
        const nb = { t: Date.parse(n.date + 'T09:15:00+05:30') / 1000, date: n.date, o: n.o, h: n.h, l: n.l, c: n.c, v: n.v, src: 'NSE' };
        if (i !== undefined) {
          const d = pct(bars[i].c, n.c);
          if (Math.abs(d) > 0.05) check.mismatches.push({ date: n.date, yahoo: bars[i].c, nse: n.c, diff: d });
          if (Math.abs(d) > 1) continue; // corporate-action adjusted day — keep Yahoo's adjusted bar
          bars[i] = nb;
          check.historyDaysReplaced++;
        } else if (n.date > bars[bars.length - 1].date) {
          bars.push(nb);
          check.historyDaysAdded++;
        }
      }
      bars.sort((a, b) => (a.date < b.date ? -1 : 1));
      check.primary = 'NSE official (recent bars) + Yahoo (older history)';
    }
  }

  // 2) Use the live quote for today's bar / last price: Upstox when a token is set (real-time), else NSE
  const u = uq.status === 'fulfilled' ? uq.value[symbol] : null;
  const q = u && check.nse ? { ...check.nse, price: u.price, high: u.high ?? check.nse.high, low: u.low ?? check.nse.low, open: u.open ?? check.nse.open, volume: u.volume ?? check.nse.volume } : check.nse;
  if (u) check.upstox = u;
  const today = istNow().toISOString().slice(0, 10);
  let price = meta.regularMarketPrice ?? bars[bars.length - 1].c;
  if (q && q.date && isFinite(q.price) && !check.splitNote) {
    price = q.price;
    const last = bars[bars.length - 1];
    const liveBar = { t: Date.parse(q.date + 'T09:15:00+05:30') / 1000, date: q.date, o: q.open || q.price, h: Math.max(q.high || q.price, q.price), l: Math.min(q.low || q.price, q.price), c: q.price, v: q.volume || 0, src: 'NSE live' };
    if (last.date === q.date) bars[bars.length - 1] = liveBar;
    else if (q.date > last.date) bars.push(liveBar);
    check.primary = q.date === today && marketState() === 'open' ? (u ? 'Upstox live quote (real-time)' : 'NSE official live quote (1–3 min delay)') : check.primary;
  }
  check.price = price;
  if (q && check.yahoo.price) check.yahooVsNse = pct(check.yahoo.price, q.price);
  if (q && check.bse?.price) check.bseVsNse = pct(check.bse.price, q.price);
  return { bars, meta, price, check };
}
