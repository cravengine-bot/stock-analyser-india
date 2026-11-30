// Mutual funds (search only): NAV history from mfapi.in (which republishes AMFI's official daily NAVs).
const MF = 'https://api.mfapi.in/mf';

export async function searchFunds(q) {
  if (!q || q.length < 3) return [];
  const r = await fetch(`${MF}/search?q=${encodeURIComponent(q)}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  // Prefer direct-growth plans first (lower cost), then the rest
  const score = (n) => (/direct/i.test(n) ? 0 : 1) + (/growth/i.test(n) ? 0 : 0.5) + (/idcw|dividend|bonus/i.test(n) ? 1 : 0);
  return (j || []).map((x) => ({ code: x.schemeCode, name: x.schemeName })).sort((a, b) => score(a.name) - score(b.name)).slice(0, 25);
}

const toIso = (d) => { const [dd, mm, yy] = d.split('-'); return `${yy}-${mm}-${dd}`; };

export async function analyseFund(code) {
  const r = await fetch(`${MF}/${code}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  const nav = (j.data || []).map((x) => ({ date: toIso(x.date), v: parseFloat(x.nav) })).filter((x) => isFinite(x.v) && x.v > 0).reverse();
  if (nav.length < 20) throw new Error('Not enough NAV history');
  const last = nav[nav.length - 1];
  const at = (days) => { const t = Date.parse(last.date) - days * 864e5; for (let i = nav.length - 1; i >= 0; i--) if (Date.parse(nav[i].date) <= t) return nav[i]; return null; };
  const ret = (days) => { const p = at(days); if (!p) return null; const yrs = days / 365; const g = last.v / p.v; return yrs > 1 ? (g ** (1 / yrs) - 1) * 100 : (g - 1) * 100; };
  const periods = [['1 month', 30], ['3 months', 91], ['6 months', 182], ['1 year', 365], ['3 years (CAGR)', 1095], ['5 years (CAGR)', 1826], ['10 years (CAGR)', 3652]];
  const returns = periods.map(([label, d]) => ({ label, value: ret(d) })).filter((x) => x.value != null);
  // Risk over the last 3 years of daily NAVs
  const recent = nav.filter((x) => Date.parse(x.date) >= Date.parse(last.date) - 1095 * 864e5);
  const rets = recent.slice(1).map((x, i) => Math.log(x.v / recent[i].v));
  const mean = rets.reduce((s, x) => s + x, 0) / (rets.length || 1);
  const sd = Math.sqrt(rets.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  const volPct = sd * Math.sqrt(250) * 100;
  let peak = recent[0]?.v || 0, mdd = 0;
  for (const x of recent) { peak = Math.max(peak, x.v); mdd = Math.min(mdd, x.v / peak - 1); }
  const r3 = ret(1095) ?? ret(365);
  const sharpe = r3 != null && volPct ? (r3 - 6.5) / volPct : null; // vs ~6.5% risk-free (T-bill)
  // Rolling 1-year returns: how often an investor made money over any 1-year window
  const roll = [];
  for (let i = 250; i < nav.length; i += 5) roll.push(nav[i].v / nav[i - 250].v - 1);
  const pctPositive = roll.length ? (100 * roll.filter((x) => x > 0).length) / roll.length : null;
  return {
    code, name: j.meta?.scheme_name, house: j.meta?.fund_house, category: j.meta?.scheme_category, type: j.meta?.scheme_type,
    nav: last.v, navDate: last.date, prev: nav[nav.length - 2]?.v, history: nav, returns, volPct, maxDrawdownPct: mdd * 100, sharpe,
    rolling1y: roll.length ? { min: Math.min(...roll) * 100, max: Math.max(...roll) * 100, median: roll.sort((a, b) => a - b)[Math.floor(roll.length / 2)] * 100, pctPositive } : null,
    source: 'AMFI NAVs via mfapi.in',
  };
}
