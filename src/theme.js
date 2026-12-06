// Colour palettes. Soft, low-glare colours that are easy on the eyes. Every screen reads colours from C,
// so the whole app's look lives here. Switching theme saves the choice and restarts the app (index.js
// applies the saved theme before any screen loads).
export const PALETTES = {
  dark: {
    bg: '#111a1f', card: '#18242b', card2: '#1f2e36', grid: '#2a3a42', text: '#e2ebe8', muted: '#8ea3a3',
    green: '#5fbf8f', red: '#e07a7a', blue: '#5b9fc2', amber: '#dcb06a', purple: '#a596d4',
    bar: '#141f25', errBg: '#3a2526', errText: '#f0b4b4', okBg: '#1f3b2e', onAccent: '#ffffff', badgeText: '#111a1f',
  },
  light: {
    bg: '#f2f5f3', card: '#ffffff', card2: '#e8eeeb', grid: '#d5dfdb', text: '#1f2d2b', muted: '#5c6f6c',
    green: '#2f8f62', red: '#c25459', blue: '#3a7ea1', amber: '#a87828', purple: '#7a68b5',
    bar: '#ffffff', errBg: '#f8e1e1', errText: '#9b3237', okBg: '#d9efe3', onAccent: '#ffffff', badgeText: '#ffffff',
  },
};
export const THEME_KEY = 'theme';
export const C = { ...PALETTES.dark, mode: 'dark' };
/** Apply a palette in place (call before screens load) */
export function applyTheme(mode) {
  const m = PALETTES[mode] ? mode : 'dark';
  Object.assign(C, PALETTES[m], { mode: m });
}
export const fmt = (v, d = 2) => (isFinite(v) ? v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
export const inr = (v, d = 2) => `₹${fmt(v, d)}`;
export const signed = (v, d = 2, suffix = '%') => { if (!isFinite(v)) return '—'; const r = Math.abs(v) < 0.5 * 10 ** -d ? 0 : v; return `${r > 0 ? '+' : ''}${r.toFixed(d)}${suffix}`; };
export const tone = (v) => (v > 0 ? C.green : v < 0 ? C.red : C.muted);
export const dayName = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
