// Small, smooth animations built on React Native's Animated API (runs on the native thread).
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, PanResponder, Pressable, Text, View } from 'react-native';
import { C } from '../theme';
import { APP_NAME, APP_TAGLINE, ChartLine, Logo } from './Logo';
import { Icon } from './Icons';
import * as Haptic from '../haptics';

/** Screen transition: fades in and slides from the given side whenever `k` changes */
export function Screen({ k, from = 'up', children, style }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    v.setValue(0);
    Animated.timing(v, { toValue: 1, duration: from === 'home' ? 360 : from === 'right' ? 280 : 240, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [k]);
  if (from === 'home') {
    const st = [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-40, 0] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }];
    return <Animated.View style={[{ flex: 1, opacity: v, transform: st }, style]}>{children}</Animated.View>;
  }
  const tr = from === 'right' ? { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [60, 0] }) }
    : from === 'left' ? { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-60, 0] }) }
      : { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) };
  const zoom = { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.985, 1] }) };
  return <Animated.View style={[{ flex: 1, opacity: v, transform: [tr, zoom] }, style]}>{children}</Animated.View>;
}

/** Item that fades and rises into place, staggered by its index in a list */
export function Appear({ index = 0, children, style }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: 280, delay: Math.min(index, 8) * 45, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, []);
  return <Animated.View style={[{ opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }, style]}>{children}</Animated.View>;
}

/** Pressable that gently shrinks while pressed */
export function PressScale({ children, style, scaleTo = 0.97, ...props }) {
  const s = useRef(new Animated.Value(1)).current;
  const to = (v) => Animated.spring(s, { toValue: v, speed: 40, bounciness: 4, useNativeDriver: true }).start();
  return (
    <Pressable {...props} onPress={props.onPress && ((e) => { Haptic.press(); props.onPress(e); })} onPressIn={(e) => { to(scaleTo); props.onPressIn?.(e); }} onPressOut={(e) => { to(1); props.onPressOut?.(e); }}>
      <Animated.View style={[style, { transform: [{ scale: s }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

/** Gentle pulsing (for loading states) */
export function Pulse({ children, style }) {
  const v = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 700, useNativeDriver: true }),
      Animated.timing(v, { toValue: 0.5, duration: 700, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, []);
  return <Animated.View style={[style, { opacity: v, transform: [{ scale: v.interpolate({ inputRange: [0.5, 1], outputRange: [0.96, 1.04] }) }] }]}>{children}</Animated.View>;
}

/** Bottom-bar tab icon that pops when selected */
export function TabPop({ on, children }) {
  const s = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => { Animated.spring(s, { toValue: on ? 1 : 0, speed: 18, bounciness: 10, useNativeDriver: true }).start(); }, [on]);
  return <Animated.View style={{ alignItems: 'center', transform: [{ scale: s.interpolate({ inputRange: [0, 1], outputRange: [1, 1.1] }) }, { translateY: s.interpolate({ inputRange: [0, 1], outputRange: [0, -1] }) }] }}>{children}</Animated.View>;
}

/** Opening splash: the logo springs in, the name and tagline rise up, and a light bar sweeps underneath */
export function Splash() {
  const pop = useRef(new Animated.Value(0)).current, rise = useRef(new Animated.Value(0)).current, line = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.sequence([
      Animated.spring(pop, { toValue: 1, speed: 9, bounciness: 12, useNativeDriver: true }),
      Animated.timing(rise, { toValue: 1, duration: 650, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]).start();
    Animated.loop(Animated.timing(line, { toValue: 1, duration: 1000, easing: Easing.inOut(Easing.quad), useNativeDriver: true })).start();
  }, []);
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ position: 'absolute', width: 260, height: 260, borderRadius: 130, backgroundColor: C.blue, opacity: pop.interpolate({ inputRange: [0, 1], outputRange: [0, 0.08] }), transform: [{ scale: pop }] }} />
      <Animated.View style={{ opacity: pop, transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }, { rotate: pop.interpolate({ inputRange: [0, 1], outputRange: ['-20deg', '0deg'] }) }] }}>
        <Logo size={88} />
      </Animated.View>
      <View style={{ width: 200, height: 46, marginTop: 14, overflow: 'hidden' }}>
        <Animated.View style={{ width: 200, height: 46, transform: [{ translateX: rise.interpolate({ inputRange: [0, 1], outputRange: [-200, 0] }) }] }}>
          <ChartLine />
        </Animated.View>
      </View>
      <Animated.View style={{ alignItems: 'center', opacity: rise, transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }] }}>
        <Text style={{ color: C.text, fontSize: 34, fontWeight: '800', marginTop: 18, letterSpacing: -1 }}>{APP_NAME}</Text>
        <Text style={{ color: C.muted, fontSize: 13, marginTop: 2, letterSpacing: 0.4 }}>{APP_TAGLINE}</Text>
        <View style={{ width: 120, height: 3, borderRadius: 2, backgroundColor: C.card2, marginTop: 22, overflow: 'hidden' }}>
          <Animated.View style={{ width: 44, height: 3, borderRadius: 2, backgroundColor: C.green, transform: [{ translateX: line.interpolate({ inputRange: [0, 1], outputRange: [-44, 120] }) }] }} />
        </View>
      </Animated.View>
    </View>
  );
}

