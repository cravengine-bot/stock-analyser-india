// Interactive charts: touch-and-drag crosshair, volume pane, toggleable overlays, labelled levels.
import React, { useMemo, useRef, useState } from 'react';
import { PanResponder, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Polygon, Polyline, Rect, Text as SvgText } from './SafeSvg';
import { C } from '../theme';

const pts = (vals, x, y) => (vals || []).map((v, i) => { if (!Number.isFinite(v)) return null; const a = x(i), b = y(v); return Number.isFinite(a) && Number.isFinite(b) ? `${a},${b}` : null; }).filter(Boolean).join(' ');
const fmtVol = (v) => (v >= 1e7 ? `${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(2)} L` : `${Math.round(v)}`);
const fmtP = (v) => (isFinite(v) ? v.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—');


// Push labels apart vertically so they never overlap (lines stay at their true price)
function spread(levels, y, minGap = 14, topY = 0, botY = 1e9) {
  const L = levels.map((lv) => ({ ...lv, ly: y(lv.price) })).sort((a, b) => a.ly - b.ly);
  for (let i = 1; i < L.length; i++) if (L[i].ly - L[i - 1].ly < minGap) L[i].ly = L[i - 1].ly + minGap;
  const over = L.length ? L[L.length - 1].ly - botY : 0;
  if (over > 0) for (const l of L) l.ly -= over;
  for (let i = 0; i < L.length; i++) if (L[i].ly < topY + i * minGap) L[i].ly = topY + i * minGap;
  return L;
}

// Many small dots drawn as two paths (true / false colour) — far fewer native views than one Circle each
function dotPaths(arr, n, x, y, isA, r) {
  let a = '', b = '';
  if (!arr) return [a, b];
  for (let i = 0; i < Math.min(n, arr.length); i++) {
    const v = arr[i];
    if (!isFinite(v)) continue;
    const seg = `M${(x(i) - r).toFixed(1)} ${(y(v) - r).toFixed(1)}h${2 * r}v${2 * r}h${-2 * r}Z`;
    if (isA(i)) a += seg; else b += seg;
  }
  return [a, b];
}

/** True while a finger is on a chart, so the page's sideways swipe (next tab) leaves it alone */
export const chartTouch = { active: false };

function useCrosshair(count, padL, plotW) {
  const [rawIdx, setIdx] = useState(null);
  // the data length can shrink (e.g. switching 1Y → 1M); never point past the end
  const idx = rawIdx === null || !count ? null : Math.min(rawIdx, count - 1);
  React.useEffect(() => { setIdx(null); }, [count]);
  const ref = useRef({ count, padL, plotW });
  ref.current = { count, padL, plotW };
  const pick = (x) => {
    const { count: n, padL: pl, plotW: w } = ref.current;
    setIdx(Math.max(0, Math.min(n - 1, Math.floor(((x - pl) / w) * n))));
  };
  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderTerminationRequest: () => true, // let the page scroll take over; never hold the screen
    onPanResponderGrant: (e) => pick(e.nativeEvent.locationX),
    onPanResponderMove: (e) => pick(e.nativeEvent.locationX),
    onPanResponderRelease: () => {},
  }), []);
  const handlers = { ...responder.panHandlers, onTouchStart: () => { chartTouch.active = true; }, onTouchEnd: () => { chartTouch.active = false; }, onTouchCancel: () => { chartTouch.active = false; } };
  return [idx, setIdx, handlers];
}

/**
 * bars: [{date,o,h,l,c,v}]  I: indicator arrays already sliced to bars
 * show: {ma, bb, ichimoku, supertrend, sar}
 * levels: [{price, color, label, dash}]
 */
