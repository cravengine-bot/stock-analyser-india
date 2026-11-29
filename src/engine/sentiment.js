// Lightweight VADER-style headline scorer with a finance lexicon tuned for Indian market news.
const LEX = {
  // positive
  upgrade: 2.5, upgrades: 2.5, upgraded: 2.5, outperform: 2.0, overweight: 1.5, buy: 1.5, accumulate: 1.2,
  beat: 2.0, beats: 2.0, surge: 2.5, surges: 2.5, surged: 2.5, soar: 2.5, soars: 2.5, jump: 1.8, jumps: 1.8, jumped: 1.8,
  rally: 2.0, rallies: 2.0, gain: 1.5, gains: 1.5, rise: 1.2, rises: 1.2, rose: 1.2, climb: 1.5, climbs: 1.5,
  record: 1.5, bullish: 2.5, profit: 1.5, profits: 1.5, growth: 1.5, grows: 1.3, expansion: 1.3, dividend: 1.2,
  buyback: 1.8, bonus: 1.5, order: 1.0, orders: 1.0, win: 1.8, wins: 1.8, bags: 1.5, secures: 1.5, approval: 1.5,
  approves: 1.3, multibagger: 2.0, breakout: 1.8, robust: 1.8, strong: 1.5, stronger: 1.5, upbeat: 2.0,
  recovery: 1.5, rebound: 1.5, rebounds: 1.5, inflows: 1.3, positive: 1.5, good: 1.5, best: 1.8, boost: 1.8,
  boosts: 1.8, optimistic: 2.0, top: 1.0, highest: 1.2, outperforms: 2.0, healthy: 1.5, upside: 1.5, success: 1.8,
  // negative
  downgrade: -2.5, downgrades: -2.5, downgraded: -2.5, underperform: -2.0, underweight: -1.5, sell: -1.5, reduce: -1.2,
  miss: -2.0, misses: -2.0, missed: -2.0, plunge: -2.8, plunges: -2.8, plunged: -2.8, crash: -3.0, crashes: -3.0,
  tank: -2.5, tanks: -2.5, slump: -2.3, slumps: -2.3, fall: -1.5, falls: -1.5, fell: -1.5, drop: -1.5, drops: -1.5,
  dropped: -1.5, decline: -1.5, declines: -1.5, slide: -1.5, slides: -1.5, tumble: -2.3, tumbles: -2.3, sink: -2.0,
  sinks: -2.0, bearish: -2.5, loss: -2.0, losses: -2.0, weak: -1.5, weaker: -1.5, fraud: -3.0, probe: -2.0,
  penalty: -2.0, fined: -1.8, raid: -2.5, raids: -2.5, default: -2.8, pledge: -1.5, resigns: -1.5, quits: -1.5,
  outflows: -1.3, selloff: -2.3, lawsuit: -2.0, ban: -2.0, bans: -2.0, cut: -1.0, cuts: -1.0, headwinds: -1.5,
  pressure: -1.0, concerns: -1.3, concern: -1.3, slowdown: -1.8, worst: -2.2, negative: -1.5, bad: -1.5, fear: -1.8,
  fears: -1.8, risk: -0.8, risks: -0.8, warning: -1.8, warns: -1.8, lower: -0.8, lowest: -1.2, downside: -1.5,
  slips: -1.2, slip: -1.2, falter: -1.8, crisis: -2.5, scam: -3.0, debt: -0.8, shortfall: -1.8, disappoint: -2.0,
  disappoints: -2.0, disappointing: -2.0,
};
const NEG = new Set(['not', 'no', 'never', "isn't", "doesn't", "didn't", "won't", 'without', 'nor', 'fails', 'failed', 'despite']);
const BOOST = { very: 0.3, sharply: 0.4, strongly: 0.3, huge: 0.4, massive: 0.4, big: 0.2, steep: 0.3, significantly: 0.3, slightly: -0.3, marginally: -0.3 };

