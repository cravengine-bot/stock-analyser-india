// Small, smooth animations built on React Native's Animated API (runs on the native thread).
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable } from 'react-native';

/** Screen transition: fades in and slides from the given side whenever `k` changes */
export function Screen({ k, from = 'up', children, style }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    v.setValue(0);
    Animated.timing(v, { toValue: 1, duration: from === 'right' ? 260 : 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [k]);
  const tr = from === 'right' ? { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [60, 0] }) }
    : from === 'left' ? { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-60, 0] }) }
      : { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) };
  return <Animated.View style={[{ flex: 1, opacity: v, transform: [tr] }, style]}>{children}</Animated.View>;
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
