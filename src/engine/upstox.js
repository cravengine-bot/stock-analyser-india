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
