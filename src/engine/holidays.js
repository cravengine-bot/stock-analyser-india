// NSE trading holidays (equity & F&O), from NSE's official circulars.
// 2026: circular FAOP71777 (+ Jan 15 F&O/equity closure, FAOP72262). 2027 list not yet published — add it when NSE releases it.
export const NSE_HOLIDAYS = {
  '2026-01-15': 'Municipal Corporation elections (Maharashtra)',
  '2026-01-26': 'Republic Day',
  '2026-03-03': 'Holi',
  '2026-03-26': 'Shri Ram Navami',
  '2026-03-31': 'Shri Mahavir Jayanti',
  '2026-04-03': 'Good Friday',
  '2026-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2026-05-01': 'Maharashtra Day',
  '2026-05-28': 'Bakri Id',
  '2026-06-26': 'Muharram',
  '2026-09-14': 'Ganesh Chaturthi',
  '2026-10-02': 'Mahatma Gandhi Jayanti',
  '2026-10-20': 'Dussehra',
  '2026-11-10': 'Diwali Balipratipada',
  '2026-11-24': 'Prakash Gurpurb Sri Guru Nanak Dev',
  '2026-12-25': 'Christmas',
};
// Special sessions on weekends (e.g. Diwali Muhurat trading, evening one-hour session)
export const SPECIAL_SESSIONS = { '2026-11-08': 'Diwali Muhurat trading (evening, about 1 hour)' };

const iso = (d) => d.toISOString().slice(0, 10);
export const isHoliday = (date) => !!NSE_HOLIDAYS[date];
export function isTradingDay(date) {
  const wd = new Date(date + 'T00:00:00Z').getUTCDay();
  return wd >= 1 && wd <= 5 && !NSE_HOLIDAYS[date];
}
export function nextTradingDay(date, includeSame = false) {
  let d = new Date(date + 'T00:00:00Z');
  if (!includeSame) d = new Date(d.getTime() + 864e5);
  while (!isTradingDay(iso(d))) d = new Date(d.getTime() + 864e5);
  return iso(d);
}
export function upcomingHolidays(fromDate, n = 5) {
  return Object.entries(NSE_HOLIDAYS).filter(([d]) => d >= fromDate).slice(0, n).map(([date, name]) => ({ date, name }));
}
/** Market status in IST: 'open' | 'pre-open' | 'closed' with a reason */
export function marketStatus(now = new Date()) {
  const ist = new Date(now.getTime() + 19800000), date = iso(ist), mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  if (NSE_HOLIDAYS[date]) return { state: 'closed', reason: `Holiday — ${NSE_HOLIDAYS[date]}`, next: nextTradingDay(date) };
  if (!isTradingDay(date)) return { state: 'closed', reason: 'Weekend', next: nextTradingDay(date) };
  if (mins >= 540 && mins < 555) return { state: 'pre-open', reason: 'Pre-open session (9:00–9:15)' };
  if (mins >= 555 && mins < 930) return { state: 'open', reason: 'Market open (9:15 AM–3:30 PM)' };
  return { state: 'closed', reason: mins < 540 ? 'Opens at 9:15 AM' : 'Closed for the day', next: mins < 540 ? date : nextTradingDay(date) };
}

/** Countdown to the next open (9:15 IST) or to today's close (3:30 PM IST) */
export function marketCountdown(now = new Date()) {
  const st = marketStatus(now);
  const istMs = now.getTime() + 19800000;
  const at = (date, h, m) => Date.parse(`${date}T00:00:00Z`) + (h * 60 + m) * 60e3; // IST wall clock in "fake UTC"
  const today = new Date(istMs).toISOString().slice(0, 10);
  let target, label;
  if (st.state === 'open') { target = at(today, 15, 30); label = 'Closes in'; }
  else if (st.state === 'pre-open') { target = at(today, 9, 15); label = 'Opens in'; }
  else { target = at(st.next || nextTradingDay(today, true), 9, 15); label = 'Opens in'; }
  const mins = Math.max(0, Math.round((target - istMs) / 60e3));
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  const text = d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m` : `${m}m`;
  return { ...st, label, text, mins };
}