export function ProCandleChart({ bars, I, show = {}, levels = [], width, height = 300 }) {
  const padL = 2, padR = 72, top = 8, volH = 46, gap = 6, bottom = 16;
  const priceH = height - volH - gap - top - bottom;
  const plotW = width - padL - padR;
  const n = bars.length;
  const [idx, setIdx, handlers] = useCrosshair(n, padL, plotW);

  const series = [];
  if (show.ma) series.push({ d: I.sma20, c: C.amber }, { d: I.sma50, c: C.blue }, { d: I.sma200, c: C.purple });
  if (show.bb) series.push({ d: I.bbUp, c: '#64748b', dash: '3,3' }, { d: I.bbLow, c: '#64748b', dash: '3,3' });
  if (show.ichimoku) series.push({ d: I.tenkan, c: '#f472b6' }, { d: I.kijun, c: '#38bdf8' });
  const visLevels = show.levels === false ? [] : levels;

  const vals = bars.flatMap((b) => [b.h, b.l]).filter(isFinite);
  series.forEach((s) => s.d.forEach((v) => isFinite(v) && vals.push(v)));
  if (show.ichimoku) I.spanA.concat(I.spanB).forEach((v) => isFinite(v) && vals.push(v));
  visLevels.forEach((lv) => isFinite(lv.price) && vals.push(lv.price));
  if (!vals.length) vals.push(0, 1);
  const fin = vals.filter(Number.isFinite); const lo = fin.length ? Math.min(...fin) : 0, hi = fin.length ? Math.max(...fin) : 1;
  const step = plotW / n, cw = Math.max(1, step * 0.65);
  const x = (i) => padL + i * step + step / 2;
  const y = (v) => top + ((hi - v) / (hi - lo || 1)) * priceH;
  const vMax = bars.reduce((m, b) => Math.max(m, b.v || 0), 0) || 1;
  const vy0 = top + priceH + gap + volH;
  const vy = (v) => vy0 - (v / vMax) * volH;

  const candlePaths = useMemo(() => {
    let wu = '', wd = '', bu = '', bd = '', vu = '', vd = '';
    const f = (v) => (isFinite(v) ? v.toFixed(1) : '0');
    bars.forEach((b, i) => {
      if (![b.o, b.h, b.l, b.c].every(isFinite)) return;
      const up = b.c >= b.o, xi = x(i), x0 = xi - cw / 2;
      const yt = y(Math.max(b.o, b.c)), hgt = Math.max(0.8, Math.abs(y(b.o) - y(b.c)));
      const wick = `M${f(xi)} ${f(y(b.h))}V${f(y(b.l))}`;
      const body = `M${f(x0)} ${f(yt)}h${f(cw)}v${f(hgt)}h${f(-cw)}Z`;
      const vt = vy(b.v || 0), vol = `M${f(x0)} ${f(vt)}h${f(cw)}V${f(vy0)}h${f(-cw)}Z`;
      if (up) { wu += wick; bu += body; vu += vol; } else { wd += wick; bd += body; vd += vol; }
    });
    return [{ d: vu, fill: '#22c55e66' }, { d: vd, fill: '#ef444466' }, { d: wu, stroke: C.green }, { d: wd, stroke: C.red }, { d: bu, fill: C.green }, { d: bd, fill: C.red }];
  }, [bars, width, height, lo, hi, vMax]);

  const cloud = useMemo(() => {
    if (!show.ichimoku) return null;
    const a = I.spanA.map((v, i) => [x(i), y(v)]).filter((p) => isFinite(p[1]));
    const b = I.spanB.map((v, i) => [x(i), y(v)]).filter((p) => isFinite(p[1]));
    if (a.length < 2) return null;
    const bull = I.spanA[n - 1] >= I.spanB[n - 1];
    return { points: [...a, ...b.reverse()].map((p) => p.join(',')).join(' '), color: bull ? 'rgba(34,197,94,0.12)' : 'rgba(239,68,68,0.12)' };
  }, [show.ichimoku, bars, I, width, height, lo, hi]);

  if (!n) return <Text style={{ color: C.muted }}>No chart data</Text>;
  const sel = idx !== null ? bars[idx] : bars[n - 1];
  const chg = idx !== null && idx > 0 ? (sel.c / bars[idx - 1].c - 1) * 100 : null;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + (hi - lo) * f);

  return (
    <View>
      <Text style={{ color: C.muted, fontSize: 11, marginBottom: 4 }}>
        <Text style={{ color: C.text, fontWeight: '700' }}>{sel.date}</Text>
        {`  O ${fmtP(sel.o)}  H ${fmtP(sel.h)}  L ${fmtP(sel.l)}  `}
        <Text style={{ color: sel.c >= sel.o ? C.green : C.red, fontWeight: '700' }}>C {fmtP(sel.c)}</Text>
        {chg !== null ? `  ${chg > 0 ? '+' : ''}${chg.toFixed(2)}%` : ''}{`  Vol ${fmtVol(sel.v || 0)}`}
      </Text>
      <View {...handlers}>
        <Svg width={width} height={height}>
          {ticks.map((t, i) => (
            <React.Fragment key={`t${i}`}>
              <Line x1={padL} x2={padL + plotW} y1={y(t)} y2={y(t)} stroke={C.grid} strokeWidth={0.5} />
              <SvgText x={padL + plotW + 4} y={y(t) + 3} fill={C.muted} fontSize={9}>{t.toFixed(t > 1000 ? 0 : 1)}</SvgText>
            </React.Fragment>
          ))}
          {cloud && <Polygon points={cloud.points} fill={cloud.color} />}
          {candlePaths.map((p, k) => p.d ? <Path key={`cp${k}`} d={p.d} fill={p.fill || 'none'} stroke={p.stroke || 'none'} strokeWidth={0.8} /> : null)}
          {series.filter((s) => s.d && pts(s.d, x, y)).map((s, k) => <Polyline key={`s${k}`} points={pts(s.d, x, y)} fill="none" stroke={s.c} strokeWidth={1.1} strokeDasharray={s.dash} />)}
          {show.supertrend && dotPaths(I.st, n, x, y, (i) => I.stDir?.[i] > 0, 1.1).map((d, k) => d ? <Path key={`st${k}`} d={d} fill={k ? C.red : C.green} /> : null)}
          {show.sar && dotPaths(I.psar, n, x, y, (i) => I.psar[i] < bars[i].c, 1.3).map((d, k) => d ? <Path key={`ps${k}`} d={d} fill={k ? '#fb923c' : '#a3e635'} /> : null)}
          {spread(visLevels.filter((lv) => isFinite(lv.price)), y, 14, top + 7, top + priceH - 7).map((lv, k) => (
            <React.Fragment key={`lv${k}`}>
              <Line x1={padL} x2={padL + plotW} y1={y(lv.price)} y2={y(lv.price)} stroke={lv.color} strokeWidth={1} strokeDasharray={lv.dash || '5,3'} />
              <Line x1={padL + plotW} x2={padL + plotW + 3} y1={y(lv.price)} y2={lv.ly} stroke={lv.color} strokeWidth={1} />
              <Rect x={padL + plotW + 3} y={lv.ly - 6.5} width={padR - 4} height={13} fill={lv.color} rx={3} />
              <SvgText x={padL + plotW + 6} y={lv.ly + 3} fill="#0b1220" fontSize={8.5} fontWeight="bold">{`${lv.label} ${lv.price.toFixed(lv.price > 1000 ? 0 : 1)}`}</SvgText>
            </React.Fragment>
          ))}
          {idx !== null && (
            <>
              <Line x1={x(idx)} x2={x(idx)} y1={top} y2={vy0} stroke={C.text} strokeWidth={0.6} strokeDasharray="2,2" />
              <Line x1={padL} x2={padL + plotW} y1={y(sel.c)} y2={y(sel.c)} stroke={C.text} strokeWidth={0.5} strokeDasharray="2,2" />
            </>
          )}
          <SvgText x={padL} y={height - 3} fill={C.muted} fontSize={9}>{bars[0]?.date}</SvgText>
          <SvgText x={padL + plotW} y={height - 3} fill={C.muted} fontSize={9} textAnchor="end">{bars[n - 1]?.date}</SvgText>
        </Svg>
      </View>
      {idx !== null && <Text onPress={() => setIdx(null)} style={{ color: C.blue, fontSize: 11, textAlign: 'right' }}>clear crosshair ✕</Text>}
    </View>
  );
}

