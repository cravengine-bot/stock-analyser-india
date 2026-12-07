// Small UI pieces: sparklines, the long-press action sheet and the first-run welcome screens.
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, PanResponder, Pressable, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Polyline } from './SafeSvg';
import { fetchDaily } from '../engine/data';
import { useStored } from '../store';
import { C } from '../theme';
import { Icon } from './Icons';
import { Logo } from './Logo';
import { PressScale } from './Motion';

// ------------------------------------------------------------- sparklines (last ~1 month of closes)
const sparkCache = {};
export function useSparks(symbols) {
  const [, bump] = useState(0);
  const key = symbols.join();
  useEffect(() => {
    let live = true;
    symbols.filter((s) => !sparkCache[s]).forEach((s) => {
      sparkCache[s] = 'loading';
      fetchDaily(s, '1mo').then((d) => { sparkCache[s] = d.bars.map((b) => b.c).filter(Number.isFinite); })
        .catch(() => { sparkCache[s] = []; })
        .finally(() => live && bump((n) => n + 1));
    });
    return () => { live = false; };
  }, [key]);
  return (s) => (Array.isArray(sparkCache[s]) ? sparkCache[s] : null);
}

/** Tiny line chart; green if the period ended higher, red if lower. Draws nothing for fewer than 3 points. */
export function Sparkline({ data, width = 64, height = 26 }) {
  if (!data || data.length < 3) return <View style={{ width, height }} />;
  const lo = Math.min(...data), hi = Math.max(...data), r = hi - lo || 1;
  const pts = data.map((v, i) => `${((i / (data.length - 1)) * (width - 2) + 1).toFixed(1)},${(height - 2 - ((v - lo) / r) * (height - 4)).toFixed(1)}`).join(' ');
  const col = data[data.length - 1] >= data[0] ? C.green : C.red;
  return (
    <Svg width={width} height={height}>
      <Polyline points={pts} stroke={col} strokeWidth={1.8} fill="none" strokeLinejoin="round" strokeLinecap="round" />
    </Svg>
  );
}

// ------------------------------------------------------------- long-press action sheet
/** Bottom sheet that slides up with a list of actions: [{ icon, label, onPress, danger }] */
export function ActionSheet({ open, title, sub, actions = [], onClose }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => { if (open) { v.setValue(0); Animated.spring(v, { toValue: 1, speed: 14, bounciness: 5, useNativeDriver: true }).start(); } }, [open]);
  return (
    <Modal visible={!!open} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }} onPress={onClose} />
      <Animated.View style={{ backgroundColor: C.bar, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 18, paddingBottom: 34, borderTopWidth: 1, borderColor: C.grid,
        transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [320, 0] }) }] }}>
        <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: C.grid, marginBottom: 14 }} />
        {!!title && <Text style={{ color: C.text, fontSize: 18, fontWeight: '800' }}>{title}</Text>}
        {!!sub && <Text style={{ color: C.muted, fontSize: 12, marginTop: 2 }} numberOfLines={1}>{sub}</Text>}
        <View style={{ marginTop: 12, gap: 8 }}>
          {actions.filter(Boolean).map((a) => (
            <PressScale key={a.label} onPress={() => { onClose(); setTimeout(() => a.onPress?.(), 180); }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, backgroundColor: C.card }}>
              <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: (a.danger ? C.red : C.blue) + '1f', alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={a.icon} color={a.danger ? C.red : C.blue} size={19} />
              </View>
              <Text style={{ color: a.danger ? C.red : C.text, fontWeight: '700', fontSize: 15 }}>{a.label}</Text>
            </PressScale>
          ))}
        </View>
      </Animated.View>
    </Modal>
  );
}

