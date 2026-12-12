// NSE's official market-data service (NSE MCP, launched 2026). Free, no API key.
// Two servers, both speaking MCP (JSON-RPC 2.0 over HTTP POST):
//   live:    https://mcp.nseindia.in/cmmkt/mcp          (quotes, 1–3 min behind real time)
//   history: https://mcp.nseindia.in/bhavcopy/cm/mcp    (official end-of-day bhavcopy, ~5 years)
// NSE: "For educational and research purposes only. Not investment advice."
const LIVE = 'https://mcp.nseindia.in/cmmkt/mcp';
const HIST = 'https://mcp.nseindia.in/bhavcopy/cm/mcp';
const HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

const sessions = {}; // url -> session id (if the server issues one)
let rpcId = 1;

function parseBody(text) {
  // Server may answer as plain JSON or as an SSE stream ("data: {...}")
  const t = text.trim();
  if (t.startsWith('{')) return JSON.parse(t);
  const dataLines = t.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
  for (let i = dataLines.length - 1; i >= 0; i--) {
    try { return JSON.parse(dataLines[i]); } catch {}
  }
  throw new Error('Bad NSE response');
}

async function post(url, body, timeoutMs = 12000) {
  // Polite retries when NSE says it is busy (503) or rate-limited (429)
  for (let attempt = 0; ; attempt++) {
    try { return await postOnce(url, body, timeoutMs); } catch (e) {
      // 403 here is NSE's rate limiter (not a permission problem) — back off longer
      const limited = /HTTP 403/.test(e.message);
      if (!/HTTP (503|429|502|403)|aborted/i.test(e.message) || attempt >= (limited ? 5 : 4)) throw e;
      await new Promise((r) => setTimeout(r, (limited ? 3000 : 1000) * 2 ** attempt * (0.75 + Math.random() / 2)));
    }
  }
}

async function postOnce(url, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers = { ...HEADERS };
    if (sessions[url]) headers['Mcp-Session-Id'] = sessions[url];
    const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal });
    const sid = r.headers.get('mcp-session-id');
    if (sid) sessions[url] = sid;
    if (!r.ok) throw new Error(`NSE HTTP ${r.status}`);
    const text = await r.text();
    return text ? parseBody(text) : null;
  } finally {
    clearTimeout(timer);
  }
}

