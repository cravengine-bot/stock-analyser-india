// Arth logo: a rounded tile with a soft indigo-to-mint gradient and a rising chart line ending in an arrow.
// Fixed coordinates only (no computed numbers), so it is safe on Android's native SVG.
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { C } from '../theme';

export const APP_NAME = 'Arth';
export const APP_TAGLINE = 'Smart market insights';

export function Logo({ size = 64 }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Defs>
        <LinearGradient id="arthBg" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#7c8cff" />
          <Stop offset="1" stopColor="#34d3a0" />
        </LinearGradient>
      </Defs>
      <Rect x="2" y="2" width="60" height="60" rx="18" fill="url(#arthBg)" />
      <Path d="M14 44 L26 32 L34 38 L49 22" stroke="#ffffff" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M40 21 L50 21 L50 31" stroke="#ffffff" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx="14" cy="44" r="3.5" fill="#ffffff" />
    </Svg>
  );
}

/** A soft rising market line with a glow underneath (decorative, fixed coordinates) */
export function ChartLine({ width = 200, height = 46 }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 200 46">
      <Defs>
        <LinearGradient id="clFill" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#34d3a0" stopOpacity="0.35" />
          <Stop offset="1" stopColor="#34d3a0" stopOpacity="0" />
        </LinearGradient>
        <LinearGradient id="clLine" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor="#7c8cff" />
          <Stop offset="1" stopColor="#34d3a0" />
        </LinearGradient>
      </Defs>
      <Path d="M2 38 L28 30 L48 34 L72 22 L96 27 L122 14 L146 19 L172 8 L198 4 L198 46 L2 46 Z" fill="url(#clFill)" />
      <Path d="M2 38 L28 30 L48 34 L72 22 L96 27 L122 14 L146 19 L172 8 L198 4" stroke="url(#clLine)" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx="198" cy="4" r="3.5" fill="#34d3a0" />
    </Svg>
  );
}

/** Logo with a spinning gradient-coloured ring and a soft breathing glow: used for every big loading state */
export function LogoLoader({ size = 72, label, sub }) {
  const spin = useRef(new Animated.Value(0)).current, breathe = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const a = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 1100, easing: Easing.linear, useNativeDriver: true }));
    const b = Animated.loop(Animated.sequence([
      Animated.timing(breathe, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(breathe, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    a.start(); b.start();
    return () => { a.stop(); b.stop(); };
  }, []);
  const ring = size + 28;
  return (
    <View style={{ alignItems: 'center' }}>
      <View style={{ width: ring, height: ring, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View style={{ position: 'absolute', width: ring + 16, height: ring + 16, borderRadius: (ring + 16) / 2, backgroundColor: C.blue,
          opacity: breathe.interpolate({ inputRange: [0, 1], outputRange: [0.06, 0.18] }),
          transform: [{ scale: breathe.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.05] }) }] }} />
        <Animated.View style={{ position: 'absolute', width: ring, height: ring, borderRadius: ring / 2, borderWidth: 3,
          borderColor: 'transparent', borderTopColor: C.blue, borderRightColor: C.green,
          transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }} />
        <Animated.View style={{ position: 'absolute', width: ring + 30, height: ring + 30, transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['360deg', '0deg'] }) }] }}>
          <View style={{ position: 'absolute', top: 0, left: (ring + 30) / 2 - 4, width: 8, height: 8, borderRadius: 4, backgroundColor: C.green }} />
          <View style={{ position: 'absolute', bottom: 0, left: (ring + 30) / 2 - 3, width: 6, height: 6, borderRadius: 3, backgroundColor: C.blue }} />
        </Animated.View>
        <Animated.View style={{ transform: [{ scale: breathe.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1.03] }) }] }}>
          <Logo size={size} />
        </Animated.View>
      </View>
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 16 }}>
        {[0, 1, 2].map((i) => (
          <Animated.View key={i} style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.blue,
            opacity: breathe.interpolate({ inputRange: [0, 0.5, 1], outputRange: i === 1 ? [1, 0.3, 1] : i === 0 ? [0.3, 1, 0.3] : [0.6, 0.6, 1] }) }} />
        ))}
      </View>
      {!!label && <Text style={{ color: C.text, fontSize: 20, fontWeight: '800', marginTop: 12, letterSpacing: -0.3 }}>{label}</Text>}
      {!!sub && <Text style={{ color: C.muted, fontSize: 13, marginTop: 4 }}>{sub}</Text>}
    </View>
  );
}

/** Glowing gradient card used for the main "hero" numbers (Nifty on Home, price on stock pages).
 *  tone: 'up' (mint), 'down' (coral) or 'accent' (indigo). Fixed 0–1 gradient coordinates: Android-safe. */
let heroId = 0;
export function Hero({ tone = 'accent', children, style }) {
  const id = React.useMemo(() => `hero${++heroId}`, []);
  const col = tone === 'up' ? C.green : tone === 'down' ? C.red : C.blue;
  return (
    <View style={[{ borderRadius: 24, overflow: 'hidden', borderWidth: 1, borderColor: col + '40', padding: 18, backgroundColor: C.card }, style]}>
      <Svg style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} width="100%" height="100%">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={col} stopOpacity="0.28" />
            <Stop offset="0.6" stopColor={C.blue} stopOpacity="0.07" />
            <Stop offset="1" stopColor={C.card} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
        <Circle cx="92%" cy="8%" r="70" fill={col} fillOpacity="0.10" />
      </Svg>
      {children}
    </View>
  );
}