// ------------------------------------------------------------- welcome screens (shown once)
const SLIDES = [
  { icon: 'logo', title: 'Welcome to Arth', text: 'Smart, rules-based insights on Indian stocks: expected ranges, setups and plans, built from NSE official data. For learning, not investment advice.' },
  { icon: 'setups', title: 'Scores that mean something', text: 'Every setup gets a quality score. 70–100 is Strong, 55–69 Moderate, below 55 means no trade. Long-press a setup to see why it was picked.' },
  { icon: 'bell', title: 'Track and practise', text: 'Star stocks for your watchlist, set price alerts, and practise with a ₹10 lakh paper trading account before risking real money.' },
];
export function Welcome() {
  const [done, setDone] = useStored('welcomeDone', null); // read from storage within ~400 ms; shown only if never finished
  const [checked, setChecked] = useState(false);
  const [i, setI] = useState(0);
  const { width } = useWindowDimensions();
  const v = useRef(new Animated.Value(1)).current;
  useEffect(() => { const t = setTimeout(() => setChecked(true), 700); return () => clearTimeout(t); }, []);
  if (!checked || done) return null;
  const go = (n) => {
    if (n >= SLIDES.length) { setDone(true); return; }
    Animated.timing(v, { toValue: 0, duration: 140, useNativeDriver: true }).start(() => {
      setI(n); Animated.timing(v, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    });
  };
  const s = SLIDES[i];
  return (
    <Modal visible transparent={false} animationType="fade" onRequestClose={() => setDone(true)}>
      <View style={{ flex: 1, backgroundColor: C.bg, padding: 28, justifyContent: 'center' }}>
        <Pressable onPress={() => setDone(true)} style={{ position: 'absolute', top: 48, right: 24 }}><Text style={{ color: C.muted, fontWeight: '700' }}>Skip</Text></Pressable>
        <Animated.View style={{ alignItems: 'center', opacity: v, transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [width * 0.15, 0] }) }] }}>
          <View style={{ width: 132, height: 132, borderRadius: 66, backgroundColor: C.blue + '1f', alignItems: 'center', justifyContent: 'center' }}>
            {s.icon === 'logo' ? <Logo size={84} /> : <Icon name={s.icon} color={C.blue} size={56} sw={1.6} />}
          </View>
          <Text style={{ color: C.text, fontSize: 28, fontWeight: '800', letterSpacing: -0.8, marginTop: 28, textAlign: 'center' }}>{s.title}</Text>
          <Text style={{ color: C.muted, fontSize: 15, lineHeight: 22, marginTop: 12, textAlign: 'center' }}>{s.text}</Text>
        </Animated.View>
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 36 }}>
          {SLIDES.map((_, k) => <View key={k} style={{ width: k === i ? 22 : 7, height: 7, borderRadius: 4, backgroundColor: k === i ? C.blue : C.grid }} />)}
        </View>
        <PressScale onPress={() => go(i + 1)} style={{ marginTop: 28, backgroundColor: C.blue, borderRadius: 999, paddingVertical: 15, alignItems: 'center' }}>
          <Text style={{ color: C.onAccent, fontWeight: '800', fontSize: 16 }}>{i === SLIDES.length - 1 ? 'Get started' : 'Next'}</Text>
        </PressScale>
      </View>
    </Modal>
  );
}

// ------------------------------------------------------------- pull-up stock card
/** Card that slides up from the bottom with a stock's price, day range and a month sparkline.
 *  Drag it up (or tap the button) for the full analysis; drag down or tap outside to close. */
export function StockPeek({ item, onClose, onOpen }) {
  const { height, width } = useWindowDimensions();
  const y = useRef(new Animated.Value(height)).current;
  const spark = useSparks(item ? [item.symbol] : []);
  useEffect(() => { if (item) { y.setValue(height); Animated.spring(y, { toValue: 0, speed: 14, bounciness: 4, useNativeDriver: true }).start(); } }, [item]);
  const pan = React.useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 8 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderMove: (_, g) => y.setValue(g.dy > 0 ? g.dy : g.dy * 0.5),
    onPanResponderRelease: (_, g) => {
      if (g.dy < -70 || g.vy < -0.8) { Animated.timing(y, { toValue: -height * 0.3, duration: 160, useNativeDriver: true }).start(() => onOpen(item)); return; }
      if (g.dy > 110 || g.vy > 0.8) { Animated.timing(y, { toValue: height, duration: 180, useNativeDriver: true }).start(onClose); return; }
      Animated.spring(y, { toValue: 0, useNativeDriver: true }).start();
    },
  }), [item]);
  if (!item) return null;
  const q = item.q || {}, chg = q.changePct, col = chg >= 0 ? C.green : C.red;
  const sym = item.symbol.replace(/\.(NS|BO)$/, '');
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }} onPress={onClose} />
      <Animated.View {...pan.panHandlers} style={{ backgroundColor: C.bar, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: 34, borderTopWidth: 1, borderColor: C.grid, transform: [{ translateY: y }] }}>
        <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: C.grid, marginBottom: 6 }} />
        <Text style={{ color: C.muted, fontSize: 11, textAlign: 'center', marginBottom: 12 }}>Drag up for full analysis</Text>
        <Text style={{ color: C.text, fontSize: 22, fontWeight: '800' }}>{sym}</Text>
        {!!item.name && <Text style={{ color: C.muted, fontSize: 12 }} numberOfLines={1}>{item.name}</Text>}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 }}>
          <Text style={{ color: C.text, fontSize: 32, fontWeight: '800', letterSpacing: -1 }}>{Number.isFinite(q.price) ? `₹${q.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '…'}</Text>
          {Number.isFinite(chg) && <View style={{ backgroundColor: col + '26', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}><Text style={{ color: col, fontWeight: '800' }}>{chg >= 0 ? '▲' : '▼'} {chg.toFixed(2)}%</Text></View>}
        </View>
        {Number.isFinite(q.low) && Number.isFinite(q.high) && <Text style={{ color: C.muted, fontSize: 12, marginTop: 4 }}>Today's range ₹{q.low.toFixed(2)} – ₹{q.high.toFixed(2)}</Text>}
        <View style={{ marginTop: 14, backgroundColor: C.card, borderRadius: 18, padding: 12 }}>
          <Text style={{ color: C.muted, fontSize: 11, marginBottom: 6 }}>Last 1 month</Text>
          <Sparkline data={spark(item.symbol)} width={Math.min(320, width - 64)} height={70} />
        </View>
        <PressScale onPress={() => onOpen(item)} style={{ marginTop: 16, backgroundColor: C.blue, borderRadius: 999, paddingVertical: 14, alignItems: 'center' }}>
          <Text style={{ color: C.onAccent, fontWeight: '800', fontSize: 15 }}>Open full analysis</Text>
        </PressScale>
      </Animated.View>
    </Modal>
  );
}