export function scoreText(text) {
  const toks = text.toLowerCase().replace(/[^a-z0-9'\s-]/g, ' ').split(/\s+/).filter(Boolean);
  let sum = 0;
  toks.forEach((t, i) => {
    let v = LEX[t];
    if (v === undefined) return;
    const prev = toks[i - 1];
    if (prev && BOOST[prev] !== undefined) v += Math.sign(v) * BOOST[prev];
    if (toks.slice(Math.max(0, i - 3), i).some((w) => NEG.has(w))) v *= -0.74;
    sum += v;
  });
  return sum / Math.sqrt(sum * sum + 15); // VADER normalisation → (−1, 1)
}

export function analyseNews(articles, halfLifeDays = 2) {
  const seen = new Set(), rows = [];
  const now = Date.now();
  for (const a of articles) {
    const key = a.title.toLowerCase().replace(/\W+/g, '').slice(0, 80);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const s = scoreText(a.title + '. ' + (a.summary || ''));
    const age = a.time ? (now - a.time) / 864e5 : 3;
    rows.push({ ...a, score: s, weight: 0.5 ** (Math.max(age, 0) / halfLifeDays), label: s > 0.15 ? 'Positive' : s < -0.15 ? 'Negative' : 'Neutral' });
  }
  rows.sort((a, b) => (b.time || 0) - (a.time || 0));
  if (!rows.length) return { articles: [], score: 0, label: 'No news', pos: 0, neg: 0, neu: 0 };
  const ws = rows.reduce((s, r) => s + r.weight, 0);
  const score = rows.reduce((s, r) => s + r.score * r.weight, 0) / ws;
  const label = score > 0.35 ? 'Very positive' : score > 0.1 ? 'Positive' : score < -0.35 ? 'Very negative' : score < -0.1 ? 'Negative' : 'Neutral';
  return {
    articles: rows, score, label,
    pos: rows.filter((r) => r.label === 'Positive').length,
    neg: rows.filter((r) => r.label === 'Negative').length,
    neu: rows.filter((r) => r.label === 'Neutral').length,
  };
}

export function marketMood(nifty, vix, stockByDate) {
  const out = {};
  let score = 0;
  if (nifty && nifty.length > 60) {
    const c = nifty.map((b) => b.c), n = c.length;
    out.niftyLast = c[n - 1];
    out.nifty1d = (c[n - 1] / c[n - 2] - 1) * 100;
    out.nifty5d = (c[n - 1] / c[n - 6] - 1) * 100;
    const ma50 = c.slice(-50).reduce((s, x) => s + x, 0) / 50;
    out.niftyAbove50 = c[n - 1] > ma50;
    const rel = (k) => {
      const d0 = nifty[n - 1 - k].date, s0 = stockByDate[d0], s1 = stockByDate[nifty[n - 1].date];
      return s0 && s1 ? ((s1 / s0) / (c[n - 1] / c[n - 1 - k]) - 1) * 100 : null;
    };
    out.rel1m = rel(21);
    out.rel3m = rel(63);
    score += Math.max(-1, Math.min(1, out.nifty5d / 3)) * 0.35 + (out.niftyAbove50 ? 0.2 : -0.2);
    if (out.rel1m !== null) score += Math.max(-1, Math.min(1, out.rel1m / 8)) * 0.3;
  }
  if (vix && vix.length) {
    const v = vix[vix.length - 1].c;
    out.vix = v;
    out.vixLabel = v < 13 ? 'Calm' : v < 18 ? 'Normal' : v < 24 ? 'Elevated fear' : 'High fear';
    score += Math.max(-1, Math.min(1, (16 - v) / 8)) * 0.15;
  }
  out.score = Math.max(-1, Math.min(1, score));
  return out;
}

// ---------------------------------------------------------------- catalysts
// Event types that typically move a stock on the next session.
const CATALYSTS = [
  { type: 'Results', re: /\b(q[1-4]|quarter(ly)?|results?|earnings|net profit|pat|revenue)\b/i, bias: 0 },
  { type: 'Order / contract win', re: /\b(bags|wins|secures|bagged|won|order (worth|inflow|win)|contract (worth|from)|LoI|letter of intent)\b/i, bias: 1 },
  { type: 'Broker upgrade', re: /\b(upgrade[sd]?|raises? target|target (price )?(raised|hiked)|initiates? coverage with (a )?buy|outperform|overweight)\b/i, bias: 1 },
  { type: 'Broker downgrade', re: /\b(downgrade[sd]?|cuts? target|target (price )?(cut|lowered)|underperform|underweight)\b/i, bias: -1 },
  { type: 'Buyback / dividend / bonus', re: /\b(buyback|buy-back|dividend|bonus issue|stock split)\b/i, bias: 1 },
  { type: 'Approval / launch', re: /\b(approv(al|es|ed)|USFDA nod|launch(es|ed)?|clearance)\b/i, bias: 1 },
  { type: 'Deal / stake', re: /\b(acquir(e|es|ed|ition)|merger|stake (sale|buy)|block deal|bulk deal|QIP|fund ?rais)/i, bias: 0 },
  { type: 'Regulatory / legal risk', re: /\b(probe|raid|penalty|fined|SEBI (order|notice)|show[- ]cause|fraud|lawsuit|ban(ned)?|ED |CBI|tax demand)\b/i, bias: -1 },
  { type: 'Management change', re: /\b(resigns?|steps down|quits|appoint(s|ed)? (new )?(CEO|MD|CFO))\b/i, bias: -0.5 },
  { type: 'Promoter pledge / sale', re: /\b(pledge|promoter(s)? (sell|sold|offload))/i, bias: -1 },
];

/** Catalysts in the last `hours` hours, signed by the headline's own sentiment where the type is neutral */
export function detectCatalysts(articles, hours = 36) {
  const now = Date.now(), out = [];
  for (const a of articles) {
    if (a.time && now - a.time > hours * 3600e3) continue;
    for (const c of CATALYSTS) {
      if (c.re.test(a.title)) {
        const dir = c.bias !== 0 ? Math.sign(c.bias) : Math.sign(Math.round(a.score * 3) / 3);
        out.push({ type: c.type, dir, title: a.title, source: a.source, time: a.time });
        break;
      }
    }
  }
  const net = out.reduce((s, c) => s + c.dir, 0);
  return { list: out.slice(0, 8), net, score: Math.max(-1, Math.min(1, net / 2)) };
}