/** Skeleton cards shown while a page loads: they look like the real cards (title, lines, a chip) with a soft
 *  diagonal shine sweeping across, and fade in one after another */
export function Shimmer({ rows = 4, height = 64 }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(v, { toValue: 1, duration: 1300, easing: Easing.inOut(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, []);
  const shine = { position: 'absolute', top: -40, bottom: -40, width: 90, backgroundColor: C.text, opacity: 0.06,
    transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-160, 460] }) }, { rotate: '18deg' }] };
  const bar = (w, h = 10, mt = 0) => <View style={{ width: w, height: h, borderRadius: h / 2, backgroundColor: C.card2, marginTop: mt }} />;
  return (
    <View style={{ gap: 12, marginTop: 12 }}>
      {Array.from({ length: rows }, (_, i) => (
        <Appear key={i} index={i}>
          <View style={{ minHeight: Math.max(height, 76), borderRadius: 20, backgroundColor: C.card, borderWidth: 1, borderColor: C.grid, overflow: 'hidden', padding: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: C.card2 }} />
              <View style={{ flex: 1 }}>{bar('55%', 12)}{bar('35%', 9, 8)}</View>
              {bar(54, 22)}
            </View>
            {height > 70 && bar('80%', 9, 14)}
            <Animated.View pointerEvents="none" style={shine} />
          </View>
        </Appear>
      ))}
    </View>
  );
}

/** Friendly empty / error state: an icon in a soft circle, a title, a line of help and an optional button */
export function EmptyState({ icon = 'info', title, text, action, onAction, tone: t = 'accent' }) {
  const col = t === 'error' ? C.red : t === 'ok' ? C.green : C.blue;
  return (
    <Appear>
      <View style={{ alignItems: 'center', paddingVertical: 26, paddingHorizontal: 20, marginTop: 10, borderRadius: 24, backgroundColor: C.card, borderWidth: 1, borderColor: C.grid }}>
        <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: col + '1f', alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: col + '2e', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={icon} color={col} size={26} sw={2} />
          </View>
        </View>
        {!!title && <Text style={{ color: C.text, fontSize: 17, fontWeight: '800', marginTop: 14, textAlign: 'center' }}>{title}</Text>}
        {!!text && <Text style={{ color: C.muted, fontSize: 13, marginTop: 6, textAlign: 'center', lineHeight: 19 }}>{text}</Text>}
        {!!action && (
          <PressScale onPress={onAction} style={{ marginTop: 16, backgroundColor: col, borderRadius: 999, paddingHorizontal: 20, paddingVertical: 10 }}>
            <Text style={{ color: col === C.blue ? C.onAccent : '#fff', fontWeight: '800' }}>{action}</Text>
          </PressScale>
        )}
      </View>
    </Appear>
  );
}

