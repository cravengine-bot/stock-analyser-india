import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { TopBar, useApp } from '../appctx';
import { Icon } from '../components/Icons';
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
  // Select mode: tick stocks, then remove them together
  const [sel, setSel] = useState(null); // null = off, otherwise a Set of symbols
  const toggleSel = (sym) => setSel((S) => { const n = new Set(S); n.has(sym) ? n.delete(sym) : n.add(sym); return n; });
  const removeSelected = () => { const S = sel; saveWatch((l) => l.filter((x) => !S.has(x.symbol))); setSel(null); };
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
      <TopBar title="Watchlist" sub={sel ? `${sel.size} selected` : `${watch.length} stocks · ${active.length} active alerts`} right={watch.length > 0 && <Pressable onPress={() => setSel(sel ? null : new Set())} hitSlop={8} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: sel ? C.blue : C.card, borderWidth: 1, borderColor: sel ? C.blue : C.grid }}><Text style={{ color: sel ? C.onAccent : C.text, fontWeight: '700', fontSize: 13 }}>{sel ? 'Done' : 'Select'}</Text></Pressable>} onReload={async () => { await Promise.all([load(), feed.reload(false)]); }} />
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
              <Pressable key={k} onPress={() => setSort(k)} style={[styles.chip, { paddingVertical: 5 }, sort === k && { backgroundColor: C.blue }]}><Text style={{ color: sort === k ? C.onAccent : C.text, fontSize: 12 }}>{l}</Text></Pressable>
            ))}
          </View>
        )}
        {sorted.map((w, i) => {
          const q = Q[w.symbol];
          return (
            <Appear key={w.symbol} index={i}>
            <PressScale scaleTo={0.98} onPress={() => (sel ? toggleSel(w.symbol) : setPeek({ symbol: w.symbol, name: w.name, q }))} onLongPress={() => !sel && openActions({ symbol: w.symbol, name: w.name, price: Q[w.symbol]?.price, watchlist: true })} style={[styles.pick, { flexDirection: 'row', alignItems: 'center', gap: 10 }, sel?.has(w.symbol) && { borderColor: C.red, backgroundColor: C.red + '14' }]}>
              {sel && <View style={{ width: 24, height: 24, borderRadius: 8, borderWidth: 2, borderColor: sel.has(w.symbol) ? C.red : C.muted, backgroundColor: sel.has(w.symbol) ? C.red : 'transparent', alignItems: 'center', justifyContent: 'center' }}>{sel.has(w.symbol) && <Icon name="check" color="#fff" size={16} sw={3} />}</View>}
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
            </Appear>
          );
        })}
        {watch.length > 0 && <Text style={[styles.small, { marginTop: 8 }]}>Tap for a quick look. Long-press for quick actions, including Remove. Tap Select to remove several at once. Prices refresh every minute while the market is open (NSE official quotes, 1–3 min delay).</Text>}
        <Pressable onPress={() => openPage('alerts')} style={[styles.pick, { flexDirection: 'row', alignItems: 'center' }]}>
          <Text style={{ color: C.text, fontWeight: '700', flex: 1 }}>🔔 Price alerts ({active.length} active)</Text>
          <Text style={{ color: C.blue }}>Manage →</Text>
        </Pressable>
      </ScrollView>
      {sel && (
        <View style={{ flexDirection: 'row', gap: 10, padding: 12, marginHorizontal: 14, marginBottom: 6, borderRadius: 22, backgroundColor: C.bar, borderWidth: 1, borderColor: C.grid }}>
          <Pressable onPress={() => setSel(sel.size === watch.length ? new Set() : new Set(watch.map((w) => w.symbol)))} style={{ flex: 1, paddingVertical: 12, borderRadius: 16, backgroundColor: C.card, alignItems: 'center' }}>
            <Text style={{ color: C.text, fontWeight: '700' }}>{sel.size === watch.length ? 'Clear all' : 'Select all'}</Text>
          </Pressable>
          <Pressable disabled={!sel.size} onPress={removeSelected} style={{ flex: 1.4, paddingVertical: 12, borderRadius: 16, backgroundColor: sel.size ? C.red : C.card2, alignItems: 'center' }}>
            <Text style={{ color: sel.size ? '#fff' : C.muted, fontWeight: '800' }}>Remove{sel.size ? ` (${sel.size})` : ''}</Text>
          </Pressable>
        </View>
      )}
      <StockPeek item={peek} onClose={() => setPeek(null)} onOpen={(it) => { setPeek(null); run(it.symbol); }} />
    </View>
  );
}
