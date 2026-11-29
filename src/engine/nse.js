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

/** Official daily bhavcopy bars; `chunks` × 3 months, newest first. */
export async function nseHistory(symbol, chunks = 2) {
  let end = 'today';
  const all = [];
  for (let k = 0; k < chunks; k++) {
    const j = await callTool(HIST, 'get_stock_history', { symbol: nseSymbol(symbol), months: 3, endDate: end });
    for (const d of j.data || []) {
      if (d.series && d.series !== 'EQ' && d.series !== 'BE') continue;
      all.push({ date: d.date, o: d.open, h: d.high, l: d.low, c: d.close, pc: d.prevClose, v: d.volume });
    }
    if (!j.next_end_date) break;
    end = j.next_end_date;
  }
  const byDate = {};
  for (const b of all) byDate[b.date] = b;
  return Object.values(byDate).sort((a, b) => (a.date < b.date ? -1 : 1));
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
