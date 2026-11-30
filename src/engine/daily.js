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