/** Intraday line with VWAP and labelled horizontal levels */
export function IntradayChart({ bars: rawBars, vwap: rawVwap, levels: rawLevels = [], width, height = 200 }) {
  const keep = (rawBars || []).map((b, i) => (Number.isFinite(b?.c) ? i : -1)).filter((i) => i >= 0);
  const bars = keep.map((i) => rawBars[i]), vwap = keep.map((i) => rawVwap?.[i]);
  const levels = rawLevels.filter((l) => Number.isFinite(l.price));
  const padL = 2, padR = 58, top = 6, bottom = 14;
  const plotW = width - padL - padR, h = height - top - bottom;
  const closes = bars.map((b) => b.c);
  const vals = closes.concat(vwap.filter(isFinite), levels.map((l) => l.price));
  const fin = vals.filter(Number.isFinite); const lo = fin.length ? Math.min(...fin) : 0, hi = fin.length ? Math.max(...fin) : 1;
  const x = (i) => padL + (i / Math.max(1, bars.length - 1)) * plotW;
  const y = (v) => top + ((hi - v) / (hi - lo || 1)) * h;
  const [idx, setIdx, handlers] = useCrosshair(bars.length, padL, plotW);
  if (bars.length < 2) return <Text style={{ color: C.muted, fontSize: 11 }}>No intraday data yet</Text>;
  const sel = idx !== null ? bars[idx] : bars[bars.length - 1];
  const t = Number.isFinite(sel.t) ? new Date(sel.t * 1000 + 19800000).toISOString().slice(11, 16) : '';
  return (
    <View>
      <Text style={{ color: C.muted, fontSize: 11, marginBottom: 4 }}>
        <Text style={{ color: C.text, fontWeight: '700' }}>{t} IST</Text>{`  ₹${fmtP(sel.c)}  ·  VWAP ₹${fmtP(vwap[idx ?? bars.length - 1])}`}
      </Text>
      <View {...handlers}>
        <Svg width={width} height={height}>
          {spread(levels, y, 14, top + 7, top + h - 7).map((lv, k) => (
            <React.Fragment key={k}>
              <Line x1={padL} x2={padL + plotW} y1={y(lv.price)} y2={y(lv.price)} stroke={lv.color} strokeWidth={1} strokeDasharray="5,3" />
              <Line x1={padL + plotW} x2={padL + plotW + 3} y1={y(lv.price)} y2={lv.ly} stroke={lv.color} strokeWidth={1} />
              <Rect x={padL + plotW + 3} y={lv.ly - 6.5} width={padR - 4} height={13} fill={lv.color} rx={3} />
              <SvgText x={padL + plotW + 6} y={lv.ly + 3} fill="#0b1220" fontSize={8.5} fontWeight="bold">{lv.label}</SvgText>
            </React.Fragment>
          ))}
          <Polyline points={pts(vwap, x, y)} fill="none" stroke={C.amber} strokeWidth={1.2} strokeDasharray="4,2" />
          <Polyline points={pts(closes, x, y)} fill="none" stroke={C.blue} strokeWidth={1.6} />
          {idx !== null && <Line x1={x(idx)} x2={x(idx)} y1={top} y2={top + h} stroke={C.text} strokeWidth={0.6} strokeDasharray="2,2" />}
        </Svg>
      </View>
    </View>
  );
}

