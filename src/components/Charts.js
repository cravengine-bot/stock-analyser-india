import React from 'react';
import { Text, View } from 'react-native';
import Svg, { Line, Path, Polyline, Rect, Text as SvgText } from './SafeSvg';
import { C } from '../theme';

const toPts = (vals, x, y) => (vals || []).map((v, i) => { if (!Number.isFinite(v)) return null; const a = x(i), b = y(v); return Number.isFinite(a) && Number.isFinite(b) ? `${a},${b}` : null; }).filter(Boolean).join(' ');

export function CandleChart({ bars, overlays = [], levels = [], width, height = 260 }) {
  const pad = { l: 4, r: 52, t: 8, b: 16 };
  const vals = bars.flatMap((b) => [b.h, b.l]).concat(overlays.flatMap((o) => o.data.filter(isFinite)));
  const fin = vals.filter(Number.isFinite); const lo = fin.length ? Math.min(...fin) : 0, hi = fin.length ? Math.max(...fin) : 1;
  const w = width - pad.l - pad.r, h = height - pad.t - pad.b;
  const step = w / bars.length;
  const x = (i) => pad.l + i * step + step / 2;
  const y = (v) => pad.t + ((hi - v) / (hi - lo || 1)) * h;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + (hi - lo) * f);
  const cw = Math.max(1, step * 0.65);
  return (
    <Svg width={width} height={height}>
      {ticks.map((t, i) => (
        <React.Fragment key={i}>
          <Line x1={pad.l} x2={pad.l + w} y1={y(t)} y2={y(t)} stroke={C.grid} strokeWidth={0.5} />
          <SvgText x={width - pad.r + 4} y={y(t) + 3} fill={C.muted} fontSize={9}>{t.toFixed(t > 1000 ? 0 : 1)}</SvgText>
        </React.Fragment>
      ))}
      {levels.filter((lv) => lv.price > lo && lv.price < hi).map((lv, i) => (
        <Line key={`lv${i}`} x1={pad.l} x2={pad.l + w} y1={y(lv.price)} y2={y(lv.price)} stroke={lv.color} strokeWidth={0.8} strokeDasharray="4,3" />
      ))}
      {bars.map((b, i) => {
        const up = b.c >= b.o, col = up ? C.green : C.red;
        return (
          <React.Fragment key={i}>
            <Line x1={x(i)} x2={x(i)} y1={y(b.h)} y2={y(b.l)} stroke={col} strokeWidth={0.8} />
            <Rect x={x(i) - cw / 2} y={y(Math.max(b.o, b.c))} width={cw} height={Math.max(0.8, Math.abs(y(b.o) - y(b.c)))} fill={col} />
          </React.Fragment>
        );
      })}
      {overlays.map((o, i) => (
        <Polyline key={`o${i}`} points={toPts(o.data, x, y)} fill="none" stroke={o.color} strokeWidth={1.2} />
      ))}
      <SvgText x={pad.l} y={height - 3} fill={C.muted} fontSize={9}>{bars[0]?.date}</SvgText>
      <SvgText x={pad.l + w} y={height - 3} fill={C.muted} fontSize={9} textAnchor="end">{bars[bars.length - 1]?.date}</SvgText>
    </Svg>
  );
}

