// Official NSE end-of-day archive files (run on the GitHub runner, not on the phone).
//  · Index constituents (Nifty 500), equity listing dates, ETF list
//  · Security-wise delivery % (sec_bhavdata_full), bulk & block deals
//  · F&O bhavcopy (UDiFF zip): futures OI build-up, put/call ratio, max pain, call/put OI walls
//  · Participant-wise open interest (FII / DII / Pro / Client positioning)
import zlib from 'node:zlib';
import { NSE_HOLIDAYS } from '../src/engine/holidays.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const BASE = 'https://nsearchives.nseindia.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function get(url, { binary = false, tries = 3 } = {}) {
  for (let k = 0; k < tries; k++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*', Referer: 'https://www.nseindia.com/' } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return binary ? Buffer.from(await res.arrayBuffer()) : await res.text();
    } catch (e) {
      if (k === tries - 1) throw e;
      await sleep(1500 * (k + 1));
    }
  }
}

/** Simple CSV → array of objects (header names trimmed, upper-cased) */
export function csv(text, headerMatch) {
  if (!text) return [];
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim());
  let h = 0;
  if (headerMatch) h = Math.max(0, lines.findIndex((l) => headerMatch.test(l)));
  const split = (l) => {
    const out = []; let cur = '', q = false;
    for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch; }
    out.push(cur);
    return out.map((x) => x.trim());
  };
  const head = split(lines[h]).map((x) => x.toUpperCase());
  return lines.slice(h + 1).map((l) => { const v = split(l); return Object.fromEntries(head.map((k, i) => [k, v[i]])); });
}
const num = (x) => { const v = parseFloat(String(x ?? '').replace(/,/g, '')); return isFinite(v) ? v : NaN; };
const pick = (row, ...keys) => { for (const k of keys) for (const rk of Object.keys(row)) if (rk.replace(/[^A-Z0-9]/g, '') === k.replace(/[^A-Z0-9]/g, '')) return row[rk]; return undefined; };

/** Read the first file out of a .zip (stored or deflated) */
export function unzipFirst(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('not a zip');
  const cd = buf.readUInt32LE(eocd + 16);
  const method = buf.readUInt16LE(cd + 10), csize = buf.readUInt32LE(cd + 20), local = buf.readUInt32LE(cd + 42);
  const nlen = buf.readUInt16LE(local + 26), xlen = buf.readUInt16LE(local + 28);
  const data = buf.subarray(local + 30 + nlen + xlen, local + 30 + nlen + xlen + csize);
  return (method === 0 ? data : zlib.inflateRawSync(data)).toString('utf8');
}

