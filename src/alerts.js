// Price alerts: checked every minute while the app is open (market hours), and by Android's
// background scheduler roughly every 15 minutes when it is closed (Android decides the exact timing).
import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { fetchQuote, fetchQuotes } from './engine/quotes';
import { marketStatus } from './engine/holidays';
import { getStored, setStored } from './store';
import { fetchMorningPicks } from './engine/daily';
import { picks930 } from './engine/live930';

export const ALERT_TASK = 'stock-price-alerts';

try {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
} catch {}

export async function setupNotifications() {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('alerts', { name: 'Price alerts', importance: Notifications.AndroidImportance.HIGH });
    }
    const p = await Notifications.getPermissionsAsync();
    if (p.status !== 'granted') await Notifications.requestPermissionsAsync();
  } catch {}
}

/** Check every untriggered alert against the latest price; notify and mark the ones that hit */
export async function checkAlerts({ force = false } = {}) {
  try { await checkMoves({ force }); } catch {}
  try { await checkEntries(); } catch {}
  const alerts = await getStored('alerts', []);
  const pending = alerts.filter((a) => !a.triggered);
  if (!pending.length) return [];
  const st = marketStatus();
  if (!force && st.state === 'closed') return [];
  const syms = [...new Set(pending.map((a) => a.symbol))];
  const quotes = {};
  await Promise.all(syms.map(async (s) => { try { quotes[s] = await fetchQuote(s); } catch {} }));
  const hits = [];
  const next = alerts.map((a) => {
    const q = quotes[a.symbol];
    if (a.triggered || !q || !isFinite(q.price)) return a;
    const hit = a.op === 'above' ? q.price >= a.price : q.price <= a.price;
    if (!hit) return { ...a, last: q.price, lastAt: Date.now() };
    const t = { ...a, triggered: { at: Date.now(), price: q.price }, last: q.price };
    hits.push(t);
    return t;
  });
  await setStored('alerts', next);
  for (const h of hits) {
    try {
      await Notifications.scheduleNotificationAsync({
        content: { title: `${h.name || h.symbol.replace(/\.(NS|BO)$/, '')} ${h.op === 'above' ? '↑ crossed above' : '↓ fell below'} ₹${h.price}`, body: `Now ₹${h.triggered.price.toFixed(2)}${h.note ? ` · ${h.note}` : ''}`, data: { symbol: h.symbol } },
        trigger: Platform.OS === 'android' ? { channelId: 'alerts' } : null,
      });
    } catch {}
  }
  return hits;
}

/** Watchlist move alerts: notify once a day per stock when it moves more than the chosen % from yesterday's close */
export async function checkMoves({ force = false } = {}) {
  const cfg = await getStored('moveAlert', { pct: 0, sent: {} });
  if (!cfg.pct) return [];
  if (!force && marketStatus().state !== 'open') return [];
  const watch = await getStored('watchlist', []);
  if (!watch.length) return [];
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const sent = Object.fromEntries(Object.entries(cfg.sent || {}).filter(([, d]) => d === today));
  const q = await fetchQuotes(watch.map((w) => w.symbol).filter((s) => !sent[s]));
  const hits = watch.filter((w) => !sent[w.symbol] && isFinite(q[w.symbol]?.changePct) && Math.abs(q[w.symbol].changePct) >= cfg.pct);
  for (const w of hits) {
    const c = q[w.symbol].changePct;
    sent[w.symbol] = today;
    try {
      await Notifications.scheduleNotificationAsync({
        content: { title: `${w.name || w.symbol.replace(/\.(NS|BO)$/, '')} ${c > 0 ? '▲ up' : '▼ down'} ${Math.abs(c).toFixed(1)}% today`, body: `Now ₹${q[w.symbol].price.toFixed(2)} · watchlist move alert (${cfg.pct}%)`, data: { symbol: w.symbol } },
        trigger: Platform.OS === 'android' ? { channelId: 'alerts' } : null,
      });
    } catch {}
  }
  await setStored('moveAlert', { ...cfg, sent });
  return hits;
}