export function LineChart({ data, width, height = 90, color = C.blue, bands = [], min, max, bars = false }) {
  const pad = { l: 4, r: 30, t: 6, b: 6 };
  const f = (data || []).filter(isFinite);
  if (!f.length) return <View style={{ height }}><Text style={{ color: C.muted, fontSize: 11 }}>Not enough data</Text></View>;
  const lo = min ?? Math.min(...f, ...bands.map((b) => b.v)), hi = max ?? Math.max(...f, ...bands.map((b) => b.v));
  const w = width - pad.l - pad.r, h = height - pad.t - pad.b;
  const x = (i) => pad.l + (i / Math.max(1, data.length - 1)) * w;
  const y = (v) => pad.t + ((hi - v) / (hi - lo || 1)) * h;
  return (
    <Svg width={width} height={height}>
      {bands.map((b, i) => (
        <React.Fragment key={i}>
          <Line x1={pad.l} x2={pad.l + w} y1={y(b.v)} y2={y(b.v)} stroke={b.color} strokeWidth={0.8} strokeDasharray="3,3" />
          <SvgText x={pad.l + w + 3} y={y(b.v) + 3} fill={b.color} fontSize={9}>{b.label ?? b.v}</SvgText>
        </React.Fragment>
      ))}
      {bars
        ? (() => {
            // one path per colour instead of hundreds of rectangles (faster and stable on long periods)
            let up = '', dn = '';
            const bw = Math.max(1, (w / data.length) * 0.7);
            data.forEach((v, i) => {
              if (!isFinite(v)) return;
              const seg = `M${(x(i) - bw / 2).toFixed(1)} ${y(0).toFixed(1)}h${bw.toFixed(1)}V${y(v).toFixed(1)}h${(-bw).toFixed(1)}Z`;
              if (v >= 0) up += seg; else dn += seg;
            });
            return <>{up ? <Path d={up} fill={C.green} /> : null}{dn ? <Path d={dn} fill={C.red} /> : null}</>;
          })()
        : (() => { const pts = toPts(data, x, y); return pts.includes(' ') ? <Polyline points={pts} fill="none" stroke={color} strokeWidth={1.4} /> : null; })()}
    </Svg>
  );
}

// Horizontal low→high bars for each range estimator
export function RangeBars({ rows, anchor, width }) {
  const all = rows.flatMap((r) => [r.low, r.high]).concat(anchor);
  const fin = all.filter(Number.isFinite); const lo = fin.length ? Math.min(...fin) : 0, hi = fin.length ? Math.max(...fin) : 1;
  const labelW = 0, pad = 50, w = width - pad * 2;
  const x = (v) => pad + ((v - lo) / (hi - lo || 1)) * w;
  const rowH = 30;
  return (
    <Svg width={width} height={rows.length * rowH + 10}>
      <Line x1={x(anchor)} x2={x(anchor)} y1={0} y2={rows.length * rowH + 4} stroke={C.muted} strokeDasharray="3,3" />
      {rows.map((r, i) => {
        const yy = i * rowH + 18;
        return (
          <React.Fragment key={i}>
            <SvgText x={labelW + pad} y={yy - 8} fill={r.bold ? C.text : C.muted} fontSize={10} fontWeight={r.bold ? 'bold' : 'normal'}>{r.name}</SvgText>
            <Line x1={x(r.low)} x2={x(r.high)} y1={yy} y2={yy} stroke={r.bold ? C.blue : '#60a5fa88'} strokeWidth={r.bold ? 7 : 5} strokeLinecap="round" />
            <SvgText x={x(r.low) - 4} y={yy + 4} fill={C.red} fontSize={9} textAnchor="end">{r.low.toFixed(1)}</SvgText>
            <SvgText x={x(r.high) + 4} y={yy + 4} fill={C.green} fontSize={9}>{r.high.toFixed(1)}</SvgText>
          </React.Fragment>
        );
      })}
    </Svg>
  );
}

export function ScoreBar({ label, value }) {
  const col = value > 15 ? C.green : value < -15 ? C.red : C.muted;
  const pct = (value + 100) / 2;
  return (
    <View style={{ marginVertical: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: C.text, fontSize: 13 }}>{label}</Text>
        <Text style={{ color: col, fontWeight: '700', fontSize: 13 }}>{value > 0 ? '+' : ''}{value.toFixed(0)}</Text>
      </View>
      <View style={{ height: 8, backgroundColor: C.grid, borderRadius: 4, marginTop: 4 }}>
        <View style={{ position: 'absolute', left: '50%', width: 1, height: 8, backgroundColor: C.muted }} />
        <View style={{ position: 'absolute', left: `${Math.min(pct, 50)}%`, width: `${Math.abs(pct - 50)}%`, height: 8, backgroundColor: col, borderRadius: 4 }} />
      </View>
    </View>
  );
}
