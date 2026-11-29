export const C = {
  bg: '#0b1220', card: '#131c2e', card2: '#1a2540', grid: '#243049', text: '#e5e7eb', muted: '#94a3b8',
  green: '#22c55e', red: '#ef4444', blue: '#3b82f6', amber: '#f59e0b', purple: '#a855f7',
};
export const fmt = (v, d = 2) => (isFinite(v) ? v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
export const inr = (v, d = 2) => `₹${fmt(v, d)}`;
export const signed = (v, d = 2, suffix = '%') => { if (!isFinite(v)) return '—'; const r = Math.abs(v) < 0.5 * 10 ** -d ? 0 : v; return `${r > 0 ? '+' : ''}${r.toFixed(d)}${suffix}`; };
export const tone = (v) => (v > 0 ? C.green : v < 0 ? C.red : C.muted);
export const dayName = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
