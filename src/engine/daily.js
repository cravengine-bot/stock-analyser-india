// Morning "Top setups" produced by the GitHub scanner (scripts/scan.mjs), published to the repo's data branch.
export const PICKS_URL = 'https://raw.githubusercontent.com/cravengine-bot/stock-analyser-india/data/latest.json';

export async function fetchMorningPicks() {
  const r = await fetch(`${PICKS_URL}?t=${Math.floor(Date.now() / 300000)}`, { headers: { 'Cache-Control': 'no-cache' } });
  if (!r.ok) throw new Error(r.status === 404 ? 'The first morning scan has not run yet.' : `HTTP ${r.status}`);
  return r.json();
}
