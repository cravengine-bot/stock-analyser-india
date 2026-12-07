import { Appearance } from 'react-native';
// Colour palettes (Dec 2026 "Marigold night"): deep indigo-black background, marigold-saffron accent, jade for gains,
// rose for losses. Every screen reads colours from C, so the whole app's look lives here. Switching theme saves the
// choice and restarts the app (index.js applies the saved theme before any screen loads).
export const PALETTES = {
  dark: {
    bg: '#0c0a16', card: '#16131f', card2: '#211c2e', grid: '#2d273d', text: '#f5f2fb', muted: '#9c94b3',
    green: '#2fd39a', red: '#ff5d7a', blue: '#ffa23e', amber: '#f7d046', purple: '#b99bff',
    bar: '#13101c', errBg: '#3b1823', errText: '#ff9fb1', okBg: '#0f3427', onAccent: '#1d1203', badgeText: '#0c0a16',
  },
  light: {
    bg: '#faf7f2', card: '#ffffff', card2: '#f3eee6', grid: '#e7e0d4', text: '#1a1424', muted: '#6e6680',
    green: '#0b8f62', red: '#d6264a', blue: '#c2560c', amber: '#a16207', purple: '#7c4dde',
    bar: '#ffffff', errBg: '#fde6ea', errText: '#9b1c36', okBg: '#d9f3e7', onAccent: '#ffffff', badgeText: '#ffffff',
  },
};
export const THEME_KEY = 'theme';
export const C = { ...PALETTES.dark, mode: 'dark' };
/** Apply a palette in place (call before screens load) */
export function applyTheme(mode) {
  // 'system' follows the phone's dark/light setting (checked each time the app opens)
  const sys = mode === 'system' ? (Appearance.getColorScheme() === 'light' ? 'light' : 'dark') : mode;
  const m = PALETTES[sys] ? sys : 'dark';
  Object.assign(C, PALETTES[m], { mode: m, choice: mode === 'system' ? 'system' : m });
}
export const fmt = (v, d = 2) => (isFinite(v) ? v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
export const inr = (v, d = 2) => `₹${fmt(v, d)}`;
export const signed = (v, d = 2, suffix = '%') => { if (!isFinite(v)) return '—'; const r = Math.abs(v) < 0.5 * 10 ** -d ? 0 : v; return `${r > 0 ? '+' : ''}${r.toFixed(d)}${suffix}`; };
export const tone = (v) => (v > 0 ? C.green : v < 0 ? C.red : C.muted);
export const dayName = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
