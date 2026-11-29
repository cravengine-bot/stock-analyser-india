// Commodities priced from international futures and converted to rupees, in the units MCX quotes.
// MCX itself needs a broker feed; these track MCX closely in direction and %, but the rupee
// level sits below MCX because MCX includes import duty and local premiums.
import { fetchDaily } from './data';

export const COMMODITIES = {
  'GC=F': { name: 'Gold', unit: '₹ / 10 g', factor: (usdinr) => (usdinr / 31.1035) * 10, news: 'gold price India', icon: '🥇' },
  'SI=F': { name: 'Silver', unit: '₹ / kg', factor: (usdinr) => (usdinr / 31.1035) * 1000, news: 'silver price India', icon: '🥈' },
  'CL=F': { name: 'Crude oil', unit: '₹ / barrel', factor: (usdinr) => usdinr, news: 'crude oil price', icon: '🛢️' },
  'NG=F': { name: 'Natural gas', unit: '₹ / mmBtu', factor: (usdinr) => usdinr, news: 'natural gas price', icon: '🔥' },
  'HG=F': { name: 'Copper', unit: '₹ / kg', factor: (usdinr) => usdinr * 2.20462, news: 'copper price', icon: '🟠' },
};

export const isCommodity = (sym) => !!COMMODITIES[sym];

/** Daily bars converted to INR using each day's USD/INR rate */
export async function loadCommodity(sym, range = '3y') {
  const spec = COMMODITIES[sym];
  const [c, fx] = await Promise.all([fetchDaily(sym, range), fetchDaily('INR=X', range)]);
  const fxBy = {};
  for (const b of fx.bars) fxBy[b.date] = b.c;
  let lastFx = fx.bars[0]?.c || 85;
  const bars = [];
  for (const b of c.bars) {
    const r = fxBy[b.date] ?? lastFx;
    lastFx = r;
    const f = spec.factor(r);
    bars.push({ ...b, o: b.o * f, h: b.h * f, l: b.l * f, c: b.c * f, src: 'International (INR)' });
  }
  const usdinr = fx.bars[fx.bars.length - 1]?.c;
  const price = (c.meta.regularMarketPrice ?? c.bars[c.bars.length - 1].c) * spec.factor(usdinr);
  return {
    bars, price, usdinr, usdPrice: c.meta.regularMarketPrice,
    meta: { ...c.meta, longName: `${spec.name} (${spec.unit})` },
    check: {
      primary: `International futures (${sym}) × USD/INR`, price, yahoo: { price, time: c.meta.regularMarketTime ? new Date(c.meta.regularMarketTime * 1000) : null },
      nse: null, bse: null, nseError: 'Commodity — not on NSE cash market', overlap: 0, historyDaysReplaced: 0, historyDaysAdded: 0, mismatches: [],
      commodityNote: `Converted at USD/INR ${usdinr?.toFixed(2)}. MCX prices are usually higher (import duty and premiums), but daily % moves track closely.`,
    },
  };
}