/** Confetti burst that rains over the screen for ~2 seconds (for a paper trade that hits its target) */
const CONFETTI_COLORS = ['#ffa23e', '#2fd39a', '#fbbf24', '#f87171', '#c084fc', '#38bdf8'];
export function Confetti({ burst, width = 400, height = 800 }) {
  const [pieces, setPieces] = React.useState([]);
  useEffect(() => {
    if (!burst) return;
    const P = Array.from({ length: 36 }, (_, i) => ({
      k: `${burst}-${i}`, x: Math.random() * width, drift: (Math.random() - 0.5) * 120, size: 6 + Math.random() * 6,
      col: CONFETTI_COLORS[i % CONFETTI_COLORS.length], v: new Animated.Value(0), spin: Math.random() > 0.5 ? 1 : -1,
    }));
    setPieces(P);
    Haptic.success();
    Animated.stagger(25, P.map((p) => Animated.timing(p.v, { toValue: 1, duration: 1600 + Math.random() * 600, easing: Easing.out(Easing.quad), useNativeDriver: true }))).start(() => setPieces([]));
  }, [burst]);
  if (!pieces.length) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 50 }}>
      {pieces.map((p) => (
        <Animated.View key={p.k} style={{ position: 'absolute', left: p.x, top: -20, width: p.size, height: p.size * 1.6, borderRadius: 2, backgroundColor: p.col,
          opacity: p.v.interpolate({ inputRange: [0, 0.8, 1], outputRange: [1, 1, 0] }),
          transform: [{ translateY: p.v.interpolate({ inputRange: [0, 1], outputRange: [0, height] }) }, { translateX: p.v.interpolate({ inputRange: [0, 1], outputRange: [0, p.drift] }) },
            { rotate: p.v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${p.spin * 540}deg`] }) }] }} />
      ))}
    </View>
  );
}

/** Swipe between a set of views (finger-following slide, vertical scroll locked while swiping) */
export function useSwipeTabs(tabs, cur, setCur, width, { skip } = {}) {
  const slide = useRef(new Animated.Value(0)).current;
  const [lockY, setLockY] = React.useState(false);
  const now = useRef(cur); now.current = cur;
  const busy = useRef(false);
  const horiz = (g) => Math.abs(g.dx) > 14 && Math.abs(g.dx) > Math.abs(g.dy) * 1.8;
  const pan = React.useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => !skip?.(now.current) && !busy.current && horiz(g),
    onMoveShouldSetPanResponder: (_, g) => !busy.current && horiz(g),
    onPanResponderGrant: () => setLockY(true),
    onPanResponderMove: (_, g) => { const i = tabs.indexOf(now.current), edge = (g.dx > 0 && i === 0) || (g.dx < 0 && i === tabs.length - 1); slide.setValue(edge ? g.dx * 0.25 : g.dx); },
    onPanResponderRelease: (_, g) => {
      const i = tabs.indexOf(now.current), d = g.dx < 0 ? 1 : -1, n = tabs[i + d];
      if (!(n && (Math.abs(g.dx) > width * 0.3 || Math.abs(g.vx) > 0.6))) { Animated.spring(slide, { toValue: 0, speed: 20, bounciness: 6, useNativeDriver: true }).start(() => setLockY(false)); return; }
      busy.current = true;
      Animated.timing(slide, { toValue: -d * width, duration: 160, easing: Easing.in(Easing.quad), useNativeDriver: true }).start(() => {
        setCur(n); slide.setValue(d * width);
        Animated.spring(slide, { toValue: 0, speed: 16, bounciness: 4, useNativeDriver: true }).start(() => { busy.current = false; setLockY(false); });
      });
    },
    onPanResponderTerminate: () => Animated.spring(slide, { toValue: 0, useNativeDriver: true }).start(() => setLockY(false)),
    onPanResponderTerminationRequest: () => false,
  }), [tabs.join(), width]);
  const prev = useRef(cur);
  useEffect(() => {
    const a = tabs.indexOf(prev.current), b = tabs.indexOf(cur); prev.current = cur;
    if (busy.current || a < 0 || b < 0 || a === b) return;
    slide.setValue((b > a ? 1 : -1) * width * 0.6);
    Animated.spring(slide, { toValue: 0, speed: 16, bounciness: 4, useNativeDriver: true }).start();
  }, [cur]);
  const style = { flex: 1, transform: [{ translateX: slide }], opacity: slide.interpolate({ inputRange: [-width, 0, width], outputRange: [0.4, 1, 0.4], extrapolate: 'clamp' }) };
  return { panHandlers: pan.panHandlers, style, lockY };
}

/** Text that briefly glows green or red when the number it shows goes up or down */
export function PricePulse({ value, children, style }) {
  const v = useRef(new Animated.Value(0)).current, prev = useRef(value), [col, setCol] = React.useState(C.green);
  useEffect(() => {
    if (Number.isFinite(prev.current) && Number.isFinite(value) && value !== prev.current) {
      setCol(value > prev.current ? C.green : C.red);
      v.setValue(1);
      Animated.timing(v, { toValue: 0, duration: 900, useNativeDriver: false }).start();
    }
    prev.current = value;
  }, [value]);
  const bg = v.interpolate({ inputRange: [0, 1], outputRange: ['rgba(0,0,0,0)', col + '44'] });
  return <Animated.View style={[{ borderRadius: 6, paddingHorizontal: 4, backgroundColor: bg }, style]}>{children}</Animated.View>;
}

/** Reload button: a soft tinted tile with a refresh icon. Spins while syncing, then flips to a green tick */
export function ReloadButton({ onPress }) {
  const spin = useRef(new Animated.Value(0)).current, pop = useRef(new Animated.Value(1)).current, press = useRef(new Animated.Value(1)).current;
  const [state, setState] = React.useState('idle');
  const go = async () => {
    if (state === 'busy') return;
    setState('busy');
    spin.setValue(0);
    const loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 700, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    try { await onPress?.(); } catch {}
    loop.stop();
    setState('done');
    Haptic.success();
    pop.setValue(0.4);
    Animated.spring(pop, { toValue: 1, speed: 18, bounciness: 14, useNativeDriver: true }).start();
    setTimeout(() => setState('idle'), 1400);
  };
  const to = (v) => Animated.spring(press, { toValue: v, speed: 40, bounciness: 6, useNativeDriver: true }).start();
  const done = state === 'done', tint = done ? C.green : C.blue;
  return (
    <Pressable onPress={go} onPressIn={() => to(0.88)} onPressOut={() => to(1)} hitSlop={10} accessibilityLabel="Reload">
      <Animated.View style={{ width: 40, height: 40, borderRadius: 14, backgroundColor: tint + '22', borderWidth: 1, borderColor: tint + '55',
        alignItems: 'center', justifyContent: 'center', transform: [{ scale: press }] }}>
        {done
          ? <Animated.View style={{ transform: [{ scale: pop }] }}><Icon name="check" color={C.green} size={20} sw={2.6} /></Animated.View>
          : <Animated.View style={{ transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}><Icon name="refresh" color={C.blue} size={20} sw={2.2} /></Animated.View>}
      </Animated.View>
    </Pressable>
  );
}
