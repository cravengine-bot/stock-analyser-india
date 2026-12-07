// Upstox (optional): live quotes when the owner adds their read-only Analytics token in More → Upstox.
// The token is stored only on this phone. With no token, or if Upstox fails, the app uses NSE/Yahoo as before.
import AsyncStorage from '@react-native-async-storage/async-storage';

export const UPSTOX_TOKEN_KEY = 'upstoxToken';
const API = 'https://api.upstox.com';
// Symbol → Upstox instrument key (NSE_EQ|ISIN), published daily by the morning scanner.
const KEYS_URL = 'https://raw.githubusercontent.com/cravengine-bot/stock-analyser-india/data/upstox-keys.json';

let token, keys;
export async function upstoxToken() {
  if (token === undefined) {
    try { token = JSON.parse((await AsyncStorage.getItem(UPSTOX_TOKEN_KEY)) || 'null') || null; } catch { token = null; }
  }
  return token;
}
export function setUpstoxTokenCache(t) { token = t || null; }

async function instrumentKeys() {
  if (!keys) {
    const r = await fetch(KEYS_URL);
    if (!r.ok) throw new Error('Upstox symbol list not published yet');
    keys = await r.json();
  }
  return keys;
}

async function get(path, t) {
  const r = await fetch(API + path, { headers: { Accept: 'application/json', Authorization: `Bearer ${t}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.status === 'error') throw new Error(j.errors?.[0]?.message || `Upstox HTTP ${r.status}`);
  return j.data;
}

/** Live quotes for NSE symbols ("RELIANCE.NS"). Returns {} when no token is set. */
export async function upstoxQuotes(symbols) {
  const t = await upstoxToken();
  if (!t) return {};
  const map = await instrumentKeys();
  const want = symbols.filter((s) => s.endsWith('.NS') && map[s.slice(0, -3)]);
  const out = {};
  for (let i = 0; i < want.length; i += 400) { // Upstox allows up to 500 keys per call
    const batch = want.slice(i, i + 400);
    const data = await get(`/v2/market-quote/quotes?instrument_key=${encodeURIComponent(batch.map((s) => map[s.slice(0, -3)]).join(','))}`, t);
    const byKey = Object.fromEntries(Object.values(data || {}).map((d) => [d.instrument_token, d]));
    for (const s of batch) {
      const d = byKey[map[s.slice(0, -3)]];
      if (!d || !isFinite(d.last_price)) continue;
      const prevClose = d.last_price - d.net_change;
      out[s] = {
        price: d.last_price, changePct: prevClose ? (d.net_change / prevClose) * 100 : null, prevClose,
        high: d.ohlc?.high, low: d.ohlc?.low, open: d.ohlc?.open, volume: d.volume, time: d.timestamp || null, source: 'Upstox',
      };
    }
  }
  return out;
}

/** Quick check for the settings screen: returns a live Nifty 50 price or throws with Upstox's message. */
export async function testUpstoxToken(t) {
  const data = await get(`/v2/market-quote/ltp?instrument_key=${encodeURIComponent('NSE_INDEX|Nifty 50')}`, t);
  const d = Object.values(data || {})[0];
  if (!d || !isFinite(d.last_price)) throw new Error('Upstox answered but sent no price');
  return d.last_price;
}

/** Live option chain summary for an index ('NSE_INDEX|Nifty 50') and expiry ('current_week', 'current_month' or a date). */
export async function upstoxOptionChain(underlying, expiry = 'current_week') {
  const t = await upstoxToken();
  if (!t) return null;
  const rows = (await get(`/v2/option/chain?instrument_key=${encodeURIComponent(underlying)}&expiry_date=${expiry}`, t)) || [];
  if (!rows.length) throw new Error('No option chain for this expiry');
  const strikes = rows.map((r) => ({
    k: r.strike_price,
    cOi: r.call_options?.market_data?.oi || 0, pOi: r.put_options?.market_data?.oi || 0,
    cChg: (r.call_options?.market_data?.oi || 0) - (r.call_options?.market_data?.prev_oi || 0),
    pChg: (r.put_options?.market_data?.oi || 0) - (r.put_options?.market_data?.prev_oi || 0),
    cLtp: r.call_options?.market_data?.ltp, pLtp: r.put_options?.market_data?.ltp,
  })).sort((a, b) => a.k - b.k);
  const spot = rows[0].underlying_spot_price;
  const cOi = strikes.reduce((s, x) => s + x.cOi, 0), pOi = strikes.reduce((s, x) => s + x.pOi, 0);
  // Max pain: the strike where option buyers in total would lose the most at expiry
  let maxPain = null, least = Infinity;
  for (const { k: S } of strikes) {
    const pain = strikes.reduce((s, x) => s + x.cOi * Math.max(0, S - x.k) + x.pOi * Math.max(0, x.k - S), 0);
    if (pain < least) { least = pain; maxPain = S; }
  }
  const top = (f) => strikes.reduce((a, b) => (b[f] > a[f] ? b : a)).k;
  const atm = strikes.reduce((a, b) => (Math.abs(b.k - spot) < Math.abs(a.k - spot) ? b : a)).k;
  const i = strikes.findIndex((x) => x.k === atm);
  return {
    expiry: rows[0].expiry, spot, pcr: cOi ? Math.round((pOi / cOi) * 100) / 100 : null, maxPain,
    callWall: top('cOi'), putWall: top('pOi'), atm, near: strikes.slice(Math.max(0, i - 4), i + 5), at: Date.now(),
  };
}

const SECTOR_INDICES = ['Nifty Bank', 'Nifty IT', 'Nifty Auto', 'Nifty Pharma', 'Nifty FMCG', 'Nifty Metal', 'Nifty Energy', 'Nifty Realty', 'Nifty PSU Bank', 'Nifty Fin Service', 'Nifty Media', 'Nifty Infra', 'Nifty Healthcare', 'Nifty Consr Durbl'];
/** Live sector index moves for the Home heatmap. Returns null when no token is set. */
export async function upstoxSectors() {
  const t = await upstoxToken();
  if (!t) return null;
  const data = await get(`/v2/market-quote/quotes?instrument_key=${encodeURIComponent(SECTOR_INDICES.map((n) => `NSE_INDEX|${n}`).join(','))}`, t);
  return Object.values(data || {}).filter((d) => isFinite(d.last_price) && d.last_price !== d.net_change)
    .map((d) => ({ name: (d.symbol || d.instrument_token.split('|')[1]).replace(/^Nifty /i, ''), pct: Math.round((d.net_change / (d.last_price - d.net_change)) * 10000) / 100 }))
    .sort((a, b) => b.pct - a.pct);
}

/** Today's 5-minute candles for an NSE stock, oldest first ({t,o,h,l,c,v}, t in seconds). [] when no token. */
export async function upstoxIntraday(symbol, minutes = 5) {
  const t = await upstoxToken();
  if (!t || !symbol.endsWith('.NS')) return [];
  const key = (await instrumentKeys())[symbol.slice(0, -3)];
  if (!key) return [];
  const data = await get(`/v3/historical-candle/intraday/${encodeURIComponent(key)}/minutes/${minutes}`, t);
  return (data?.candles || []).map((c) => ({ t: Math.floor((typeof c[0] === 'number' ? (c[0] < 1e12 ? c[0] * 1000 : c[0]) : Date.parse(c[0])) / 1000), o: c[1], h: c[2], l: c[3], c: c[4], v: c[5] || 0 }))
    .filter((b) => [b.o, b.h, b.l, b.c].every(Number.isFinite)).sort((a, b) => a.t - b.t);
}

/** Today's 5-minute candles for an Upstox instrument key, oldest first, with m = minutes after midnight IST. */
export async function upstoxIntradayKey(key) {
  const t = await upstoxToken();
  if (!t || !key) return [];
  const data = await get(`/v3/historical-candle/intraday/${encodeURIComponent(key)}/minutes/5`, t);
  return (data?.candles || []).map((c) => {
    const ms = typeof c[0] === 'number' ? (c[0] < 1e12 ? c[0] * 1000 : c[0]) : Date.parse(c[0]);
    const d = new Date(ms + 19800000);
    return { m: d.getUTCHours() * 60 + d.getUTCMinutes(), day: d.toISOString().slice(0, 10), o: c[1], h: c[2], l: c[3], c: c[4], v: c[5] || 0 };
  }).filter((b) => [b.o, b.h, b.l, b.c].every(Number.isFinite)).sort((a, b) => a.m - b.m);
}
