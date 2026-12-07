import React, { useState } from 'react';
import { Animated, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { TopBar, useApp } from '../appctx';
import { C, dayName, fmt, inr, signed } from '../theme';
import { scanLine } from './Home';
import { EmptyState, Shimmer, useSwipeTabs } from '../components/Motion';
import { Badge, Card, LiveLabel, PickCard, QualityTag, Row, showScoreGuide, sideColor, styles } from './Stock';

const SEG = [['intraday', 'Intraday'], ['swing', 'Swing'], ['new', 'New listings']];

export function SetupsScreen() {
  const { feed, run } = useApp();
  const { D, loading, updated, st, reload } = feed;
  const [seg, setSeg] = useState('intraday');
  const [group, setGroup] = useState('best');
  const [side, setSide] = useState('BUY');
  const groups = D?.priceGroups || [];
  const { width } = useWindowDimensions();
  const sw = useSwipeTabs(SEG.map(([k]) => k), seg, setSeg, width);
  const list = !D ? [] : seg === 'intraday'
    ? (side === 'BUY' ? (group === 'best' ? D.intraday.longs : D.intraday.groups?.[group] || []) : (group === 'best' ? D.intraday.shorts || [] : D.intraday.shortGroups?.[group] || []))
    : seg === 'swing' ? (group === 'best' ? D.swing : D.swingGroups?.[group] || []) : [];
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="Setups" sub={D ? scanLine(D) : ''} />
      <View style={{ flexDirection: 'row', marginHorizontal: 16, backgroundColor: C.card, borderRadius: 10, padding: 3 }}>
        {SEG.map(([k, l]) => (
          <Pressable key={k} onPress={() => setSeg(k)} style={{ flex: 1, paddingVertical: 8, borderRadius: 8, backgroundColor: seg === k ? C.blue : 'transparent', alignItems: 'center' }}>
            <Text style={{ color: seg === k ? C.onAccent : C.muted, fontWeight: '700', fontSize: 13 }}>{l}</Text>
          </Pressable>
        ))}
      </View>
      {seg !== 'new' && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0, marginTop: 10 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
          {[['best', '⭐ Overall best'], ...groups.map((g) => [g, g])].map(([k, l]) => (
            <Pressable key={k} onPress={() => setGroup(k)} style={[styles.chip, group === k && { backgroundColor: C.blue }]}>
              <Text style={{ color: group === k ? C.onAccent : C.text, fontSize: 12.5, fontWeight: group === k ? '700' : '400' }}>{l}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
      <View style={{ flex: 1, overflow: 'hidden' }} {...sw.panHandlers}>
      <Animated.View style={sw.style}>
      <ScrollView scrollEnabled={!sw.lockY} contentContainerStyle={{ padding: 16, paddingTop: 8, paddingBottom: 30 }}>
        <LiveLabel st={st} at={updated} />
        {!D && (loading ? <Shimmer rows={5} height={88} /> : <EmptyState icon="setups" tone="error" title="Setups unavailable right now" text="Check your internet and try again." action="Try again" onAction={() => reload(true)} />)}
        {D && seg === 'intraday' && (
          <>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              {[['BUY', 'Buy', C.green], ['SELL', 'Sell (short)', C.red]].map(([k, l, col]) => (
                <Pressable key={k} onPress={() => setSide(k)} style={[styles.chip, { borderWidth: 1, borderColor: side === k ? col : C.grid, backgroundColor: side === k ? col + '33' : C.card }]}>
                  <Text style={{ color: side === k ? col : C.muted, fontWeight: '800' }}>{l}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={[styles.small, { marginTop: 6 }]}>{side === 'BUY'
              ? 'Buys need setup quality ≥ 62, Nifty in an uptrend, and a positive backtest of the buy rules on that stock.'
              : 'Intraday shorts (square off the same day). They need the bearish rules to have a positive backtest on that stock, no strong positive news, and no F&O long build-up.'} Up to 6 per price range.</Text>
            {list.length ? list.slice(0, 6).map((p, i) => <PickCard key={p.sym} index={i} p={p} run={run} />) : <Text style={[styles.muted, { marginTop: 10 }]}>{side === 'BUY' && D?.strict?.intradayBuys === false ? 'Intraday buys are paused for now: they lost money in testing on the last 6 months.' : `No ${side === 'BUY' ? 'buy' : 'sell'} setup passes every filter${group !== 'best' ? ' in this price range' : ''} today.`}</Text>}
          </>
        )}
        {D && seg === 'swing' && (
          <>
            <Text style={[styles.small, { marginTop: 6 }]}>Days-to-weeks buy setups from technicals (70%) and sentiment (30%), including delivery %, F&O build-up and bulk deals. Up to 6 per price range.</Text>
            {list.length ? list.slice(0, 6).map((p, i) => <PickCard key={p.sym} index={i} p={p} run={run} swing />) : <Text style={[styles.muted, { marginTop: 10 }]}>No swing setup passes the filters{group !== 'best' ? ' in this price range' : ''} today.</Text>}
          </>
        )}
        {D && seg === 'new' && <NewListings D={D} run={run} />}
        {D && <TrackCard D={D} />}
        <Pressable onPress={showScoreGuide}><Text style={{ color: C.blue, fontSize: 12, marginTop: 10 }}>ⓘ How the quality score works</Text></Pressable>
        {D && <Text style={[styles.small, { marginTop: 8 }]}>{D.method}</Text>}
      </ScrollView>
      </Animated.View>
      </View>
    </View>
  );
}

export function NewListings({ D, run }) {
  const L = D.newListings || [];
  return (
    <>
      <Text style={[styles.small, { marginTop: 6 }]}>Stocks listed in the last 260 sessions (mainboard + SME). Plans use short-window indicators; there is not enough history for backtests yet, so treat them with extra caution.</Text>
      {!L.length && <Text style={[styles.muted, { marginTop: 10 }]}>No recent listings in today's scan.</Text>}
      {L.map((x) => (
        <Pressable key={x.sym} onPress={() => run(x.ysym)} style={styles.pick}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: C.text, fontWeight: '800', fontSize: 15, flex: 1 }} numberOfLines={1}>{x.sym} <Text style={styles.small}>{x.name}</Text></Text>
            <Text style={{ color: C.text, fontWeight: '700' }}>{inr(x.price)}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 6, marginTop: 4, alignItems: 'center', flexWrap: 'wrap' }}>
            <Badge text={`🆕 ${x.days} of 260 days`} color={C.purple} />
            <Badge text={x.board} color={x.board === 'SME' ? C.amber : '#60a5fa'} />
            {x.plan && <Badge text={x.plan.side} color={sideColor(x.plan.side)} />}
            {x.quality != null && <QualityTag q={x.quality} small />}
          </View>
          <Text style={[styles.small, { marginTop: 4 }]}>Listed {dayName(x.listed)} · since listing-day open {signed(x.sinceListingPct)} · listing day high {fmt(x.listingHigh)} / low {fmt(x.listingLow)}</Text>
          {x.plan?.entry != null && <Text style={styles.small}>Entry {fmt(x.plan.entry)} · Stop {fmt(x.plan.stop)} · T1 {fmt(x.plan.targets?.[0])}</Text>}
          {!x.plan && <Text style={styles.small}>{x.note}</Text>}
        </Pressable>
      ))}
    </>
  );
}

export function TrackCard({ D, full }) {
  const T = D.trackRecord;
  return (
    <Card title="Track record (last 30 sessions)" style={{ marginTop: 14 }}>
      {T.intraday.trades ? (
        <>
          <Row k="Intraday picks" v={`${T.intraday.trades} trades · ${T.intraday.winRate}% wins · ${T.intraday.avgR > 0 ? '+' : ''}${T.intraday.avgR}R avg`} color={T.intraday.avgR > 0 ? C.green : C.red} />
          {T.swing.trades > 0 && <Row k="Swing picks" v={`${T.swing.trades} trades · ${T.swing.winRate}% wins · ${T.swing.avgR > 0 ? '+' : ''}${T.swing.avgR}R avg`} color={T.swing.avgR > 0 ? C.green : C.red} />}
        </>
      ) : <Text style={styles.muted}>Builds up as published picks are checked against what the stocks actually did.</Text>}
      {D.recentDays.slice(0, full ? 10 : 4).map((d) => (
        <View key={d.session} style={{ marginTop: 6 }}>
          <Text style={styles.small}>{dayName(d.session)}</Text>
          <Text style={{ color: C.text, fontSize: 12 }}>{d.intraday.map((p) => `${p.sym} ${p.result ? `${p.r > 0 ? '+' : ''}${p.r ?? 0}R` : '…'}`).join('  ·  ') || '—'}</Text>
          {full && d.swing.length > 0 && <Text style={[styles.small]}>Swing: {d.swing.map((p) => `${p.sym} ${p.result || '…'}${p.r != null ? ` ${p.r > 0 ? '+' : ''}${p.r}R` : ''}`).join(' · ')}</Text>}
        </View>
      ))}
      <Text style={[styles.small, { marginTop: 6 }]}>{T.method}</Text>
    </Card>
  );
}
