// Lightweight latest-price lookups for the watchlist, alerts and paper trading.
// With an Upstox token (More → Upstox): Upstox live quotes first. Otherwise NSE stocks/ETFs: NSE's official live quote (1–3 min delay); anything else: Yahoo Finance (~15 min delay).
import { fetchDaily } from './data';
import { nseQuote } from './nse';
import { upstoxQuotes } from './upstox';

const cache = {};
export async function fetchQuote(symbol, maxAgeMs = 30e3) {
  const c = cache[symbol];
  if (c && Date.now() - c.at < maxAgeMs) return c.q;
  let q = null;
  if (symbol.endsWith('.NS')) {
    try {
      const n = await nseQuote(symbol);
      q = { price: n.price, changePct: n.changePct, prevClose: n.prevClose, high: n.high, low: n.low, open: n.open, time: n.time, source: 'NSE' };
    } catch {}
  }
  if (!q) {
    const { bars, meta } = await fetchDaily(symbol, '5d');
    const last = bars[bars.length - 1], prev = bars[bars.length - 2];
    const price = meta.regularMarketPrice ?? last?.c;
    const pc = meta.chartPreviousClose && bars.length < 2 ? meta.chartPreviousClose : prev?.c;
    q = { price, changePct: pc ? (price / pc - 1) * 100 : null, prevClose: pc, high: last?.h, low: last?.l, open: last?.o, time: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null, source: 'Yahoo' };
  }
  cache[symbol] = { at: Date.now(), q };
  return q;
}
export async function fetchQuotes(symbols) {
  const out = {};
  try { // Upstox live quotes in one call when a token is set; anything missing falls back below
    const u = await upstoxQuotes(symbols.filter((s) => !(cache[s] && Date.now() - cache[s].at < 30e3)));
    for (const [s, q] of Object.entries(u)) cache[s] = { at: Date.now(), q };
  } catch {}
  // small batches so NSE isn't flooded
  for (let i = 0; i < symbols.length; i += 4) {
    await Promise.all(symbols.slice(i, i + 4).map(async (s) => { try { out[s] = await fetchQuote(s); } catch { out[s] = null; } }));
  }
  return out;
}
