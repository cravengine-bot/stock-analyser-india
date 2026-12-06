// Small, smooth animations built on React Native's Animated API (runs on the native thread).
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, Text, View } from 'react-native';
import { C } from '../theme';
import { APP_NAME, APP_TAGLINE, Logo } from './Logo';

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
    <Pressable {...props} onPressIn={(e) => { to(scaleTo); props.onPressIn?.(e); }} onPressOut={(e) => { to(1); props.onPressOut?.(e); }}>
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
  return <Animated.View style={{ alignItems: 'center', transform: [{ scale: s.interpolate({ inputRange: [0, 1], outputRange: [1, 1.15] }) }, { translateY: s.interpolate({ inputRange: [0, 1], outputRange: [0, -2] }) }] }}>{children}</Animated.View>;
}

/** Opening splash: the logo springs in, the name and tagline rise up, and a light bar sweeps underneath */
export function Splash() {
  const pop = useRef(new Animated.Value(0)).current, rise = useRef(new Animated.Value(0)).current, line = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.sequence([
      Animated.spring(pop, { toValue: 1, speed: 9, bounciness: 12, useNativeDriver: true }),
      Animated.timing(rise, { toValue: 1, duration: 380, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]).start();
    Animated.loop(Animated.timing(line, { toValue: 1, duration: 1000, easing: Easing.inOut(Easing.quad), useNativeDriver: true })).start();
  }, []);
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ position: 'absolute', width: 260, height: 260, borderRadius: 130, backgroundColor: C.blue, opacity: pop.interpolate({ inputRange: [0, 1], outputRange: [0, 0.08] }), transform: [{ scale: pop }] }} />
      <Animated.View style={{ opacity: pop, transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }, { rotate: pop.interpolate({ inputRange: [0, 1], outputRange: ['-20deg', '0deg'] }) }] }}>
        <Logo size={88} />
      </Animated.View>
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

/** Shimmering placeholder blocks shown while a page's data loads */
export function Shimmer({ rows = 4, height = 64 }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(v, { toValue: 1, duration: 1200, easing: Easing.inOut(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, []);
  return (
    <View style={{ gap: 10, marginTop: 10 }}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={{ height, borderRadius: 14, backgroundColor: C.card, overflow: 'hidden' }}>
          <Animated.View style={{ position: 'absolute', top: 0, bottom: 0, width: 120, backgroundColor: C.card2, opacity: 0.7,
            transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-120, 420] }) }] }} />
        </View>
      ))}
    </View>
  );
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

/** Reload button: spins while syncing, then shows a ✓ for a moment */
export function ReloadButton({ onPress }) {
  const spin = useRef(new Animated.Value(0)).current, pop = useRef(new Animated.Value(1)).current;
  const [state, setState] = React.useState('idle');
  const go = async () => {
    if (state === 'busy') return;
    setState('busy');
    spin.setValue(0);
    const loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 800, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    try { await onPress?.(); } catch {}
    loop.stop();
    setState('done');
    pop.setValue(0.6);
    Animated.spring(pop, { toValue: 1, speed: 20, bounciness: 12, useNativeDriver: true }).start();
    setTimeout(() => setState('idle'), 1300);
  };
  const rot = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <Pressable onPress={go} hitSlop={10} accessibilityLabel="Reload"
      style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: C.card, borderWidth: 1, borderColor: C.grid, alignItems: 'center', justifyContent: 'center' }}>
      {state === 'done'
        ? <Animated.Text style={{ color: C.green, fontSize: 17, fontWeight: '800', transform: [{ scale: pop }] }}>✓</Animated.Text>
        : <Animated.Text style={{ color: state === 'busy' ? C.blue : C.text, fontSize: 19, fontWeight: '700', transform: [{ rotate: rot }] }}>↻</Animated.Text>}
    </Pressable>
  );
}
