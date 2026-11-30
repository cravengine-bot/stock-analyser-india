// Price alerts: checked every minute while the app is open (market hours), and by Android's
// background scheduler roughly every 15 minutes when it is closed (Android decides the exact timing).
import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { fetchQuote } from './engine/quotes';
import { marketStatus } from './engine/holidays';
import { getStored, setStored } from './store';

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
