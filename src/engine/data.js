// Data sources — called straight from the phone (native apps aren't limited by browser CORS).
const UA = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36', Accept: '*/*' };
const IST_MS = 5.5 * 3600 * 1000;

export const istNow = () => new Date(Date.now() + IST_MS); // read with getUTC* methods
export const istDate = (sec) => new Date(sec * 1000 + IST_MS).toISOString().slice(0, 10);

async function getJSON(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export async function searchSymbols(q) {
  if (!q || q.length < 2) return [];
  const j = await getJSON(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=12&newsCount=0&region=IN&lang=en-IN`);
  return (j.quotes || [])
    .filter((x) => x.symbol && (x.symbol.endsWith('.NS') || x.symbol.endsWith('.BO') || x.exchange === 'NSI' || x.exchange === 'BSE'))
    .map((x) => ({ symbol: x.symbol, name: x.longname || x.shortname || x.symbol, exch: x.symbol.endsWith('.BO') ? 'BSE' : 'NSE', type: x.quoteType === 'ETF' ? 'ETF' : 'Stock' }));
}

export async function fetchDaily(symbol, range = '3y') {
  const j = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d&includePrePost=false&events=div%2Csplit`);
  const res = j.chart?.result?.[0];
  if (!res || !res.timestamp) throw new Error(j.chart?.error?.description || `No data for ${symbol}`);
  const q = res.indicators.quote[0];
  const bars = [];
  res.timestamp.forEach((t, i) => {
    const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
    if ([o, h, l, c].some((x) => x == null || !isFinite(x))) return;
    const date = istDate(t);
    const b = { t, date, o, h, l, c, v: q.volume[i] || 0 };
    if (bars.length && bars[bars.length - 1].date === date) bars[bars.length - 1] = b; // de-dupe live bar
    else bars.push(b);
  });
  return { bars, meta: res.meta || {} };
}

export async function fetchIntraday(symbol) {
  try {
    const j = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=5m`);
    const res = j.chart.result[0], q = res.indicators.quote[0];
    return res.timestamp.map((t, i) => ({ t, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] || 0 })).filter((b) => [b.o, b.h, b.l, b.c].every((x) => x != null && Number.isFinite(x)));
  } catch {
    return [];
  }
}

// Fundamentals need Yahoo's cookie + crumb. The native networking layer keeps the cookie for us.
let crumb = null;
export async function fetchSummary(symbol) {
  const modules = 'price,summaryDetail,defaultKeyStatistics,financialData,assetProfile,calendarEvents';
  const tryFetch = async () => {
    const j = await getJSON(`https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=${modules}&crumb=${encodeURIComponent(crumb || '')}`);
    const r = j.quoteSummary?.result?.[0];
    if (!r) throw new Error('no summary');
    const flat = {};
    for (const mod of Object.values(r)) {
      if (!mod || typeof mod !== 'object') continue;
      for (const [k, v] of Object.entries(mod)) {
        if (v && typeof v === 'object' && 'raw' in v) flat[k] = v.raw;
        else if (typeof v === 'string' || typeof v === 'number') flat[k] = v;
      }
    }
    const ed = r.calendarEvents?.earnings?.earningsDate;
    if (Array.isArray(ed) && ed.length) flat.earningsDate = ed.map((x) => x.raw).filter(Boolean);
    return flat;
  };
  try {
    if (!crumb) {
      await fetch('https://fc.yahoo.com', { headers: UA }).catch(() => {});
      const r = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', { headers: UA });
      crumb = r.ok ? await r.text() : null;
    }
    return await tryFetch();
  } catch {
    crumb = null;
    return {};
  }
}

const unCdata = (s) => (s || '').replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1');
const decode = (s) => unCdata(s).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const tag = (xml, t) => (xml.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1] || '';

export async function googleNews(query, days = 7) {
  try {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:${days}d`)}&hl=en-IN&gl=IN&ceid=IN:en`;
    const xml = await (await fetch(url, { headers: UA })).text();
    return xml.split('<item>').slice(1, 41).map((it) => {
      const source = decode(tag(it, 'source'));
      let title = decode(tag(it, 'title'));
      if (source && title.endsWith(' - ' + source)) title = title.slice(0, -(source.length + 3));
      const pd = Date.parse(decode(tag(it, 'pubDate')));
      return { title, source: source || 'Google News', link: decode(tag(it, 'link')), time: isFinite(pd) ? pd : null };
    });
  } catch {
    return [];
  }
}

export function marketState(now = istNow()) {
  const d = now.getUTCDay(), mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (d === 0 || d === 6) return 'closed';
  if (mins < 9 * 60 + 15) return 'pre-open';
  if (mins <= 15 * 60 + 30) return 'open';
  return 'closed';
}

const nextTradingDay = (iso) => {
  const d = new Date(iso + 'T00:00:00Z');
  do d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
};

// → { completed, live, target }  (NSE holidays not modelled)
export function splitSession(bars, now = istNow()) {
  const today = now.toISOString().slice(0, 10);
  const last = bars[bars.length - 1].date;
  const st = marketState(now);
  if (last === today && st === 'open') return { completed: bars.slice(0, -1), live: bars[bars.length - 1], target: today };
  if (st === 'pre-open') return { completed: bars, live: null, target: today };
  return { completed: bars, live: null, target: nextTradingDay(last > today ? last : today) };
}
