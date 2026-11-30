// Local storage on the phone: watchlist, price alerts, paper-trading account, recent searches.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

const listeners = {};
async function read(key, dflt) {
  try { const v = await AsyncStorage.getItem(key); return v ? JSON.parse(v) : dflt; } catch { return dflt; }
}
async function write(key, val) {
  try { await AsyncStorage.setItem(key, JSON.stringify(val)); } catch {}
  (listeners[key] || []).forEach((f) => f(val));
}
/** React hook: a persisted value shared by every screen that uses the same key */
export function useStored(key, dflt) {
  const [val, setVal] = useState(dflt);
  useEffect(() => {
    let live = true;
    read(key, dflt).then((v) => live && setVal(v));
    const f = (v) => setVal(v);
    (listeners[key] ||= []).push(f);
    return () => { live = false; listeners[key] = listeners[key].filter((x) => x !== f); };
  }, [key]);
  const save = useCallback(async (next) => {
    const cur = await read(key, dflt);
    const v = typeof next === 'function' ? next(cur) : next;
    await write(key, v);
    return v;
  }, [key]);
  return [val, save];
}
export const getStored = read;
export const setStored = write;

// ---------------------------------------------------------------- watchlist
export const toggleWatch = (save, item) => save((list) => (list.some((x) => x.symbol === item.symbol) ? list.filter((x) => x.symbol !== item.symbol) : [item, ...list].slice(0, 60)));

// ---------------------------------------------------------------- alerts
// { id, symbol, name, op: 'above'|'below', price, note, created, triggered: null|{at, price} }
export const newAlert = (a) => ({ id: `${Date.now()}${Math.random().toString(36).slice(2, 6)}`, created: Date.now(), triggered: null, ...a });

// ---------------------------------------------------------------- paper trading
export const PAPER_START = 1000000; // ₹10 lakh virtual capital
export const freshAccount = () => ({ cash: PAPER_START, positions: [], history: [], created: Date.now() });
// Indian delivery/intraday charges, approximate (brokerage ₹20 or 0.03% for intraday, STT, exchange, GST, stamp)
export function charges(kind, side, value) {
  const brokerage = kind === 'Intraday' ? Math.min(20, value * 0.0003) : 0;
  const stt = kind === 'Intraday' ? (side === 'SELL' ? value * 0.00025 : 0) : value * 0.001;
  const exch = value * 0.0000297, sebi = value * 0.000001;
  const stamp = side === 'BUY' ? value * (kind === 'Intraday' ? 0.00003 : 0.00015) : 0;
  const gst = 0.18 * (brokerage + exch + sebi);
  return Math.round((brokerage + stt + exch + sebi + stamp + gst) * 100) / 100;
}
