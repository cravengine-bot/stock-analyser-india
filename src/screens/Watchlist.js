import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, ScrollView, Text, View } from 'react-native';
import { TopBar, useApp } from '../appctx';
import { marketStatus } from '../engine/holidays';
import { fetchQuotes } from '../engine/quotes';
import { useStored } from '../store';
import { C, fmt, inr, signed, tone } from '../theme';
import { Badge, Card, LiveLabel, styles } from './Stock';
import { Appear, PressScale, PricePulse } from '../components/Motion';
import { Sparkline, StockPeek, useSparks } from '../components/Extras';

export function WatchlistScreen() {
  const { watch, saveWatch, run, openPage, feed, openActions } = useApp();
  const spark = useSparks(watch.map((w) => w.symbol));
  const [peek, setPeek] = useState(null);
  const [alerts] = useStored('alerts', []);
  const [sort, setSort] = useState('added');
  const [Q, setQ] = useState({}), [loading, setLoading] = useState(false), [at, setAt] = useState(null), [st, setSt] = useState(marketStatus());
  const load = useCallback(async () => {
    if (!watch.length) return;
    setLoading(true);
    setQ(await fetchQuotes(watch.map((w) => w.symbol)));
    setAt(new Date()); setSt(marketStatus()); setLoading(false);
  }, [watch.map((w) => w.symbol).join()]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = setInterval(() => { if (marketStatus().state !== 'closed') load(); }, 60e3);
    return () => clearInterval(t);
  }, [load]);
  // which watched stocks appear in today's setups
  const picks = new Set([...(feed.D?.intraday.longs || []), ...Object.values(feed.D?.intraday.groups || {}).flat()].map((p) => `${p.sym}.NS`));
  const swings = new Set([...(feed.D?.swing || []), ...Object.values(feed.D?.swingGroups || {}).flat()].map((p) => `${p.sym}.NS`));
  const removeNow = (w) => saveWatch((l) => l.filter((x) => x.symbol !== w.symbol));
  const sorted = useMemo(() => {
    const L = [...watch];
    const chg = (w) => Q[w.symbol]?.changePct ?? -Infinity;
    if (sort === 'gainers') L.sort((a, b) => chg(b) - chg(a));
    if (sort === 'losers') L.sort((a, b) => chg(a) - chg(b));
    if (sort === 'name') L.sort((a, b) => a.symbol.localeCompare(b.symbol));
    if (sort === 'price') L.sort((a, b) => (Q[b.symbol]?.price ?? 0) - (Q[a.symbol]?.price ?? 0));
    return L;
  }, [watch, Q, sort]);
  const active = (alerts || []).filter((a) => !a.triggered);
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="Watchlist" sub={`${watch.length} stocks · ${active.length} active alerts`} onReload={async () => { await Promise.all([load(), feed.reload(false)]); }} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 4, paddingBottom: 30 }}>
        <LiveLabel st={st} at={at} />
        {!watch.length && (
          <Card style={{ marginTop: 10 }}>
            <Text style={{ color: C.text, fontWeight: '700' }}>Your watchlist is empty</Text>
            <Text style={[styles.small, { marginTop: 4 }]}>Open any stock and tap ☆ to add it. Tap 🔔 on a stock to set a price alert.</Text>
          </Card>
        )}
        {watch.length > 1 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            {[['added', 'Recently added'], ['gainers', 'Top gainers'], ['losers', 'Top losers'], ['name', 'Name A–Z'], ['price', 'Price']].map(([k, l]) => (
              <Pressable key={k} onPress={() => setSort(k)} style={[styles.chip, { paddingVertical: 5 }, sort === k && { backgroundColor: C.blue }]}><Text style={{ color: C.text, fontSize: 12 }}>{l}</Text></Pressable>
            ))}
          </View>
        )}
        {sorted.map((w, i) => {
          const q = Q[w.symbol];
          return (
            <Appear key={w.symbol} index={i}><SwipeRow onDelete={() => removeNow(w)}>
            <PressScale scaleTo={0.98} onPress={() => setPeek({ symbol: w.symbol, name: w.name, q })} onLongPress={() => openActions({ symbol: w.symbol, name: w.name, price: Q[w.symbol]?.price })} style={[styles.pick, { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 0 }]}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: C.text, fontWeight: '800' }}>{w.symbol.replace(/\.(NS|BO)$/, '')}</Text>
                <Text style={styles.small} numberOfLines={1}>{w.name}</Text>
                <View style={{ flexDirection: 'row', gap: 6, marginTop: 3 }}>
                  {picks.has(w.symbol) && <Badge text="Intraday setup today" color={C.green} />}
                  {swings.has(w.symbol) && <Badge text="Swing setup" color="#60a5fa" />}
                  {active.some((a) => a.symbol === w.symbol) && <Badge text="🔔" color={C.amber} />}
                </View>
              </View>
              <Sparkline data={spark(w.symbol)} />
              <View style={{ alignItems: 'flex-end' }}>
                <PricePulse value={q?.price}><Text style={{ color: C.text, fontWeight: '700' }}>{q ? inr(q.price) : '…'}</Text></PricePulse>
                {q?.changePct != null && <Text style={{ color: tone(q.changePct), fontSize: 12, fontWeight: '700' }}>{signed(q.changePct)}</Text>}
                {q && Number.isFinite(q.high) && Number.isFinite(q.low) && <Text style={styles.small}>L {fmt(q.low)} · H {fmt(q.high)}</Text>}
              </View>
            </PressScale>
            </SwipeRow></Appear>
          );
        })}
        {watch.length > 0 && <Text style={[styles.small, { marginTop: 8 }]}>Swipe a stock left to remove it. Tap for a quick look, long-press for quick actions. Prices refresh every minute while the market is open (NSE official quotes, 1–3 min delay).</Text>}
        <Pressable onPress={() => openPage('alerts')} style={[styles.pick, { flexDirection: 'row', alignItems: 'center' }]}>
          <Text style={{ color: C.text, fontWeight: '700', flex: 1 }}>🔔 Price alerts ({active.length} active)</Text>
          <Text style={{ color: C.blue }}>Manage →</Text>
        </Pressable>
      </ScrollView>
      <StockPeek item={peek} onClose={() => setPeek(null)} onOpen={(it) => { setPeek(null); run(it.symbol); }} />
    </View>
  );
}

/** Swipe left to reveal a red Delete button (built on React Native's own gesture tools) */
function SwipeRow({ children, onDelete }) {
  const x = useRef(new Animated.Value(0)).current;
  const open = useRef(false);
  const snap = (to) => { open.current = to !== 0; Animated.spring(x, { toValue: to, useNativeDriver: true, bounciness: 0 }).start(); };
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
    onPanResponderMove: (_, g) => x.setValue(Math.max(-140, Math.min(0, g.dx + (open.current ? -90 : 0)))),
    onPanResponderRelease: (_, g) => {
      const pos = g.dx + (open.current ? -90 : 0);
      if (pos < -130) { Animated.timing(x, { toValue: -400, duration: 160, useNativeDriver: true }).start(() => onDelete()); }
      else snap(pos < -45 ? -90 : 0);
    },
    onPanResponderTerminate: () => snap(0),
  })).current;
  return (
    <View style={{ marginTop: 8 }}>
      <Pressable onPress={onDelete} style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 90, backgroundColor: C.red, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: '#fff', fontWeight: '800' }}>Delete</Text>
      </Pressable>
      <Animated.View style={{ transform: [{ translateX: x }] }} {...pan.panHandlers}>{children}</Animated.View>
    </View>
  );
}
