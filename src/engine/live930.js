// Intraday buys chosen at 9:30 AM (Dec 2026). The morning scan publishes the night clues for every Nifty 100 stock;
// at 9:30 the phone adds the 9:15–9:30 candle (from Upstox, needs the token in More → Upstox) and the model picks the
// top 3. Plan: buy if the price breaks above the 9:15–9:30 high before 11:30, Target 1 +0.75%, stop −1.25%.
// The scanner rebuilds the same picks the next morning for the track record.
import BIGM from './bigModels.json';
import { BIG, first15, intraday930, predictTrees } from './bigmove';
import { upstoxIntradayKey, upstoxToken } from './upstox';
import { getStored, setStored } from '../store';

const istParts = () => { const d = new Date(Date.now() + 19800000); return { day: d.toISOString().slice(0, 10), m: d.getUTCHours() * 60 + d.getUTCMinutes() }; };
let running = null;

/** { state: 'early'|'notoken'|'none'|'ready'|'stale'|'error', picks, at, note } */
export async function picks930(at930, { force = false } = {}) {
  if (!at930?.cands?.length) return { state: 'none', picks: [], note: 'The morning scan has no 9:30 candidates yet.' };
  const { day, m } = istParts();
  if (at930.session !== day) return { state: 'stale', picks: [], note: `These candidates are for ${at930.session}.` };
  if (m < 570) return { state: 'early', picks: [], note: 'Picks appear at 9:30 AM, after the first 15-minute candle.' };
  const cached = await getStored('picks930', null);
  if (!force && cached?.day === day && cached.picks) return { state: 'ready', ...cached };
  if (!(await upstoxToken())) return { state: 'notoken', picks: [], note: 'Add your Upstox key in More → Upstox live data to get the 9:30 picks.' };
  if (running) return running;
  running = (async () => {
    try {
      const nifty = await upstoxIntradayKey(at930.niftyKey).catch(() => []);
      const nFirst = first15(nifty.filter((b) => b.day === day));
      const scored = [];
      const list = at930.cands.filter((c) => c.turnoverCr == null || c.turnoverCr >= (at930.minTurnoverCr || 0));
      for (let k = 0; k < list.length; k += 6) {
        await Promise.all(list.slice(k, k + 6).map(async (c) => {
          try {
            const bars = (await upstoxIntradayKey(c.key)).filter((b) => b.day === day), f15 = first15(bars);
            if (f15.length < 2) return;
            const p = predictTrees(BIGM.intraday, intraday930(c.N, f15, c.vol15Avg, nFirst, at930.niftyPrevClose));
            const h15 = Math.max(...f15.map((b) => b.h));
            scored.push({ c, p, h15, last: bars[bars.length - 1]?.c });
          } catch {}
        }));
      }
      scored.sort((a, b) => b.p - a.p);
      const r2 = (x) => Math.round(x * 100) / 100;
      // strong = clears the model's bar (top 2% in tests); when none does, show the single best stock of the day
      let chosen = scored.filter((x) => x.p >= (BIGM.intraday.threshold ?? at930.threshold)).slice(0, at930.topN || 3).map((x) => ({ ...x, tier: 'strong' }));
      if (!chosen.length && scored.length >= 10) chosen = [{ ...scored[0], tier: 'best' }];
      const picks = chosen.map(({ c, p, h15, last, tier }) => ({
        sym: c.sym, ysym: c.ysym, name: c.name, sector: c.sector, price: r2(last ?? c.price), side: 'BUY', style: 'orb930', model: 'big-930', tier,
        chance: r2(100 * p), quality: r2(100 * p), entry: r2(h15), stop: r2(h15 * (1 - at930.stopPct / 100)), targets: [r2(h15 * (1 + at930.targetPct / 100))],
        rr: r2(at930.targetPct / at930.stopPct), headline: `Buy above ₹${r2(h15)} (the 9:15–9:30 high) before 11:30`,
        note: `Buy only if the price goes above ₹${r2(h15)} before 11:30 AM. Target 1 ₹${r2(h15 * (1 + at930.targetPct / 100))} (+${at930.targetPct}%), stop ₹${r2(h15 * (1 - at930.stopPct / 100))} (−${at930.stopPct}%). Square off by 3:15 PM.`,
        why: [`Model: ${Math.round(100 * p)}% chance of reaching +${at930.targetPct}% before −${at930.stopPct}%`,
          tier === 'best' ? `Best of today: no stock cleared the strong bar, so this is the highest chance. In tests ${BIG.intraday.bestHit} of these reached Target 1` : `Strong pick: in tests ${BIG.intraday.hit} of these reached Target 1`],
      }));
      const res = { day, at: Date.now(), picks, checked: scored.length, top: scored.slice(0, 5).map((x) => ({ sym: x.c.sym, chance: Math.round(100 * x.p) })) };
      if (scored.length >= 10) await setStored('picks930', res);
      return { state: 'ready', ...res, note: scored.length < 10 ? 'Upstox returned too little data; try again in a minute.' : undefined };
    } catch (e) { return { state: 'error', picks: [], note: e.message }; } finally { running = null; }
  })();
  return running;
}