const PALETTE = [C.text, C.blue, C.amber, C.purple, '#14b8a6', '#f472b6'];

/** Several % series on one chart (normalised performance) */
export function MultiLineChart({ series, width, height = 200 }) {
  const padL = 2, padR = 40, top = 6, bottom = 14;
  const plotW = width - padL - padR, h = height - top - bottom;
  const all = series.flatMap((s) => s.series.map((p) => p.v)).filter(Number.isFinite);
  const lo = Math.min(...all, 0), hi = Math.max(...all, 0);
  const len = Math.max(...series.map((s) => s.series.length));
  const x = (i) => padL + (i / Math.max(1, len - 1)) * plotW;
  const y = (v) => top + ((hi - v) / (hi - lo || 1)) * h;
  return (
    <View>
      <Svg width={width} height={height}>
        <Line x1={padL} x2={padL + plotW} y1={y(0)} y2={y(0)} stroke={C.muted} strokeWidth={0.6} strokeDasharray="3,3" />
        {[hi, lo].map((v, k) => <SvgText key={k} x={padL + plotW + 4} y={y(v) + 4} fill={C.muted} fontSize={9}>{`${v > 0 ? '+' : ''}${v.toFixed(0)}%`}</SvgText>)}
        {series.map((s, k) => (
          <Polyline key={k} points={pts(s.series.map((p) => p.v), (i) => x(i + len - s.series.length), y)} fill="none" stroke={PALETTE[k % PALETTE.length]} strokeWidth={k === 0 ? 2.2 : 1.3} />
        ))}
      </Svg>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4 }}>
        {series.map((s, k) => {
          const last = s.series[s.series.length - 1]?.v ?? 0;
          return <Text key={k} style={{ color: PALETTE[k % PALETTE.length], fontSize: 11 }}>━ {s.name} {last > 0 ? '+' : ''}{last.toFixed(1)}%</Text>;
        })}
      </View>
    </View>
  );
}

/** Horizontal bars in [-1, 1] (e.g. correlations) */
export function HBars({ rows, width, max = 1 }) {
  const labelW = 120, valW = 40, barW = width - labelW - valW;
  const rowH = 22;
  const zero = labelW + barW / 2;
  return (
    <Svg width={width} height={rows.length * rowH + 4}>
      <Line x1={zero} x2={zero} y1={0} y2={rows.length * rowH} stroke={C.muted} strokeWidth={0.6} />
      {rows.map((r, i) => {
        const w = (Math.min(Math.abs(r.value), max) / max) * (barW / 2);
        const yy = i * rowH + 4;
        return (
          <React.Fragment key={i}>
            <SvgText x={0} y={yy + 11} fill={C.text} fontSize={10.5}>{r.label}</SvgText>
            <Rect x={r.value >= 0 ? zero : zero - w} y={yy} width={w} height={14} rx={3} fill={r.color || (r.value >= 0 ? C.green : C.red)} />
            <SvgText x={width} y={yy + 11} fill={C.text} fontSize={10.5} textAnchor="end">{r.text ?? r.value.toFixed(2)}</SvgText>
          </React.Fragment>
        );
      })}
    </Svg>
  );
}
