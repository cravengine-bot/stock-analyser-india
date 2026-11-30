import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { TopBar, useApp } from '../appctx';
import { marketStatus } from '../engine/holidays';
import { fetchQuotes } from '../engine/quotes';
import { useStored } from '../store';
import { C, inr, signed, tone } from '../theme';
import { Badge, Card, LiveLabel, styles } from './Stock';

export function WatchlistScreen() {
  const { watch, saveWatch, run, openMenu, openPage, feed } = useApp();
  const [alerts] = useStored('alerts', []);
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
  const remove = (w) => Alert.alert('Remove from watchlist?', w.name || w.symbol, [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => saveWatch((l) => l.filter((x) => x.symbol !== w.symbol)) }]);
  const active = (alerts || []).filter((a) => !a.triggered);
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="Watchlist" onMenu={openMenu} sub={`${watch.length} stocks · ${active.length} active alerts`} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 4, paddingBottom: 30 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.text} />}>
        <LiveLabel st={st} at={at} />
        {!watch.length && (
          <Card style={{ marginTop: 10 }}>
            <Text style={{ color: C.text, fontWeight: '700' }}>Your watchlist is empty</Text>
            <Text style={[styles.small, { marginTop: 4 }]}>Open any stock and tap ☆ to add it. Tap 🔔 on a stock to set a price alert.</Text>
          </Card>
        )}
        {watch.map((w) => {
          const q = Q[w.symbol];
          return (
            <Pressable key={w.symbol} onPress={() => run(w.symbol)} onLongPress={() => remove(w)} style={[styles.pick, { flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: C.text, fontWeight: '800' }}>{w.symbol.replace(/\.(NS|BO)$/, '')}</Text>
                <Text style={styles.small} numberOfLines={1}>{w.name}</Text>
                <View style={{ flexDirection: 'row', gap: 6, marginTop: 3 }}>
                  {picks.has(w.symbol) && <Badge text="Intraday setup today" color={C.green} />}
                  {swings.has(w.symbol) && <Badge text="Swing setup" color="#60a5fa" />}
                  {active.some((a) => a.symbol === w.symbol) && <Badge text="🔔" color={C.amber} />}
                </View>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ color: C.text, fontWeight: '700' }}>{q ? inr(q.price) : '…'}</Text>
                {q?.changePct != null && <Text style={{ color: tone(q.changePct), fontSize: 12, fontWeight: '700' }}>{signed(q.changePct)}</Text>}
              </View>
            </Pressable>
          );
        })}
        {watch.length > 0 && <Text style={[styles.small, { marginTop: 8 }]}>Long-press a stock to remove it. Prices refresh every minute while the market is open (NSE official quotes, 1–3 min delay).</Text>}
        <Pressable onPress={() => openPage('alerts')} style={[styles.pick, { flexDirection: 'row', alignItems: 'center' }]}>
          <Text style={{ color: C.text, fontWeight: '700', flex: 1 }}>🔔 Price alerts ({active.length} active)</Text>
          <Text style={{ color: C.blue }}>Manage →</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}
