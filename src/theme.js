import { Appearance } from 'react-native';
// Colour palettes (2026 look): deep ink background, soft indigo accent, mint for gains, coral for losses. Low-glare colours that are easy on the eyes. Every screen reads colours from C,
// so the whole app's look lives here. Switching theme saves the choice and restarts the app (index.js
// applies the saved theme before any screen loads).
export const PALETTES = {
  dark: {
    bg: '#0b0f17', card: '#141a26', card2: '#1c2433', grid: '#252e3f', text: '#eef2f7', muted: '#8b95a7',
    green: '#34d399', red: '#f87171', blue: '#7c8cff', amber: '#fbbf24', purple: '#c084fc',
    bar: '#161d2b', errBg: '#3a1f24', errText: '#fca5a5', okBg: '#123528', onAccent: '#ffffff', badgeText: '#0b0f17',
  },
  light: {
    bg: '#f4f6fb', card: '#ffffff', card2: '#eef1f7', grid: '#e2e7f0', text: '#0f172a', muted: '#64748b',
    green: '#0f9f6e', red: '#dc4a4a', blue: '#5b5bd6', amber: '#b7791f', purple: '#9b51e0',
    bar: '#ffffff', errBg: '#fde8e8', errText: '#9b2c2c', okBg: '#dcf5ea', onAccent: '#ffffff', badgeText: '#ffffff',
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