const ddmmyyyy = (d) => d.slice(8, 10) + d.slice(5, 7) + d.slice(0, 4);
const yyyymmdd = (d) => d.replace(/-/g, '');
/** Last `n` trading days strictly before `session` (weekdays minus NSE holidays) */
export function pastSessions(session, n) {
  const out = []; let d = new Date(session + 'T00:00:00Z');
  while (out.length < n) {
    d = new Date(d.getTime() - 864e5);
    const s = d.toISOString().slice(0, 10), wd = d.getUTCDay();
    if (wd >= 1 && wd <= 5 && !NSE_HOLIDAYS[s]) out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------- universe & listings
export async function nifty500() {
  const rows = csv(await get(`${BASE}/content/indices/ind_nifty500list.csv`));
  return rows.filter((r) => pick(r, 'SYMBOL')).map((r) => ({ sym: pick(r, 'SYMBOL'), name: pick(r, 'COMPANY NAME'), industry: pick(r, 'INDUSTRY') }));
}
const MON = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
const isoDate = (s) => { const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec((s || '').trim()); return m ? `${m[3]}-${MON[m[2].toUpperCase()]}-${m[1].padStart(2, '0')}` : null; };
/** Equities listed on NSE in the last `days` calendar days (mainboard + SME when the file is reachable) */
export async function recentListings(session, days = 380) {
  const cutoff = new Date(Date.parse(session) - days * 864e5).toISOString().slice(0, 10);
  const out = [];
  const main = csv(await get(`${BASE}/content/equities/EQUITY_L.csv`).catch(() => null));
  for (const r of main) {
    const d = isoDate(pick(r, 'DATE OF LISTING'));
    if (d && d >= cutoff && /^(EQ|BE)$/.test(pick(r, 'SERIES') || '')) out.push({ sym: pick(r, 'SYMBOL'), name: pick(r, 'NAME OF COMPANY'), listed: d, board: 'Mainboard' });
  }
  const sme = csv(await get(`${BASE}/emerge/corporates/content/SME_EQUITY_L.csv`).catch(() => null));
  for (const r of sme) {
    const d = isoDate(pick(r, 'DATE OF LISTING', 'LISTING DATE'));
    if (d && d >= cutoff) out.push({ sym: pick(r, 'SYMBOL'), name: pick(r, 'NAME OF COMPANY', 'COMPANY NAME'), listed: d, board: 'SME' });
  }
  return out.sort((a, b) => (a.listed < b.listed ? 1 : -1));
}
export async function etfList() {
  const rows = csv(await get(`${BASE}/content/equities/eq_etfseclist.csv`).catch(() => null));
  return rows.map((r) => ({ sym: pick(r, 'SYMBOL'), name: pick(r, 'SECURITY NAME', 'SECURITYNAME', 'NAME OF SECURITY'), underlying: pick(r, 'UNDERLYING') })).filter((x) => x.sym);
}

// ---------------------------------------------------------------- delivery %
/** { SYM: { pct, avg, trend } } from the last `n` sessions of security-wise delivery data */
export async function deliveryStats(session, n = 20) {
  const days = pastSessions(session, n), per = {};
  let got = 0;
  for (const d of days) {
    const t = await get(`${BASE}/products/content/sec_bhavdata_full_${ddmmyyyy(d)}.csv`).catch(() => null);
    if (!t) continue;
    got++;
    for (const r of csv(t)) {
      if (!/^(EQ|BE)$/.test(pick(r, 'SERIES') || '')) continue;
      const p = num(pick(r, 'DELIV_PER'));
      if (!isFinite(p)) continue;
      (per[pick(r, 'SYMBOL')] ||= []).push({ d, p });
    }
    await sleep(150);
  }
  const out = {};
  for (const [s, arr] of Object.entries(per)) {
    arr.sort((a, b) => (a.d < b.d ? 1 : -1)); // newest first
    const avg = (a) => a.reduce((x, y) => x + y.p, 0) / (a.length || 1);
    const recent = arr.slice(0, 5), older = arr.slice(5);
    out[s] = { pct: arr[0].p, date: arr[0].d, avg: +avg(arr).toFixed(1), trend: older.length ? +((avg(recent) - avg(older)) / 100).toFixed(3) : 0 };
  }
  return { days: got, bySymbol: out };
}

// ---------------------------------------------------------------- bulk & block deals
export async function deals() {
  const out = {};
  for (const kind of ['bulk', 'block']) {
    const rows = csv(await get(`${BASE}/content/equities/${kind}.csv`).catch(() => null));
    for (const r of rows) {
      const sym = pick(r, 'SYMBOL'); if (!sym) continue;
      const side = /^b/i.test(pick(r, 'BUY/SELL', 'BUYSELL') || '') ? 1 : -1;
      const qty = num(pick(r, 'QUANTITY TRADED', 'QUANTITYTRADED')), price = num(pick(r, 'TRADE PRICE / WGHT. AVG. PRICE', 'TRADE PRICE', 'WATP'));
      const e = (out[sym] ||= { netValueCr: 0, deals: [] });
      if (isFinite(qty) && isFinite(price)) e.netValueCr += (side * qty * price) / 1e7;
      if (e.deals.length < 4) e.deals.push({ kind, date: pick(r, 'DATE'), client: pick(r, 'CLIENT NAME'), side: side > 0 ? 'Buy' : 'Sell', qty, price });
    }
  }
  for (const e of Object.values(out)) { e.netValueCr = +e.netValueCr.toFixed(2); e.signal = e.netValueCr > 1 ? 1 : e.netValueCr < -1 ? -1 : 0; }
  return out;
}

// ---------------------------------------------------------------- F&O
function maxPain(strikes) {
  // strikes: [{k, ce, pe}] open interest; the expiry price where option writers lose least
  let best = null, bestLoss = Infinity;
  for (const s of strikes) {
    let loss = 0;
    for (const t of strikes) { if (s.k > t.k) loss += (s.k - t.k) * t.ce; if (s.k < t.k) loss += (t.k - s.k) * t.pe; }
    if (loss < bestLoss) { bestLoss = loss; best = s.k; }
  }
  return best;
}
/** Per-underlying F&O summary from the latest available F&O bhavcopy */
export async function foSummary(session) {
  let text = null, date = null;
  for (const d of pastSessions(session, 4)) {
    const buf = await get(`${BASE}/content/fo/BhavCopy_NSE_FO_0_0_0_${yyyymmdd(d)}_F_0000.csv.zip`, { binary: true }).catch(() => null);
    if (buf && buf.length > 1000) { text = unzipFirst(buf); date = d; break; }
  }
  if (!text) return { date: null, bySymbol: {} };
  const rows = csv(text);
  const by = {};
  for (const r of rows) {
    const sym = pick(r, 'TCKRSYMB'), tp = pick(r, 'FININSTRMTP'), exp = pick(r, 'XPRYDT');
    if (!sym) continue;
    const u = (by[sym] ||= { fut: [], opt: {} });
    const oi = num(pick(r, 'OPNINTRST')), chg = num(pick(r, 'CHNGINOPNINTRST'));
    if (/^(STF|IDF)$/.test(tp)) u.fut.push({ exp, oi, chg, close: num(pick(r, 'CLSPRIC')), prev: num(pick(r, 'PRVSCLSGPRIC')), und: num(pick(r, 'UNDRLYGPRIC')) });
    else if (/^(STO|IDO)$/.test(tp)) {
      const e = (u.opt[exp] ||= {}), k = num(pick(r, 'STRKPRIC')), side = pick(r, 'OPTNTP');
      const s = (e[k] ||= { k, ce: 0, pe: 0, ceChg: 0, peChg: 0 });
      if (side === 'CE') { s.ce += oi || 0; s.ceChg += chg || 0; } else { s.pe += oi || 0; s.peChg += chg || 0; }
    }
  }
  const out = {};
  for (const [sym, u] of Object.entries(by)) {
    const fut = u.fut.filter((f) => isFinite(f.oi)).sort((a, b) => (a.exp < b.exp ? -1 : 1));
    const near = fut[0];
    const totOi = fut.reduce((s, f) => s + f.oi, 0), totChg = fut.reduce((s, f) => s + (f.chg || 0), 0);
    const pxChg = near && near.prev ? near.close / near.prev - 1 : 0;
    const oiChgPct = totOi - totChg > 0 ? totChg / (totOi - totChg) : 0;
    let buildup = null, s = 0;
    if (near && Math.abs(oiChgPct) > 0.02) {
      if (pxChg > 0 && oiChgPct > 0) { buildup = 'Long build-up'; s = 1; }
      else if (pxChg < 0 && oiChgPct > 0) { buildup = 'Short build-up'; s = -1; }
      else if (pxChg > 0 && oiChgPct < 0) { buildup = 'Short covering'; s = 0.5; }
      else { buildup = 'Long unwinding'; s = -0.5; }
    }
    const exps = Object.keys(u.opt).sort();
    const e0 = exps[0] ? Object.values(u.opt[exps[0]]).filter((x) => isFinite(x.k)).sort((a, b) => a.k - b.k) : [];
    const ce = e0.reduce((t, x) => t + x.ce, 0), pe = e0.reduce((t, x) => t + x.pe, 0);
    const callWall = e0.length ? e0.reduce((m, x) => (x.ce > m.ce ? x : m)).k : null;
    const putWall = e0.length ? e0.reduce((m, x) => (x.pe > m.pe ? x : m)).k : null;
    out[sym] = {
      buildup, s, oiChgPct: +(oiChgPct * 100).toFixed(2), futPriceChgPct: +(pxChg * 100).toFixed(2), futOI: totOi,
      expiry: exps[0] || near?.exp || null, pcr: ce ? +(pe / ce).toFixed(2) : null, maxPain: e0.length ? maxPain(e0) : null, callWall, putWall,
      underlying: near?.und ?? null,
    };
  }
  return { date, bySymbol: out };
}

/** Participant-wise OI: how FIIs / DIIs / Pros / Clients are positioned in index futures & options */
export async function participantOI(session) {
  for (const d of pastSessions(session, 4)) {
    const t = await get(`${BASE}/content/nsccl/fao_participant_oi_${ddmmyyyy(d)}.csv`).catch(() => null);
    if (!t) continue;
    const rows = csv(t, /client type/i);
    const g = (who) => rows.find((r) => (pick(r, 'CLIENT TYPE') || '').toUpperCase() === who);
    const res = { date: d };
    for (const who of ['FII', 'DII', 'PRO', 'CLIENT']) {
      const r = g(who); if (!r) continue;
      const fl = num(pick(r, 'FUTURE INDEX LONG')), fs = num(pick(r, 'FUTURE INDEX SHORT'));
      const cl = num(pick(r, 'OPTION INDEX CALL LONG')), pl = num(pick(r, 'OPTION INDEX PUT LONG')), cs = num(pick(r, 'OPTION INDEX CALL SHORT')), ps = num(pick(r, 'OPTION INDEX PUT SHORT'));
      res[who] = { indexFutLongPct: +((100 * fl) / (fl + fs || 1)).toFixed(1), indexFutNet: fl - fs, indexCallNet: cl - cs, indexPutNet: pl - ps };
    }
    if (res.FII) {
      const p = res.FII.indexFutLongPct;
      res.reading = p > 60 ? 'FIIs heavily long index futures' : p > 50 ? 'FIIs mildly long index futures' : p > 35 ? 'FIIs mildly short index futures' : 'FIIs heavily short index futures';
      res.s = p > 60 ? 1 : p > 50 ? 0.3 : p > 35 ? -0.3 : -1;
    }
    return res;
  }
  return null;
}