/** Entry alerts: once per pick per day, when a home-page intraday pick reaches its entry between 9:30 and 11:30 AM */
let picksCache = null;
export async function checkEntries() {
  if (!(await getStored('entryAlerts', true))) return [];
  if (marketStatus().state !== 'open') return [];
  const ist = new Date(Date.now() + 19800000), m = ist.getUTCHours() * 60 + ist.getUTCMinutes(), today = ist.toISOString().slice(0, 10);
  if (m < 570 || m >= 690) return [];
  if (!picksCache || picksCache.day !== today || Date.now() - picksCache.at > 30 * 60e3) {
    const j = await fetchMorningPicks();
    const R = j.session === today ? await picks930(j.intraday?.at930) : null;
    if (R?.state !== 'ready') return []; // retry on the next check (picks are made at 9:30)
    picksCache = { day: today, at: Date.now(), picks: [...R.picks, ...(j.intraday?.longs || [])] };
    const told = await getStored('picks930Told', null);
    if (told !== today) {
      await setStored('picks930Told', today);
      try {
        await Notifications.scheduleNotificationAsync({
          content: { title: R.picks.length ? `9:30 intraday ${R.picks[0].tier === 'best' ? 'best of today' : 'picks'}: ${R.picks.map((p) => p.sym).join(', ')}` : 'No intraday pick today', body: R.picks.length ? R.picks.map((p) => `${p.sym}: buy above ₹${p.entry}, target ₹${p.targets[0]}, stop ₹${p.stop}`).join(' · ') : 'No stock cleared the model at 9:30. No trade is fine.', data: {} },
          trigger: Platform.OS === 'android' ? { channelId: 'alerts' } : null,
        });
      } catch {}
    }
  }
  const picks = picksCache.picks.filter((p) => p.entry != null && p.ysym);
  if (!picks.length) return [];
  const cfg = await getStored('entrySent', {});
  const sent = Object.fromEntries(Object.entries(cfg).filter(([, d]) => d === today));
  const todo = picks.filter((p) => !sent[`${p.sym}:${p.side}`]);
  if (!todo.length) return [];
  const q = await fetchQuotes(todo.map((p) => p.ysym));
  const hits = todo.filter((p) => { const x = q[p.ysym]?.price; return isFinite(x) && (p.style === 'orb930' ? x > p.entry : p.side === 'SELL' ? x >= p.entry : x <= p.entry); });
  for (const p of hits) {
    sent[`${p.sym}:${p.side}`] = today;
    const buy = p.side !== 'SELL', cpr = p.style === 'orb930' ? '' : p.cpr ? (buy ? ` Only enter if the first 15-minute candle (9:15–9:30) closed above ₹${p.cpr.BC}.` : ` Only enter if the first 15-minute candle (9:15–9:30) closed below ₹${p.cpr.TC}.`) : '';
    try {
      await Notifications.scheduleNotificationAsync({
        content: { title: `${p.sym} reached its ${buy ? 'buy' : 'sell'} entry ₹${p.entry}`, body: `Now ₹${q[p.ysym].price.toFixed(2)} · stop ₹${p.stop} · Target 1 ₹${p.targets?.[0]}.${cpr} Entry window closes 11:30 AM.`, data: { symbol: p.ysym } },
        trigger: Platform.OS === 'android' ? { channelId: 'alerts' } : null,
      });
    } catch {}
  }
  if (hits.length) await setStored('entrySent', sent);
  return hits;
}

try {
  TaskManager.defineTask(ALERT_TASK, async () => {
    try { await checkAlerts(); return BackgroundTask.BackgroundTaskResult.Success; } catch { return BackgroundTask.BackgroundTaskResult.Failed; }
  });
} catch {}

export async function registerAlertTask() {
  try {
    const on = await TaskManager.isTaskRegisteredAsync(ALERT_TASK);
    if (!on) await BackgroundTask.registerTaskAsync(ALERT_TASK, { minimumInterval: 15 });
  } catch {}
}
