// Rules-based entry / stop-loss / target levels (educational — not a recommendation).
// Intraday plan: built from the expected low/high, pivots, ATR and the overall bias.
// Swing plan (days–weeks): built from trend, support/resistance and ATR.

// NSE tick size is ₹0.05 for almost all stocks: round every price level to a valid tick
const r2 = (x) => (isFinite(x) ? Math.round(Math.round(x * 20) / 20 * 100) / 100 : x);
const rr = (entry, stop, target) => Math.abs(target - entry) / Math.abs(entry - stop || 1e-9);

export function intradayPlan({ range, atr, bias, price, vwap: vw }) {
  const vwap = vw && price && Math.abs(vw / price - 1) < 0.05 ? vw : null;
  const { low, high, wideLow, wideHigh, pivots } = range;
  const span = high - low;
  const P = pivots.Classic;
  const plan = { kind: 'Intraday', bias };
  const breakoutUp = r2(high + 0.1 * atr), breakdown = r2(low - 0.1 * atr);

  if (bias >= 15) {
    const entry = r2(low + 0.25 * span);
    const stop = r2(low - 0.15 * atr);
    const t1 = r2(high);
    const t2 = r2(Math.max(t1 + 0.15 * atr, Math.min(wideHigh, P.R2)));
    Object.assign(plan, {
      side: 'BUY', headline: 'Buy on dips',
      entry, entryZone: [r2(low + 0.15 * span), r2(low + 0.35 * span)], stop, targets: [t1, t2],
      rr: rr(entry, stop, t1),
      note: `Look to buy near ₹${entry} (lower part of the expected range${vwap ? `, ideally while holding above VWAP ₹${r2(vwap)}` : ''}). Exit if price breaks ₹${stop}.`,
    });
  } else if (bias <= -15) {
    const entry = r2(high - 0.25 * span);
    const stop = r2(high + 0.15 * atr);
    const t1 = r2(low);
    const t2 = r2(Math.min(t1 - 0.15 * atr, Math.max(wideLow, P.S2)));
    Object.assign(plan, {
      side: 'SELL', headline: 'Sell on rise (intraday short / exit longs)',
      entry, entryZone: [r2(high - 0.35 * span), r2(high - 0.15 * span)], stop, targets: [t1, t2],
      rr: rr(entry, stop, t1),
      note: `Weak setup: rallies toward ₹${entry} are where sellers have tended to appear. Cover if price goes above ₹${stop}.`,
    });
  } else {
    const entry = r2(low + 0.15 * span);
    const stop = r2(low - 0.15 * atr);
    const t1 = r2(low + 0.6 * span);
    Object.assign(plan, {
      side: 'RANGE', headline: 'Range-bound — trade the edges or wait for a breakout',
      entry, entryZone: [r2(low), r2(low + 0.25 * span)], stop, targets: [t1, r2(high - 0.1 * span)],
      rr: rr(entry, stop, t1),
      note: `No strong bias. Buy only near the bottom of the range (₹${entry}); a move above ₹${breakoutUp} or below ₹${breakdown} signals a trend day.`,
    });
  }
  plan.breakoutUp = breakoutUp;
  plan.breakdown = breakdown;
  plan.riskPct = (Math.abs(plan.entry - plan.stop) / plan.entry) * 100;
  plan.distanceFromPricePct = price ? (plan.entry / price - 1) * 100 : null;
  return plan;
}

export function swingPlan({ bars, I, support, resistance, atr, techScore }) {
  const i = bars.length - 1, c = bars[i].c;
  const upTrend = c > I.sma50[i] && I.stDir[i] > 0;
  const downTrend = c < I.sma50[i] && I.stDir[i] < 0;
  const sup = support[0]?.price, res = resistance[0]?.price;
  const plan = { kind: 'Swing (days–weeks)' };

  if (upTrend && techScore > 0) {
    const dip = Math.max(I.ema21[i], sup || 0);
    const entry = r2(Math.min(c, dip > c - 2 * atr ? dip : c - 0.5 * atr));
    let stop = sup && sup < entry ? sup - atr : entry - 2 * atr;
    stop = r2(Math.max(Math.min(stop, entry - 1.5 * atr), entry - 3 * atr));
    const R = entry - stop;
    const tg = resistance.map((r) => r.price).filter((p) => p > entry + R);
    const t1 = r2(tg[0] || entry + 2 * R), t2 = r2(tg[1] || Math.max(t1 + R, entry + 3 * R));
    Object.assign(plan, {
      side: 'BUY', headline: 'Uptrend — buy on pullback', entry, entryZone: [r2(entry - 0.3 * atr), r2(entry + 0.3 * atr)], stop, targets: [t1, t2], rr: rr(entry, stop, t1),
      note: `Trend is up (above 50-day average, Supertrend green). Pullbacks toward ₹${entry} (21-EMA / support) have been buying zones. Exit on a daily close below ₹${stop}.`,
    });
  } else if (downTrend) {
    const trigger = r2(Math.max(I.st[i], res || 0));
    Object.assign(plan, {
      side: 'AVOID', headline: 'Downtrend — avoid fresh buying', entry: null, stop: r2(Math.min(I.st[i], c + atr)), targets: [], rr: null, trigger,
      note: `Price is below its 50-day average with Supertrend red. Holders may use ₹${r2(I.st[i])} as an exit/stop level. The trend turns positive only on a close above ₹${trigger}.`,
    });
  } else {
    const trigger = r2(res || c + atr);
    const entry = r2(trigger + 0.1 * atr);
    const stop = r2(entry - 2 * atr);
    const R = entry - stop;
    Object.assign(plan, {
      side: 'WAIT', headline: 'Sideways — buy only on breakout', entry, entryZone: [entry, r2(entry + 0.3 * atr)], stop, targets: [r2(entry + 2 * R), r2(entry + 3 * R)], rr: 2, trigger,
      note: `Mixed trend. A daily close above ₹${trigger} would confirm a breakout; until then the stock is range-bound${sup ? ` with support near ₹${r2(sup)}` : ''}.`,
    });
  }
  return plan;
}

export function exitSignals(bars, I, range) {
  const i = bars.length - 1, p = i - 1, c = bars[i].c;
  const s = [];
  if (I.rsi[i] > 70) s.push({ bad: true, text: `RSI ${I.rsi[i].toFixed(0)} — overbought, consider booking partial profits` });
  if (I.stDir[i] < 0 && I.stDir[p] > 0) s.push({ bad: true, text: 'Supertrend just turned red — trend exit signal' });
  if ((I.macd[i] - I.macdSig[i]) < 0 && (I.macd[p] - I.macdSig[p]) > 0) s.push({ bad: true, text: 'MACD bearish crossover today' });
  if (c < I.psar[i] && bars[p].c > I.psar[p]) s.push({ bad: true, text: 'Parabolic SAR flipped above price' });
  if (c >= range.high * 0.998) s.push({ bad: true, text: 'Price is at the expected day high — upside likely limited today' });
  if (c <= range.low * 1.002) s.push({ bad: false, text: 'Price is at the expected day low — downside likely limited today' });
  if (I.stDir[i] > 0 && I.stDir[p] < 0) s.push({ bad: false, text: 'Supertrend just turned green — trend entry signal' });
  if ((I.macd[i] - I.macdSig[i]) > 0 && (I.macd[p] - I.macdSig[p]) < 0) s.push({ bad: false, text: 'MACD bullish crossover today' });
  if (I.rsi[i] < 30) s.push({ bad: false, text: `RSI ${I.rsi[i].toFixed(0)} — oversold, bounce possible` });
  return s;
}