const ready = {};
async function init(url) {
  if (!ready[url]) {
    ready[url] = (async () => {
      await post(url, { jsonrpc: '2.0', id: rpcId++, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stock-analyser-india', version: '2.0' } } });
      await post(url, { jsonrpc: '2.0', method: 'notifications/initialized' }).catch(() => {});
    })().catch((e) => { delete ready[url]; throw e; });
  }
  return ready[url];
}

async function callTool(url, name, args) {
  await init(url);
  const res = await post(url, { jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: { name, arguments: args } });
  const r = res?.result;
  if (!r || r.isError) throw new Error(r?.content?.[0]?.text?.slice(0, 120) || res?.error?.message || 'NSE tool error');
  const txt = r.content?.find((c) => c.type === 'text')?.text;
  return txt ? JSON.parse(txt) : r.structuredContent;
}

const nseSymbol = (sym) => sym.replace(/\.(NS|BO)$/, '').toUpperCase();

/** Live quote (official NSE, ~1–3 min delay). */
export async function nseQuote(symbol) {
  const j = await callTool(LIVE, 'cm_get_stock_quote', { symbol: nseSymbol(symbol) });
  const s = j.stock || j;
  if (!s || !isFinite(s.lastTradedPrice)) throw new Error('No NSE quote');
  const ts = s.latestTimestamp ? s.latestTimestamp.replace(' ', 'T') : null; // IST wall clock
  return {
    source: 'NSE (official)', price: s.lastTradedPrice, open: s.openPrice, high: s.highPrice, low: s.lowPrice,
    prevClose: s.preClosePrice, change: s.change, changePct: s.perChange, volume: s.volume,
    hi52: s.fiftyTwoWeekHigh, lo52: s.fiftyTwoWeekLow, date: ts ? ts.slice(0, 10) : null, time: ts, updatedAt: j.updatedAt,
  };
}

/**
 * Official daily bhavcopy bars; `chunks` × 3 months. With `adjust`, splits/bonuses are
 * back-adjusted using NSE's own adjusted "previous close" on the ex-date.
 */
export async function nseHistory(symbol, chunks = 2, { adjust = false, raw = false } = {}) {
  let end = 'today';
  const all = [];
  for (let k = 0; k < chunks; k++) {
    const j = await callTool(HIST, 'get_stock_history', { symbol: nseSymbol(symbol), months: 3, endDate: end });
    for (const d of j.data || []) {
      // EQ/BE = mainboard, SM/ST = SME platform
      if (d.series && !['EQ', 'BE', 'SM', 'ST'].includes(d.series)) continue;
      all.push({ date: d.date, o: d.open, h: d.high, l: d.low, c: d.close, pc: d.prevClose, v: d.volume });
    }
    if (!j.next_end_date) break;
    end = j.next_end_date;
  }
  const bars = mergeBars([], all);
  if (raw) return bars;
  return adjust ? adjustBars(bars) : bars.map((b) => ({ ...b, t: Date.parse(b.date + 'T09:15:00+05:30') / 1000 }));
}

/** Merge bar lists by date (later lists win), sorted oldest → newest */
export function mergeBars(a, b) {
  const byDate = {};
  for (const x of a) byDate[x.date] = x;
  for (const x of b) byDate[x.date] = x;
  return Object.values(byDate).sort((p, q) => (p.date < q.date ? -1 : 1));
}

/** Back-adjust for splits/bonuses using NSE's own previous close on the ex-date (returns a copy) */
export function adjustBars(rawBars) {
  const bars = rawBars.map((b) => ({ ...b }));
  for (let k = bars.length - 1; k > 0; k--) {
    const f = bars[k].pc / bars[k - 1].c;
    if (isFinite(f) && f > 0 && Math.abs(f - 1) > 0.03) {
      for (let j = 0; j < k; j++) { const b = bars[j]; b.o *= f; b.h *= f; b.l *= f; b.c *= f; b.pc *= f; b.v = b.v / f; }
    }
  }
  return bars.map((b) => ({ ...b, t: Date.parse(b.date + 'T09:15:00+05:30') / 1000 }));
}

/** Official NSE index history (12 months per call) */
export async function nseIndexHistory(indexName, chunks = 2) {
  let end = 'today';
  const byDate = {};
  for (let k = 0; k < chunks; k++) {
    const j = await callTool(HIST, 'get_index_history', { indexName, months: 12, endDate: end });
    for (const d of j.data || []) byDate[d.date] = { date: d.date, o: d.open, h: d.high, l: d.low, c: d.close, v: d.volume || 0, pe: d.pe };
    if (!j.next_end_date) break;
    end = j.next_end_date;
  }
  return Object.values(byDate).sort((a, b) => (a.date < b.date ? -1 : 1)).map((b) => ({ ...b, t: Date.parse(b.date + 'T09:15:00+05:30') / 1000 }));
}

export async function nseMarketMood() {
  return callTool(HIST, 'get_market_mood', { date: 'today' });
}

/** Market dashboard data from NSE's official end-of-day service */
export async function nseDashboard() {
  const [mood, movers, snap] = await Promise.allSettled([
    callTool(HIST, 'get_market_mood', { date: 'today' }),
    callTool(HIST, 'get_index_movers', { date: 'today', period: '1D', n: 6, scope: 'equity' }),
    callTool(HIST, 'get_index_snapshot', { date: 'today', filter: '' }),
  ]);
  const SECTORS = ['Nifty Bank', 'Nifty IT', 'Nifty Auto', 'Nifty Pharma', 'Nifty FMCG', 'Nifty Metal', 'Nifty Energy', 'Nifty Realty', 'Nifty PSU Bank', 'Nifty Financial Services', 'Nifty Media', 'Nifty Infrastructure', 'Nifty Oil & Gas', 'Nifty Healthcare Index', 'Nifty Consumer Durables', 'Nifty India Defence'];
  const all = snap.status === 'fulfilled' ? snap.value.indices || [] : [];
  const sectors = SECTORS.map((nm) => all.find((x) => x.indexName.toLowerCase() === nm.toLowerCase())).filter(Boolean)
    .map((x) => ({ name: x.indexName.replace(/^Nifty /, ''), close: x.close, pct: x.pctChange, pe: x.pe }));
  return {
    mood: mood.status === 'fulfilled' ? mood.value : null,
    movers: movers.status === 'fulfilled' ? movers.value : null,
    sectors, date: all[0]?.date || mood.value?.date,
  };
}

/** Corporate actions (splits, bonuses, dividends…) between two dates — official NSE */
export async function nseCorporateActions(symbol, fromDate, toDate) {
  const j = await callTool(HIST, 'get_corporate_actions', { symbol: nseSymbol(symbol), fromDate, toDate });
  return j.actions || j.data || j.corporate_actions || (Array.isArray(j) ? j : []);
}

const WEB_UA = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36', Accept: 'application/json' };
async function nseWeb(page, api) {
  const h = { ...WEB_UA, Referer: `https://www.nseindia.com/${page}` };
  await fetch(`https://www.nseindia.com/${page}`, { headers: h }).catch(() => {}); // sets NSE's cookies
  const r = await fetch(`https://www.nseindia.com/api/${api}`, { headers: h });
  if (!r.ok) throw new Error(`NSE HTTP ${r.status}`);
  return r.json();
}

/** IPOs open for subscription now (mainboard + SME) with price band, dates, lot size and subscription. Throws if NSE blocks it. */
export async function nseOpenIpos() {
  const rows = await nseWeb('market-data/all-upcoming-issues-ipo', 'ipo-current-issue');
  return (Array.isArray(rows) ? rows : rows?.data || []).map((x) => ({
    sym: x.symbol, name: x.companyName, series: x.series, start: x.issueStartDate, end: x.issueEndDate,
    band: x.issuePrice, size: x.issueSize, subscribed: x.noOfTime, lot: x.lotSize || x.minBidQuantity,
  }));
}

/** Extra IPO facts from NSE's IPO page: subscription by investor type and fresh issue vs offer for sale. Best effort; missing fields are null. */
export async function nseIpoDetail(sym, series) {
  const num = (v) => { const n = parseFloat(String(v ?? '').replace(/,/g, '').replace(/[^0-9.]/g, '')); return isFinite(n) ? n : null; };
  const out = { qib: null, nii: null, retail: null, fresh: null, ofs: null };
  const cat = await nseWeb(`market-data/issue-information?symbol=${sym}&series=${series}&type=Active`, `ipo-active-category?symbol=${encodeURIComponent(sym)}`).catch(() => null);
  const rows = Array.isArray(cat) ? cat : cat?.dataList || cat?.data || [];
  for (const r of rows) {
    const name = String(r.category || r.categoryName || '');
    const t = num(r.noOfTime ?? r.noOfTimes ?? r.subscribed);
    if (t == null) continue;
    if (/qualified|qib/i.test(name) && out.qib == null) out.qib = t;
    else if (/non.?inst|nii|hni/i.test(name) && out.nii == null) out.nii = t;
    else if (/retail|rii/i.test(name) && out.retail == null) out.retail = t;
  }
  const det = await nseWeb(`market-data/issue-information?symbol=${sym}&series=${series}&type=Active`, `ipo-detail?symbol=${encodeURIComponent(sym)}&series=${series}`).catch(() => null);
  const walk = (o, d = 0) => {
    if (!o || typeof o !== 'object' || d > 6) return;
    const label = String(o.title || o.label || o.key || o.name || '');
    const val = o.value ?? o.val;
    if (val != null) {
      if (/fresh/i.test(label) && out.fresh == null) out.fresh = num(val);
      if (/offer for sale|ofs/i.test(label) && out.ofs == null) out.ofs = num(val);
    }
    Object.values(o).forEach((v) => walk(v, d + 1));
  };
  walk(det);
  return out;
}

/** FII/DII cash-market buy/sell for the latest session (₹ crore), from NSE's website. Throws if NSE blocks the request. */
export async function nseFiiDiiCash() {
  const rows = await nseWeb('reports/fii-dii', 'fiidiiTradeReact');
  const pick = (re) => rows.find((x) => re.test(x.category || ''));
  const f = pick(/FII|FPI/i), d = pick(/DII/i);
  if (!f || !d) throw new Error('No FII/DII data');
  const n = (x) => ({ buy: +x.buyValue, sell: +x.sellValue, net: +x.netValue });
  return { date: f.date, fii: n(f), dii: n(d) };
}
