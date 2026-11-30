// Morning "Top setups" produced by the GitHub scanner (scripts/scan.mjs).
// The code repo is private, so the scanner publishes ONLY its results to a small public data repo.
// The old location is kept as a fallback.
export const PICKS_URLS = [
  'https://raw.githubusercontent.com/cravengine-bot/stock-analyser-data/main/latest.json',
  'https://raw.githubusercontent.com/cravengine-bot/stock-analyser-india/data/latest.json',
];

export async function fetchMorningPicks() {
  let lastErr = null, best = null;
  for (const url of PICKS_URLS) {
    try {
      const r = await fetch(`${url}?t=${Math.floor(Date.now() / 300000)}`, { headers: { 'Cache-Control': 'no-cache' } });
      if (!r.ok) { lastErr = new Error(`HTTP ${r.status}`); continue; }
      const j = await r.json();
      if (!best || j.generatedAt > best.generatedAt) best = j; // use whichever feed is newest
    } catch (e) { lastErr = e; }
  }
  if (best) return best;
  throw new Error(lastErr?.message === 'HTTP 404' ? 'The first morning scan has not run yet.' : lastErr?.message || 'unavailable');
}

// Compact market data published with the scan: delivery %, F&O positioning, bulk/block deals, ETF & listing lists
export const MARKET_URLS = PICKS_URLS.map((u) => u.replace('latest.json', 'market.json'));
let marketCache = null;
export async function fetchMarketData() {
  if (marketCache && Date.now() - marketCache.at < 15 * 60e3) return marketCache.data;
  let best = null;
  for (const url of MARKET_URLS) {
    try {
      const r = await fetch(`${url}?t=${Math.floor(Date.now() / 900000)}`);
      if (!r.ok) continue;
      const j = await r.json();
      if (!best || j.generatedAt > best.generatedAt) best = j;
    } catch {}
  }
  if (best) marketCache = { at: Date.now(), data: best };
  return best;
}
/** Delivery / F&O / deals for one NSE symbol from the published market data */
export function stockExtras(M, sym) {
  if (!M) return null;
  const s = sym.replace(/\.(NS|BO)$/, '').toUpperCase();
  const d = M.delivery?.bySymbol?.[s], f = M.fo?.bySymbol?.[s], deal = M.deals?.[s];
  return {
    delivery: d ? { pct: d[0], avg: d[1], trend: d[2], days: M.delivery.days } : null,
    fo: f ? { buildup: f.b, s: f.s, oiChgPct: f.oi, pcr: f.pcr, maxPain: f.mp, callWall: f.cw, putWall: f.pw, expiry: f.exp, date: M.fo.date } : null,
    deals: deal || null, participants: M.participants || null, asOf: M.session,
  };
}
