import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Share, Keyboard, Animated, Easing, Linking, PanResponder, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { marketStatus } from '../engine/holidays';
import { fetchQuote } from '../engine/quotes';
import { Appear, PressScale, PricePulse } from '../components/Motion';
import { Icon } from '../components/Icons';
import { Hero } from '../components/Logo';
import * as Haptic from '../haptics';
import { LineChart, RangeBars, ScoreBar } from '../components/Charts';
import { chartTouch, HBars, IntradayChart, MultiLineChart, ProCandleChart } from '../components/ProCharts';
import { analyse } from '../engine/analyse';
import { istNow, searchSymbols } from '../engine/data';
import { fetchMorningPicks } from '../engine/daily';
import { applyCues, commoditySnapshot, CUE_SYMBOLS, liveCues } from '../engine/morning';
import { nseDashboard } from '../engine/nse';
import { C, dayName, fmt, inr, signed, tone } from '../theme';
import { BIG } from '../engine/bigmove';
import { sizePlan } from '../engine/costs';
import { useStored } from '../store';

export const POPULAR = ['RELIANCE', 'TCS', 'HDFCBANK', 'INFY', 'ICICIBANK', 'SBIN', 'ITC', 'BHARTIARTL', 'LT', 'AXISBANK'];
const TABS = ['Overview', 'Levels', 'Chart', 'Indicators', 'Global', 'News', 'Fundamentals', 'Risk', 'Data'];
const PERIODS = [['1M', 22], ['3M', 64], ['6M', 126], ['1Y', 250]];

/** Share a setup's levels as plain text (WhatsApp, Telegram, SMS…) */
export function shareSetup({ sym, name, plan, kind = 'Intraday', price }) {
  if (!plan) return;
  const L = [];
  L.push(`📈 ${sym}${name && name !== sym ? ` (${name})` : ''} — ${kind} ${plan.side}`);
  if (plan.headline) L.push(plan.headline);
  if (Number.isFinite(price)) L.push(`Price: ₹${fmt(price)}`);
  if (plan.entry != null) L.push(`Entry: ₹${fmt(plan.entry)}${plan.entryZone ? ` (zone ₹${fmt(plan.entryZone[0])}–${fmt(plan.entryZone[1])})` : ''}`);
  if (plan.stop != null) L.push(`Stop-loss: ₹${fmt(plan.stop)}`);
  (plan.targets || []).forEach((t, i) => L.push(`Target ${i + 1}: ₹${fmt(t)}`));
  if (Number.isFinite(plan.rr)) L.push(`Reward:risk ${fx(plan.rr, 1)} : 1`);
  if (Number.isFinite(plan.quality)) L.push(`Setup quality ${Math.round(plan.quality)}/100 (${scoreLabel(plan.quality).text})`);
  L.push('', 'From Arth — rules-based setups for education, not investment advice.');
  Share.share({ message: L.join('\n') }).catch(() => {});
}

// Safe number formatting: never throws on null / undefined / NaN
export const fx = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
export const heat = (v) => {
  if (!isFinite(v)) return C.card2;
  const a = Math.min(1, Math.abs(v) / 2.5);
  return v >= 0 ? `rgba(34,197,94,${0.15 + 0.6 * a})` : `rgba(239,68,68,${0.15 + 0.6 * a})`;
};
export const sideColor = (s) => (s === 'BUY' ? C.green : s === 'SELL' || s === 'AVOID' ? C.red : C.amber);
export const scoreLabel = (q) => (!isFinite(q) ? { text: '—', color: C.muted } : q >= 70 ? { text: 'Strong', color: C.green } : q >= 55 ? { text: 'Moderate', color: C.amber } : { text: 'Weak — no trade', color: C.red });
export const showScoreGuide = () => Alert.alert('Setup quality score (0–100)',
  'How many independent checks agree, and how strongly.\n\n70–100  Strong — most trend, momentum, level and volume checks agree.\n55–69  Moderate — tradeable, but expect more failures; size smaller.\nBelow 55  Weak — no trade.\n\nIntraday buy setups also need quality ≥ 62 and Nifty in an uptrend. The score measures agreement, not certainty: check the backtest box for how these rules actually performed on this stock.');
export function QualityTag({ q, small }) {
  const L = scoreLabel(q);
  return (
    <Pressable onPress={showScoreGuide} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <View style={{ borderColor: L.color, borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 }}>
        <Text style={{ color: L.color, fontWeight: '800', fontSize: small ? 11 : 12 }}>{isFinite(q) ? Math.round(q) : '—'} · {L.text}</Text>
      </View>
      <Text style={{ color: C.muted, fontSize: 12 }}>ⓘ</Text>
    </Pressable>
  );
}
export const Badge = ({ text, color }) => (
  <View style={{ backgroundColor: color, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 1 }}><Text style={{ color: C.badgeText, fontWeight: '800', fontSize: 11 }}>{text}</Text></View>
);

export function PickCard({ p, run, swing, index = 0 }) {
  const [open, setOpen] = useState(false);
  return (
    <Appear index={index}>
    <PressScale onPress={() => run(p.ysym, { morning: p, kind: swing ? 'swing' : 'intraday' })} onLongPress={() => setOpen(!open)} style={[styles.pick, { borderLeftWidth: 4, borderLeftColor: sideColor(p.side) }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: C.text, fontWeight: '800', fontSize: 15 }} numberOfLines={1}>{p.sym} <Text style={styles.small}>{p.name && p.name !== p.sym ? p.name : p.sector}</Text></Text>
        </View>
        <Text style={{ color: C.text, fontWeight: '700' }}>{inr(p.price)}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
        <Badge text={p.side} color={sideColor(p.side)} />
        {!p.model && <QualityTag q={p.quality} small />}
        {p.tier && <Badge text={p.tier === 'best' ? 'BEST OF TODAY' : 'STRONG'} color={p.tier === 'best' ? C.amber : C.green} />}
        <Text style={[styles.small, { flex: 1, textAlign: 'right' }]}>{p.chance != null ? `${Math.round(p.chance)}% chance` : `rank ${Math.round(p.pickScore)}`}</Text>
        <Pressable hitSlop={8} onPress={() => shareSetup({ sym: p.sym, name: p.name, plan: p, kind: swing ? 'Swing' : 'Intraday', price: p.price })} style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, backgroundColor: C.card2 }}>
          <Text style={{ color: C.blue, fontSize: 12, fontWeight: '700' }}>Share</Text>
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, backgroundColor: C.card2, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 7 }}>
        <Text style={styles.kv}>Entry <Text style={{ color: '#60a5fa' }}>{fmt(p.entry)}</Text></Text>
        <Text style={styles.kv}>Stop <Text style={{ color: '#f97316' }}>{fmt(p.stop)}</Text></Text>
        <Text style={styles.kv}>T1 <Text style={{ color: '#a3e635' }}>{fmt(p.targets?.[0])}</Text></Text>
        <Text style={styles.kv}>R:R <Text style={{ color: C.text }}>{fx(p.rr, 1)}</Text></Text>
      </View>
      <Text style={[styles.small, { marginTop: 4 }]} numberOfLines={open ? 6 : 2}>
        {p.model ? `Model chance ${Math.round(p.chance)}% of Target 1 before the stop · ${p.tier === 'best' ? 'best stock of the day (none cleared the strong bar)' : `in tests ${p.model === 'big-swing' ? BIG.swing.hit : BIG.intraday.hit} of these picks hit Target 1`}${p.tier === 'best' && p.model !== 'big-swing' ? ` · in tests ${BIG.intraday.bestHit} of these hit Target 1` : ''}` : null}
        {!p.model && swing ? `Tech ${Math.round(p.tech)} · Sentiment ${Math.round(p.sentiment)} · ` : ''}
        {!p.model && (() => { const b = p.sideBacktest || p.backtest; return b?.trades ? `Backtest${p.sideBacktest ? ` (${p.sideBacktest.side === 'SELL' ? 'sells' : 'buys'})` : ''}: ${Math.round(b.winRate)}% wins, ${b.avgR > 0 ? '+' : ''}${b.avgR}R avg (${b.trades} trades)` : 'Backtest: too few trades'; })()}
        {p.preMarketPct != null ? ` · Live global cue ${signed(p.preMarketPct)}${p.cueAgainst ? ' ⚠ against the trade' : ''}` : ''}
      </Text>
      {(p.delivery || p.fo) && (
        <Text style={styles.small} numberOfLines={1}>
          {p.delivery ? `Delivery ${Math.round(p.delivery.pct)}% (avg ${Math.round(p.delivery.avg)}%)` : ''}{p.delivery && p.fo?.buildup ? ' · ' : ''}{p.fo?.buildup ? `F&O: ${p.fo.buildup}` : ''}{p.fo?.pcr != null ? ` · PCR ${p.fo.pcr}` : ''}
        </Text>
      )}
      {p.catalysts?.length > 0 && <Text style={[styles.small, { color: p.catalysts[0].dir > 0 ? C.green : p.catalysts[0].dir < 0 ? C.red : C.amber }]} numberOfLines={open ? 3 : 1}>⚡ {p.catalysts[0].type}: {p.catalysts[0].title}</Text>}
      {p.wonOf?.of > 0 && (
        <Text style={[styles.small, { color: C.text }]} numberOfLines={1}>
          Won {p.wonOf.won} of {p.wonOf.of} similar past trades{p.netAvgR != null ? ` · after costs ${p.netAvgR > 0 ? '+' : ''}${p.netAvgR}R a trade` : ''}
        </Text>
      )}
      {p.tp1 != null && <Text style={[styles.small, { color: C.blue }]}>Target-1 filter: {Math.round(p.tp1)}% chance of reaching Target 1 before the stop</Text>}
      {!open && p.gates?.length > 0 && <Text style={[styles.small, { color: C.blue }]}>Hold to see the checks it passed and the reasons against</Text>}
      {open && p.gates?.length > 0 && <GateList gates={p.gates} against={p.against} />}
      {open && p.why?.map((w, i) => <Text key={i} style={styles.small}>• {w}</Text>)}
      {open && p.factors && <Text style={styles.small}>Factors: {Object.entries(p.factors).map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${v}`).join(' · ')}</Text>}
    </PressScale>
    </Appear>
  );
}

export const Chips = ({ items, onPress, active }) => (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
    {items.map(([key, label]) => (
      <Pressable key={key} onPress={() => onPress(key)} style={[styles.chip, active === key && { backgroundColor: C.blue }]}>
        <Text style={{ color: active === key ? C.onAccent : C.text, fontSize: 13, fontWeight: active === key ? '700' : '400' }}>{label}</Text>
      </Pressable>
    ))}
  </View>
);

export const Card = ({ title, children, style }) => (
  <Appear><View style={[styles.card, style]}>{title && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}><View style={{ width: 4, height: 16, borderRadius: 2, backgroundColor: C.blue }} /><Text style={[styles.cardTitle, { marginBottom: 0, flex: 1 }]}>{title}</Text></View>}{children}</View></Appear>
);

export const Row = ({ k, v, color }) => (
  <View style={styles.row}><Text style={styles.muted}>{k}</Text><Text style={{ color: color || C.text, fontWeight: '600', flexShrink: 1, textAlign: 'right' }}>{v}</Text></View>
);

// LIVE / last-updated label + quiet price refresh every minute while NSE is open
function useLivePrice(A) {
  const [q, setQ] = useState(null);
  const [st, setSt] = useState(marketStatus());
  useEffect(() => {
    setQ(null);
    let alive = true;
    const tick = async () => {
      const m = marketStatus(); setSt(m);
      if (m.state === 'closed' && q) return;
      try { const x = await fetchQuote(A.symbol, 20e3); if (alive && x && isFinite(x.price)) setQ({ ...x, at: new Date() }); } catch {}
    };
    const t = setInterval(tick, 60e3);
    return () => { alive = false; clearInterval(t); };
  }, [A.symbol, A.asOf]);
  return { q, st };
}

export function LiveLabel({ st, at, compact }) {
  const live = st.state === 'open';
  const t = at ? at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: live ? C.green : st.state === 'pre-open' ? C.amber : C.muted }} />
      <Text style={{ color: live ? C.green : C.muted, fontSize: 11, fontWeight: '700' }}>{live ? 'LIVE' : st.state === 'pre-open' ? 'PRE-OPEN' : 'MARKET CLOSED'}</Text>
      {!compact && <Text style={styles.small}>{t ? `· updated ${t}` : ''}{!live && st.reason ? ` · ${st.reason}` : ''}</Text>}
    </View>
  );
}

export function Result({ A, tab, setTab, onRefresh, ctx = {} }) {
  const { width } = useWindowDimensions();
  const W = width - 32 - 24;
  const R = A.range;
  const { q, st } = useLivePrice(A);
  const price = q?.price ?? A.price, chg = q ? (q.price / A.prevClose - 1) * 100 : A.changePct;
  const watched = ctx.isWatched?.(A.symbol);
  // The price card shrinks to a slim bar once you scroll down, so the price stays in view
  // ...gradually, following the scroll position (no snapping): the card's height, the big card's fade-out and the
  // slim bar's fade-in are all tied to how far you've scrolled
  const scrollY = useRef(new Animated.Value(0)).current;
  const [fullH, setFullH] = useState(0), [headTotal, setHeadTotal] = useState(260);
  const SLIM = 50, travel = Math.max(1, fullH - SLIM);
  const onScroll = Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true });
  const headY = scrollY.interpolate({ inputRange: [0, travel], outputRange: [0, -travel], extrapolate: 'clamp' });
  const bigOp = scrollY.interpolate({ inputRange: [0, travel * 0.7], outputRange: [1, 0], extrapolate: 'clamp' });
  const slimOp = scrollY.interpolate({ inputRange: [travel * 0.6, travel], outputRange: [0, 1], extrapolate: 'clamp' });
  useEffect(() => { scrollY.setValue(0); }, [tab]);
  const tabs = TABS.filter((t) => !(A.commodity && (t === 'Global' || t === 'Fundamentals')));
  // Swipe left/right on the content to move between sections; the chip row scrolls to keep the current one in view
  const tabRef = useRef(null), chipX = useRef({});
  const tabNow = useRef(tab); tabNow.current = tab;
  const step = (d) => { const i = tabs.indexOf(tabNow.current), n = tabs[i + d]; if (n) setTab(n); };
  useEffect(() => { const x = chipX.current[tab]; if (x != null) tabRef.current?.scrollTo({ x: Math.max(0, x - 40), animated: true }); }, [tab]);
  // The content follows your finger; past a third of the way (or a quick flick) it slides out and the next
  // section slides in from the side you swiped from. While swiping, vertical scrolling is locked.
  const slide = useRef(new Animated.Value(0)).current;
  const [lockY, setLockY] = useState(false);
  const busy = useRef(false);
  const horizontal = (g) => Math.abs(g.dx) > 14 && Math.abs(g.dx) > Math.abs(g.dy) * 1.8;
  const swipe = useMemo(() => PanResponder.create({
    // Capture clear sideways drags before the vertical list sees them (bubble only on Chart, so the crosshair still works)
    onMoveShouldSetPanResponderCapture: (_, g) => tabNow.current !== 'Chart' && !chartTouch.active && !busy.current && horizontal(g),
    onMoveShouldSetPanResponder: (_, g) => !chartTouch.active && !busy.current && horizontal(g),
    onPanResponderGrant: () => setLockY(true),
    onPanResponderMove: (_, g) => {
      const i = tabs.indexOf(tabNow.current), edge = (g.dx > 0 && i === 0) || (g.dx < 0 && i === tabs.length - 1);
      slide.setValue(edge ? g.dx * 0.25 : g.dx);
    },
    onPanResponderRelease: (_, g) => {
      const i = tabs.indexOf(tabNow.current), d = g.dx < 0 ? 1 : -1, n = tabs[i + d];
      const go = n && (Math.abs(g.dx) > width * 0.3 || Math.abs(g.vx) > 0.6);
      if (!go) { Animated.spring(slide, { toValue: 0, speed: 20, bounciness: 6, useNativeDriver: true }).start(() => setLockY(false)); return; }
      busy.current = true;
      Animated.timing(slide, { toValue: -d * width, duration: 160, easing: Easing.in(Easing.quad), useNativeDriver: true }).start(() => {
        setTab(n);
        slide.setValue(d * width);
        Animated.spring(slide, { toValue: 0, speed: 16, bounciness: 4, useNativeDriver: true }).start(() => { busy.current = false; setLockY(false); });
      });
    },
    onPanResponderTerminate: () => { Animated.spring(slide, { toValue: 0, useNativeDriver: true }).start(() => setLockY(false)); },
    onPanResponderTerminationRequest: () => false,
  }), [tabs.join(), width]);
  // Safety net: if a swipe ends without its release event (e.g. a chart grabbed the touch), unlock scrolling
  const heal = () => setTimeout(() => {
    chartTouch.active = false;
    if (busy.current) return;
    setLockY(false);
    Animated.spring(slide, { toValue: 0, speed: 20, bounciness: 0, useNativeDriver: true }).start();
  }, 400);
  useEffect(() => { if (!busy.current) setLockY(false); }, [tab]);
  // Tapping a chip slides the new section in from the matching side too
  const prevTab = useRef(tab);
  useEffect(() => {
    const a = tabs.indexOf(prevTab.current), b = tabs.indexOf(tab); prevTab.current = tab;
    if (busy.current || a < 0 || b < 0 || a === b) return;
    slide.setValue((b > a ? 1 : -1) * width * 0.6);
    Animated.spring(slide, { toValue: 0, speed: 16, bounciness: 4, useNativeDriver: true }).start();
  }, [tab]);
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1, overflow: 'hidden' }} {...swipe.panHandlers} onTouchEnd={heal} onTouchCancel={heal}>
      <Animated.View style={{ flex: 1, transform: [{ translateX: slide }], opacity: slide.interpolate({ inputRange: [-width, 0, width], outputRange: [0.4, 1, 0.4], extrapolate: 'clamp' }) }}>
      <Animated.ScrollView key={tab} scrollEnabled={!lockY} onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ padding: 16, paddingTop: headTotal + 4, paddingBottom: 40 }}>
        <View>
        {tab === 'Overview' && <Overview A={A} W={W} morning={ctx.morning} />}
        {tab === 'Levels' && <LevelsTab R={R} A={A} W={W} morning={ctx.morning} />}
        {tab === 'Chart' && <ChartTab A={A} W={W} />}
        {tab === 'Indicators' && <IndicatorsTab A={A} W={W} />}
        {tab === 'Global' && <GlobalTab A={A} W={W} />}
        {tab === 'News' && <NewsTab A={A} />}
        {tab === 'Fundamentals' && <FundTab A={A} />}
        {tab === 'Risk' && <RiskTab A={A} W={W} />}
        {tab === 'Data' && <DataTab A={A} />}
        </View>
        <Text style={[styles.small, { marginTop: 8 }]}>Full analysis at {A.asOf.toLocaleTimeString('en-IN')} · price refreshes every minute while the market is open · tap ↻ to re-run everything · swipe left or right to change section · Not investment advice.</Text>
      </Animated.ScrollView>
      </Animated.View>
      </View>
      {/* Header floats above the content and only moves (no resizing), so scrolling stays smooth */}
      <Animated.View pointerEvents="box-none" onLayout={(e) => setHeadTotal(e.nativeEvent.layout.height)}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: C.bg, transform: [{ translateY: headY }] }}>
      <View pointerEvents="box-none" style={{ marginHorizontal: 16, marginTop: 2 }}>
      <Animated.View onLayout={(e) => { if (!fullH) setFullH(e.nativeEvent.layout.height); }} style={{ opacity: bigOp }}>
      <Hero tone={chg >= 0 ? 'up' : 'down'}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={[styles.name, { flex: 1 }]} numberOfLines={1}>{A.name}</Text>
          {ctx.onToggleWatch && <Pressable hitSlop={8} onPress={() => { Haptic.success(); ctx.onToggleWatch(A); }}><Icon name="star" color={watched ? C.amber : C.muted} size={22} /></Pressable>}
          {ctx.onAlert && <Pressable hitSlop={8} onPress={() => ctx.onAlert(A, price)}><Icon name="bell" color={C.muted} size={22} /></Pressable>}
        </View>
        <Text style={styles.muted}>{A.symbol} · {A.exchange}{A.sector ? ` · ${A.sector}` : ''}</Text>
        {A.newListing && <View style={{ flexDirection: 'row', marginTop: 4 }}><Badge text={`🆕 ${A.newListing.badge}`} color={C.purple} /></View>}
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8, gap: 10 }}>
          <PricePulse value={price}><Text style={styles.price}>{inr(price)}</Text></PricePulse>
          <View style={{ backgroundColor: tone(chg) + '26', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
            <Text style={{ color: tone(chg), fontWeight: '800' }}>{chg >= 0 ? '▲' : '▼'} {signed(chg)}</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 10 }}>
          <View style={{ flex: 1 }}><LiveLabel st={st} at={q?.at || A.asOf} /></View>
          {ctx.onPaper && <PressScale onPress={() => ctx.onPaper(A, price)} style={{ backgroundColor: C.blue, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 9 }}><Text style={{ color: C.onAccent, fontWeight: '800', fontSize: 13 }}>Paper trade</Text></PressScale>}
        </View>
      </Hero>
      </Animated.View>
      <Animated.View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, top: Math.max(0, fullH - SLIM), opacity: slimOp }}>
        <Hero tone={chg >= 0 ? 'up' : 'down'} style={{ height: SLIM, paddingVertical: 0, paddingHorizontal: 14, borderRadius: 18, justifyContent: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text style={{ color: C.text, fontWeight: '800', fontSize: 15, flex: 1 }} numberOfLines={1}>{A.symbol.replace(/\.(NS|BO)$/, '')}</Text>
            <PricePulse value={price}><Text style={{ color: C.text, fontWeight: '800', fontSize: 18 }}>{inr(price)}</Text></PricePulse>
            <Text style={{ color: tone(chg), fontWeight: '800' }}>{chg >= 0 ? '▲' : '▼'} {signed(chg)}</Text>
          </View>
        </Hero>
      </Animated.View>
      </View>
      <ScrollView ref={tabRef} horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0, marginTop: 12, marginBottom: 6 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
        {tabs.map((t) => (
          <Pressable key={t} onLayout={(e) => { chipX.current[t] = e.nativeEvent.layout.x; }} onPress={() => setTab(t)} style={[styles.tab, tab === t && styles.tabOn]}>
            <Text style={{ color: tab === t ? C.onAccent : C.muted, fontWeight: '700' }}>{t}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 5, marginBottom: 2 }}>
        {tabs.map((t) => <View key={t} style={{ width: tab === t ? 16 : 5, height: 5, borderRadius: 3, backgroundColor: tab === t ? C.blue : C.grid }} />)}
      </View>
      </Animated.View>
    </View>
  );
}

/** Checks a published pick passed, and the strongest reasons against it */
function GateList({ gates, against }) {
  return (
    <View style={{ marginTop: 6 }}>
      <Text style={{ color: C.text, fontWeight: '700', fontSize: 12 }}>Checks passed before it reached the home page</Text>
      {gates.map((g, i) => <Text key={i} style={[styles.small, { color: g.ok ? C.green : C.red }]}>{g.ok ? '✓' : '✗'} {g.name}</Text>)}
      {against?.length > 0 && (
        <>
          <Text style={{ color: C.text, fontWeight: '700', fontSize: 12, marginTop: 4 }}>Reasons against (no pick is perfect)</Text>
          {against.map((a, i) => <Text key={i} style={[styles.small, { color: C.amber }]}>• {a}</Text>)}
        </>
      )}
    </View>
  );
}

/** Position size and trading costs for the user's risk per trade (set in More → Risk per trade) */
export function SizeBox({ plan, kind = 'intraday' }) {
  const [risk] = useStored('riskPerTrade', 1000);
  if (!plan || plan.entry == null || plan.stop == null || !['BUY', 'SELL'].includes(plan.side)) return null;
  const z = sizePlan(plan, risk, kind);
  if (!z) return null;
  if (!z.qty) return <Text style={[styles.small, { marginTop: 6 }]}>With ₹{risk} risk per trade you can't buy even 1 share here (risk per share ₹{fx(z.perShare)}). Change it in More → Risk per trade.</Text>;
  return (
    <View style={{ marginTop: 8, backgroundColor: C.card2, borderRadius: 8, padding: 8 }}>
      <Text style={{ color: C.text, fontWeight: '700', fontSize: 12 }}>If you risk ₹{risk.toLocaleString('en-IN')} on this trade</Text>
      <Text style={[styles.small, { lineHeight: 16 }]}>
        Quantity {z.qty} shares · money needed {inr(z.capital)}{kind === 'intraday' ? ' (less with intraday margin)' : ''}{'\n'}
        Costs (brokerage, STT, charges, slippage) about ₹{Math.round(z.cost)} = {fx(z.costR)}R{'\n'}
        At Target 1 you keep about ₹{Math.round(z.netT1 ?? 0)} · at the stop you lose about ₹{Math.round(z.netLoss)}
      </Text>
      {z.costR > 0.25 && <Text style={[styles.small, { color: C.amber }]}>Costs eat a big part of this trade. A wider stop or bigger size isn't the fix; consider skipping it.</Text>}
    </View>
  );
}

/** The levels published by the morning scan, so the home page and this page never disagree silently */
function MorningPlanCard({ m, live }) {
  if (!m?.p) return null;
  const p = m.p, near = (a, b) => isFinite(a) && isFinite(b) && Math.abs(a - b) < 0.051;
  const sameES = live && near(live.entry, p.entry) && near(live.stop, p.stop), same = sameES && near(live.targets?.[0], p.targets?.[0]);
  return (
    <Card title={`Morning ${m.kind} plan · tracked (from the ${m.at ? new Date(m.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : 'morning'} scan)`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}><Badge text={p.side} color={sideColor(p.side)} />{!p.model && <QualityTag q={p.quality} small />}</View>
      <Row k="Entry" v={inr(p.entry)} color="#60a5fa" />
      <Row k="Stop-loss" v={inr(p.stop)} color="#f97316" />
      {p.targets?.map((t, i) => <Row key={i} k={`Target ${i + 1}`} v={inr(t)} color="#a3e635" />)}
      <Text style={[styles.small, { marginTop: 4, color: same ? C.green : C.amber }]}>
        {same ? '✓ The live re-analysis below gives the same levels.'
          : sameES ? '✓ Entry and stop match the live re-analysis. Targets differ slightly: on the phone the expected range also uses the neural-network models and global cues.'
          : 'The live re-analysis below uses newer data (today\'s open, live price, 15-min chart), so its levels can differ. Only these morning levels count in the track record.'}
      </Text>
      {p.wonOf?.of > 0 && <Text style={[styles.small, { color: C.text, marginTop: 4 }]}>Won {p.wonOf.won} of {p.wonOf.of} similar past trades{p.netAvgR != null ? ` · after costs ${p.netAvgR > 0 ? '+' : ''}${p.netAvgR}R a trade` : ''}</Text>}
      {p.gates?.length > 0 && <GateList gates={p.gates} against={p.against} />}
      <SizeBox plan={p} kind={m.kind === 'swing' ? 'swing' : 'intraday'} />
    </Card>
  );
}

function ExtrasCard({ E }) {
  if (!E || (!E.delivery && !E.fo && !E.deals)) return null;
  return (
    <Card title="Delivery, F&O & big deals (NSE end-of-day)">
      {E.delivery && <Row k={`Delivery % (last session; ${E.delivery.days}-day avg)`} v={`${E.delivery.pct}% · avg ${E.delivery.avg}%`} color={E.delivery.pct > Math.max(45, E.delivery.avg * 1.15) ? C.green : E.delivery.pct < 25 ? C.amber : C.text} />}
      {E.delivery && <Text style={styles.small}>High delivery = shares actually taken home (conviction); low = mostly intraday churn. Trend: {E.delivery.trend > 0.05 ? 'rising' : E.delivery.trend < -0.05 ? 'falling' : 'steady'}.</Text>}
      {E.fo && (
        <>
          <Row k={`F&O build-up (${E.fo.date || ''})`} v={E.fo.buildup || 'No clear build-up'} color={E.fo.s > 0 ? C.green : E.fo.s < 0 ? C.red : C.text} />
          <Row k="Futures OI change" v={signed(E.fo.oiChgPct)} />
          {E.fo.pcr != null && <Row k={`Put/Call ratio (expiry ${E.fo.expiry || ''})`} v={`${E.fo.pcr}`} color={E.fo.pcr > 1.2 ? C.green : E.fo.pcr < 0.7 ? C.red : C.text} />}
          {E.fo.maxPain != null && <Row k="Max pain" v={inr(E.fo.maxPain)} />}
          {E.fo.putWall != null && <Row k="Highest put OI (support)" v={inr(E.fo.putWall)} color={C.green} />}
          {E.fo.callWall != null && <Row k="Highest call OI (resistance)" v={inr(E.fo.callWall)} color={C.red} />}
        </>
      )}
      {E.deals && <Row k="Bulk / block deals (latest)" v={`net ${E.deals.netValueCr > 0 ? 'buy' : 'sell'} ₹${Math.abs(E.deals.netValueCr)} Cr`} color={E.deals.netValueCr > 0 ? C.green : C.red} />}
      {E.deals?.deals?.slice(0, 3).map((d, i) => <Text key={i} style={styles.small}>• {d.kind}: {d.client} {d.side.toLowerCase()} {d.qty?.toLocaleString('en-IN')} @ ₹{d.price}</Text>)}
    </Card>
  );
}

function RangeHero({ R }) {
  return (
    <Card title={`Expected range · ${dayName(R.targetDate)}`}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <View><Text style={styles.muted}>LOW</Text><Text style={[styles.big, { color: C.red }]}>{inr(R.low)}</Text><Text style={styles.small}>{signed((R.low / R.anchor - 1) * 100)}</Text></View>
        <View style={{ alignItems: 'flex-end' }}><Text style={styles.muted}>HIGH</Text><Text style={[styles.big, { color: C.green }]}>{inr(R.high)}</Text><Text style={styles.small}>{signed((R.high / R.anchor - 1) * 100)}</Text></View>
      </View>
      <Text style={[styles.small, { marginTop: 8 }]}>Wide band: {inr(R.wideLow)} – {inr(R.wideHigh)} · anchored on {R.anchorType} {inr(R.anchor)}</Text>
    </Card>
  );
}

function planLevels(plan, R) {
  const L = [{ price: R.high, color: C.green, label: 'Exp H' }, { price: R.low, color: C.red, label: 'Exp L' }];
  if (plan?.entry) L.push({ price: plan.entry, color: '#60a5fa', label: 'Entry' });
  if (plan?.stop) L.push({ price: plan.stop, color: '#f97316', label: 'Stop' });
  if (plan?.targets?.[0]) L.push({ price: plan.targets[0], color: '#a3e635', label: 'T1' });
  return L;
}

// Intraday plans can only be entered 9:30–11:30 AM; after that, while the market is open, the plan has expired for the day.
function entryWindowClosed(plan) {
  if (!/^Intraday/.test(plan.kind || '') || plan.entry == null || !['BUY', 'SELL'].includes(plan.side)) return false;
  if (marketStatus().state !== 'open') return false;
  const t = istNow(), m = t.getUTCHours() * 60 + t.getUTCMinutes();
  return m >= 690;
}

export function PlanCard({ plan, compact, bt, share, tracked }) {
  const [why, setWhy] = useState(false);
  const sc = sideColor(plan.side);
  return (
    <Card title={`${plan.kind} plan${tracked === false ? ' · live update (not tracked)' : ''}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <Badge text={plan.side} color={sc} />
        <Text style={{ color: C.text, fontWeight: '700', flexShrink: 1, flex: 1 }}>{plan.headline}</Text>
        {share && plan.entry != null && (
          <Pressable hitSlop={8} onPress={() => shareSetup({ ...share, plan, kind: plan.kind })} style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, backgroundColor: C.card2 }}>
            <Text style={{ color: C.blue, fontSize: 12, fontWeight: '700' }}>Share</Text>
          </Pressable>
        )}
      </View>
      {plan.quality != null && (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 }}><Text style={styles.small}>Setup quality</Text><QualityTag q={plan.quality} small /></View>
          <ScoreBar label={plan.tech != null ? `technical ${Math.round(plan.tech)} · sentiment ${Math.round(plan.sentiment)}` : ''} value={plan.quality * 2 - 100} />
        </>
      )}
      {plan.filtered && <Text style={[styles.small, { color: C.amber, marginBottom: 4 }]}>⏸ {plan.filtered}</Text>}
      {entryWindowClosed(plan) && <Text style={[styles.small, { color: C.amber, marginBottom: 4 }]}>⌛ Expired for today: the entry window (9:30–11:30 AM) has passed. Don't open a new trade; manage any open one with its stop and square off by 3:15 PM.</Text>}
      {plan.entry != null && <Row k="Entry" v={plan.entryZone ? `${inr(plan.entryZone[0])} – ${inr(plan.entryZone[1])}` : inr(plan.entry)} color="#60a5fa" />}
      {plan.stop != null && <Row k={plan.side === 'AVOID' ? 'Exit / stop for holders' : 'Stop-loss'} v={inr(plan.stop)} color="#f97316" />}
      {plan.targets?.map((t, i) => <Row key={i} k={`Target ${i + 1}`} v={inr(t)} color="#a3e635" />)}
      {plan.rr != null && <Row k="Reward : risk (to T1)" v={`${fx(plan.rr, 1)} : 1`} color={plan.rr >= 1.5 ? C.green : C.amber} />}
      {plan.trigger != null && <Row k="Trend-change trigger (close above)" v={inr(plan.trigger)} />}
      {plan.breakoutUp != null && !compact && <Row k="Breakout above / breakdown below" v={`${inr(plan.breakoutUp)} / ${inr(plan.breakdown)}`} />}
      {plan.cpr && <Row k={`CPR${plan.narrowCpr ? ' (narrow → trending day likely)' : ''}`} v={`${fmt(plan.cpr.BC)} – ${fmt(plan.cpr.TC)}`} />}
      {!compact && <SizeBox plan={plan} kind={/^Swing/.test(plan.kind || '') ? 'swing' : 'intraday'} />}
      <Text style={[styles.small, { marginTop: 6, lineHeight: 16 }]}>{plan.note}</Text>
      {(plan.timing || plan.horizon) && <Text style={[styles.small, { lineHeight: 16 }]}>⏱ {plan.timing || plan.horizon}</Text>}
      {bt && (
        <View style={{ marginTop: 8, backgroundColor: C.card2, borderRadius: 8, padding: 8 }}>
          <Text style={{ color: C.text, fontWeight: '700', fontSize: 12 }}>Backtest of these rules on this stock{bt.days ? ` (${bt.days} sessions)` : ''}</Text>
          {bt.note && !bt.trades ? <Text style={styles.small}>{bt.note}</Text> : bt.trades ? (
            <Text style={[styles.small, { lineHeight: 16 }]}>
              {bt.trades} trades · win rate {fmt(bt.winRate, 0)}% · hit Target 1 {fmt(bt.t1HitRate, 0)}% · avg {bt.avgR > 0 ? '+' : ''}{fmt(bt.avgR)}R per trade · profit factor {isFinite(bt.profitFactor) ? fmt(bt.profitFactor) : '∞'} · worst losing streak {bt.maxLosingStreak}
            </Text>
          ) : <Text style={styles.small}>Too few signals to test.</Text>}
          <Text style={[styles.small, { color: bt.avgR > 0.05 ? C.green : bt.avgR < -0.05 ? C.red : C.amber }]}>{bt.trades ? (bt.avgR > 0.05 ? 'Positive historical edge on this stock.' : bt.avgR < -0.05 ? 'These rules have lost money on this stock — treat with caution.' : 'Roughly break-even historically.') : ''}</Text>
        </View>
      )}
      {plan.checks?.length > 0 && !compact && (
        <>
          <Pressable onPress={() => setWhy(!why)}><Text style={{ color: C.blue, marginTop: 8, fontSize: 12 }}>{why ? 'Hide' : 'Show'} the {plan.checks.length} checks behind this plan {why ? '▲' : '▼'}</Text></Pressable>
          {why && plan.checks.map((c) => (
            <View key={c.name} style={styles.sigRow}>
              <Text style={{ color: c.s > 0 ? C.green : c.s < 0 ? C.red : C.muted, width: 18 }}>{c.s > 0 ? '▲' : c.s < 0 ? '▼' : '●'}</Text>
              <View style={{ flex: 1 }}><Text style={{ color: C.text, fontSize: 12, fontWeight: '600' }}>{c.name}{c.group === 'Sentiment' ? ' (sentiment)' : ''}</Text><Text style={styles.small}>{c.why}</Text></View>
            </View>
          ))}
        </>
      )}
    </Card>
  );
}

function ModelsCard({ R }) {
  const N = R.neural;
  if (!N || N.error || !N.models) return null;
  const rows = Object.entries(N.models);
  const best = rows.reduce((b, [k, m]) => (m.maeUp + m.maeDn < b[1] ? [k, m.maeUp + m.maeDn] : b), ['', Infinity])[0];
  return (
    <Card title="Model comparison — expected high/low">
      <Text style={[styles.small, { marginBottom: 6 }]}>Average error on the last {N.testDays} sessions, which no model saw during training. Lower is better.</Text>
      <View style={styles.row}><Text style={[styles.muted, { flex: 2 }]}>Model</Text><Text style={[styles.muted, { flex: 1, textAlign: 'right' }]}>High err</Text><Text style={[styles.muted, { flex: 1, textAlign: 'right' }]}>Low err</Text></View>
      {rows.map(([k, m]) => (
        <View key={k} style={styles.row}>
          <Text style={{ flex: 2, color: k === best ? C.green : C.text, fontWeight: k === best ? '800' : '400', fontSize: 12 }}>{k}{k === best ? ' ★' : ''}</Text>
          <Text style={{ flex: 1, textAlign: 'right', color: C.text, fontSize: 12 }}>{fx(m.maeUp, 2)}%</Text>
          <Text style={{ flex: 1, textAlign: 'right', color: C.text, fontSize: 12 }}>{fx(m.maeDn, 2)}%</Text>
        </View>
      ))}
      <Text style={[styles.small, { marginTop: 6 }]}>{N.chosen} joins the blend {N.beatsRidge ? 'with a large weight (it beat ridge regression)' : 'with a small weight (ridge was more accurate here)'}. Networks are trained on this phone from scratch for every analysis.</Text>
    </Card>
  );
}

function Overview({ A, W, morning }) {
  const pos = A.signals.filter((s) => s.signal > 0).length, neg = A.signals.filter((s) => s.signal < 0).length;
  const m = A.mood, G = A.global;
  return (
    <>
      <RangeHero R={A.range} />
      {morning && <MorningPlanCard m={morning} live={morning.kind === 'swing' ? A.plans.swing : A.plans.intraday} />}
      <PlanCard plan={A.plans.intraday} compact tracked={morning ? false : undefined} share={{ sym: A.symbol.replace(/\.(NS|BO)$/, ''), name: A.name, price: A.price }} />
      <Card title={`Overall: ${A.combinedLabel}`}>
        <ScoreBar label="Overall" value={A.combined} />
        <ScoreBar label={`Technical · ${A.techLabel}`} value={A.techScore} />
        <ScoreBar label={`News · ${A.news.label}`} value={A.newsScore} />
        <ScoreBar label="Global cues" value={A.globalScore} />
        <ScoreBar label="Market mood" value={(m.score || 0) * 100} />
        <ScoreBar label="Fundamentals" value={A.fund.score} />
      </Card>
      {A.intraday.length > 5 && (
        <Card title="Latest session (5-min) with levels">
          <IntradayChart bars={A.intraday} vwap={A.vwapLine} levels={planLevels(A.plans.intraday, A.range)} width={W} />
          <Text style={styles.small}><Text style={{ color: C.blue }}>━ price </Text><Text style={{ color: C.amber }}>┅ VWAP</Text> · drag to inspect</Text>
        </Card>
      )}
      <Card title="Key points">
        <Text style={styles.bullet}>• {pos} bullish vs {neg} bearish of {A.signals.length} indicators</Text>
        {G?.cue && <Text style={styles.bullet}>• Global cues point to a {signed(G.cue.gapPct)} opening move</Text>}
        {G?.topCountries?.length > 0 && <Text style={styles.bullet}>• Most linked foreign markets: {G.topCountries.slice(0, 3).map((t) => `${t.flag} ${t.name}`).join(', ')}</Text>}
        <Text style={styles.bullet}>• News (7 days): {A.news.pos} positive, {A.news.neg} negative, {A.news.neu} neutral</Text>
        {m.nifty1d != null && <Text style={styles.bullet}>• Nifty {signed(m.nifty1d)} last session, {signed(m.nifty5d)} over 5 days</Text>}
        {m.vix != null && <Text style={styles.bullet}>• India VIX {fx(m.vix, 2)} — {m.vixLabel}</Text>}
        {A.patterns.length > 0 && <Text style={styles.bullet}>• Candles: {A.patterns.join(', ')}</Text>}
        {A.support.length > 0 && <Text style={styles.bullet}>• Supports: {A.support.map((s) => inr(s.price, 0)).join(', ')}</Text>}
        {A.resistance.length > 0 && <Text style={styles.bullet}>• Resistances: {A.resistance.map((s) => inr(s.price, 0)).join(', ')}</Text>}
        <Text style={styles.bullet}>• Price source: {A.check.primary}</Text>
      </Card>
    </>
  );
}

function LevelsTab({ R, A, W, morning }) {
  const rows = Object.entries(R.estimates).map(([name, [low, high]]) => ({ name, low, high }));
  rows.push({ name: 'Blended estimate', low: R.low, high: R.high, bold: true });
  const ml = R.ml || {};
  return (
    <>
      <RangeHero R={R} />
      {A.corpActions?.length > 0 && <Card><Text style={{ color: C.amber }}>⚠ Corporate action: {A.corpActions.map((a) => `${a.purpose} — ex-date ${a.exDate}`).join(', ')}. Prices adjust on the ex-date; levels computed before it won't apply after.</Text></Card>}
      {morning && <MorningPlanCard m={morning} live={morning.kind === 'swing' ? A.plans.swing : A.plans.intraday} />}
      <PlanCard plan={A.plans.intraday} bt={A.backtest.intraday} tracked={morning ? false : undefined} share={{ sym: A.symbol.replace(/\.(NS|BO)$/, ''), name: A.name, price: A.price }} />
      <PlanCard plan={A.plans.swing} bt={A.backtest.swing} tracked={morning ? false : undefined} share={{ sym: A.symbol.replace(/\.(NS|BO)$/, ''), name: A.name, price: A.price }} />
      <ExtrasCard E={A.extras} />
      {A.plans.exits.length > 0 && (
        <Card title="Entry / exit signals right now">
          {A.plans.exits.map((e, i) => <Text key={i} style={[styles.bullet, { color: e.bad ? C.amber : C.green }]}>{e.bad ? '⚠' : '✓'} {e.text}</Text>)}
        </Card>
      )}
      <ModelsCard R={R} />
      <Card title="Range methods, blended">
        <RangeBars rows={rows} anchor={R.anchor} width={W} />
        {Object.entries(R.weights).filter(([k]) => R.estimates[k]).map(([k, w]) => <Row key={k} k={k} v={`${(w * 100).toFixed(0)}% weight`} />)}
      </Card>
      <Card title="Inputs">
        <Row k="Previous close" v={inr(R.prevClose)} />
        {R.cueGapPct ? <Row k="Global-cue shift (pre-open)" v={signed(R.cueGapPct)} color={tone(R.cueGapPct)} /> : null}
        {R.gapPct != null && <Row k="Opening gap" v={signed(R.gapPct)} color={tone(R.gapPct)} />}
        {R.realized && <><Row k="Today's high so far" v={inr(R.realized.high)} /><Row k="Today's low so far" v={inr(R.realized.low)} /></>}
        <Row k="ATR (14)" v={inr(R.atr)} />
        <Row k="Daily volatility σ" v={`${fx(R.sigmaPct, 2)}%`} />
      </Card>
      <Card title="How accurate has it been?">
        {ml.maeUp != null ? (
          <Text style={styles.bullet}>
            On the last {ml.testDays} sessions (not used for training), the ML model was off by {fx(ml.maeUp, 2)}% on the high and {fx(ml.maeDn, 2)}% on the low on average, versus {fx(ml.naiveUp, 2)}% for a naive "same as yesterday" guess. The wide band contained the real high {fx(ml.covUp, 0)}% and the low {fx(ml.covDn, 0)}% of the time.
          </Text>
        ) : <Text style={styles.muted}>ML model unavailable: {ml.error}</Text>}
      </Card>
      <Card title="Fibonacci retracement (6 months)">
        <Text style={styles.small}>Swing {A.fib.upMove ? 'up' : 'down'} from {inr(A.fib.upMove ? A.fib.lo : A.fib.hi)} to {inr(A.fib.upMove ? A.fib.hi : A.fib.lo)}</Text>
        {A.fib.levels.map((l) => <Row key={l.ratio} k={`${(l.ratio * 100).toFixed(1)}%`} v={inr(l.price)} color={Math.abs(l.price / A.price - 1) < 0.01 ? C.amber : C.text} />)}
      </Card>
      {R.pivots && <Card title="Pivot levels">
        <View style={styles.row}>{['', 'Classic', 'Fibonacci', 'Camarilla'].map((h) => <Text key={h} style={[styles.muted, { flex: 1, textAlign: 'right' }]}>{h}</Text>)}</View>
        {['R3', 'R2', 'R1', 'P', 'S1', 'S2', 'S3'].map((lv) => (
          <View key={lv} style={styles.row}>
            <Text style={{ flex: 1, textAlign: 'right', color: lv[0] === 'R' ? C.green : lv[0] === 'S' ? C.red : C.text }}>{lv}</Text>
            {['Classic', 'Fibonacci', 'Camarilla'].map((t) => <Text key={t} style={{ flex: 1, textAlign: 'right', color: C.text }}>{fmt(R.pivots?.[t]?.[lv], 1)}</Text>)}
          </View>
        ))}
      </Card>}
    </>
  );
}

const OVERLAYS = [['ma', 'Moving avgs'], ['bb', 'Bollinger'], ['ichimoku', 'Ichimoku'], ['supertrend', 'Supertrend'], ['sar', 'Parabolic SAR'], ['levels', 'Entry/Exit levels']];

function ChartTab({ A, W }) {
  const [p, setP] = useState(126);
  const [show, setShow] = useState({ ma: true, levels: true });
  const [planKind, setPlanKind] = useState('intraday');
  const n = A.bars.length, s = Math.max(0, n - p);
  const Is = useMemo(() => Object.fromEntries(Object.entries(A.I).map(([k, a]) => [k, Array.isArray(a) ? a.slice(s) : a])), [A, s]);
  const plan = A.plans[planKind];
  const levels = planLevels(plan, A.range).concat(A.support.slice(0, 2).map((x) => ({ price: x.price, color: '#16a34a', label: 'Sup', dash: '2,4' })), A.resistance.slice(0, 2).map((x) => ({ price: x.price, color: '#dc2626', label: 'Res', dash: '2,4' })));
  return (
    <>
      <Card>
        <Chips items={PERIODS.map(([l, d]) => [d, l])} onPress={setP} active={p} />
        <View style={{ height: 8 }} />
        <ProCandleChart bars={A.bars.slice(s)} I={Is} show={show} levels={levels} width={W} height={320} />
        <Text style={styles.small}>Touch and drag on the chart to read any day's open/high/low/close/volume.</Text>
        <Text style={[styles.muted, { marginTop: 10 }]}>Overlays</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          {OVERLAYS.map(([k, l]) => (
            <Pressable key={k} onPress={() => setShow({ ...show, [k]: !(show[k] ?? (k === 'levels')) })} style={[styles.chip, (show[k] ?? (k === 'levels')) && { backgroundColor: C.blue }]}>
              <Text style={{ color: (show[k] ?? (k === 'levels')) ? C.onAccent : C.text, fontSize: 12 }}>{l}</Text>
            </Pressable>
          ))}
        </View>
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
          {[['intraday', 'Intraday levels'], ['swing', 'Swing levels']].map(([k, l]) => (
            <Pressable key={k} onPress={() => setPlanKind(k)} style={[styles.chip, planKind === k && { backgroundColor: C.card2, borderWidth: 1, borderColor: C.blue }]}>
              <Text style={{ color: (show[k] ?? (k === 'levels')) ? C.onAccent : C.text, fontSize: 12 }}>{l}</Text>
            </Pressable>
          ))}
        </View>
        {show.ma && <Text style={[styles.small, { marginTop: 6 }]}><Text style={{ color: C.amber }}>━ SMA20 </Text><Text style={{ color: C.blue }}>━ SMA50 </Text><Text style={{ color: C.purple }}>━ SMA200</Text></Text>}
        {show.ichimoku && <Text style={styles.small}><Text style={{ color: '#f472b6' }}>━ Tenkan </Text><Text style={{ color: '#38bdf8' }}>━ Kijun </Text>▒ cloud</Text>}
      </Card>
      <Card title={`RSI (14): ${fx(A.I.rsi[n - 1], 1)}`}>
        <LineChart data={Is.rsi} width={W} min={0} max={100} bands={[{ v: 70, color: C.red }, { v: 30, color: C.green }]} />
      </Card>
      <Card title="MACD histogram">
        <LineChart data={Is.macdHist} width={W} bars />
      </Card>
      <Card title={`Stochastic %K: ${fx(A.I.stochK[n - 1], 0)} · Williams %R: ${fx(A.I.willr[n - 1], 0)}`}>
        <LineChart data={Is.stochK} width={W} min={0} max={100} color={C.amber} bands={[{ v: 80, color: C.red }, { v: 20, color: C.green }]} />
      </Card>
      <Card title={`ADX: ${fx(A.I.adx[n - 1], 0)} (trend strength)`}>
        <LineChart data={Is.adx} width={W} min={0} color={C.purple} bands={[{ v: 25, color: C.muted, label: '25' }]} />
      </Card>
    </>
  );
}

function IndicatorsTab({ A }) {
  const groups = [
    ['Trend', ['Price vs SMA20', 'Price vs SMA50', 'Price vs SMA200', 'SMA50 vs SMA200', 'EMA 9/21', 'EMA 50/200', 'Supertrend (10,3)', 'Ichimoku cloud', 'Parabolic SAR', 'ADX (14)', 'Aroon (25)', 'Heikin-Ashi (3 bars)']],
    ['Momentum', ['RSI (14)', 'MACD (12,26,9)', 'Stochastic (14,3)', 'Williams %R (14)', 'ROC (12)', 'CCI (20)']],
    ['Volatility & breakouts', ['Bollinger %B', 'Keltner channel', 'Donchian (20) breakout']],
    ['Volume & money flow', ['OBV (20-day)', 'Volume vs 20D avg', 'MFI (14)', 'Chaikin Money Flow', 'VWAP (20-day)']],
  ];
  const byName = Object.fromEntries(A.signals.map((x) => [x.name, x]));
  const pos = A.signals.filter((s) => s.signal > 0).length, neg = A.signals.filter((s) => s.signal < 0).length;
  return (
    <>
      <Card title={`${A.signals.length} indicators · ${A.techLabel} (${A.techScore > 0 ? '+' : ''}${fx(A.techScore, 0)})`}>
        <Text style={styles.muted}>{pos} bullish · {neg} bearish · {A.signals.length - pos - neg} neutral</Text>
        <ScoreBar label="Technical score" value={A.techScore} />
      </Card>
      {groups.map(([g, names]) => (
        <Card key={g} title={g}>
          {names.map((nm) => byName[nm]).filter(Boolean).map((x) => (
            <View key={x.name} style={styles.sigRow}>
              <Text style={{ color: x.signal > 0 ? C.green : x.signal < 0 ? C.red : C.muted, width: 18 }}>{x.signal > 0 ? '▲' : x.signal < 0 ? '▼' : '●'}</Text>
              <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: '600' }}>{x.name}</Text><Text style={styles.small}>{x.note}</Text></View>
              <Text style={{ color: C.text }}>{x.value}</Text>
            </View>
          ))}
        </Card>
      ))}
    </>
  );
}

function GlobalTab({ A, W }) {
  const G = A.global;
  if (!G) return <Card><Text style={styles.muted}>Global market data couldn't be loaded right now. Pull down to retry.</Text></Card>;
  const nm = A.name.split(' ')[0];
  const fmtR = (r) => `${r.flag} ${r.name}`;
  return (
    <>
      {G.cue && (
        <Card title="Overnight global cue → expected opening move">
          <Text style={[styles.big, { color: tone(G.cue.gapPct) }]}>{signed(G.cue.gapPct)}</Text>
          <Text style={styles.small}>Predicted gap at the next open from markets that closed after NSE (US, Europe, crude, VIX). Model trained on {G.cue.days} days; explains {fx(G.cue.r2Test * 100, 0)}% of opening gaps on unseen days. Typical gap size: {fx(G.cue.avgAbsGapPct, 2)}%.</Text>
          {G.cue.contrib.map((c) => <Row key={c.sym} k={`${c.name} (${signed(c.move)})`} v={`${signed(c.effect)} effect`} color={tone(c.effect)} />)}
        </Card>
      )}
      <Card title="Indian market link">
        {G.india.map((r) => (
          <View key={r.sym} style={{ marginBottom: 8 }}>
            <Text style={{ color: C.text, fontWeight: '700' }}>{fmtR(r)}{r.sector ? ' (sector)' : ''} <Text style={{ color: tone(r.lastMove), fontWeight: '400' }}>{signed(r.lastMove)} on {r.lastDate}</Text></Text>
            <Text style={styles.small}>Beta {fx(r.beta, 2)} · correlation {fx(r.corr, 2)} — if it falls 1%, {nm} has typically moved {signed(-r.beta)}. On its big down days {nm} fell {fx(r.downFellPct, 0)}% of the time (avg {signed(r.downAvg)}).</Text>
          </View>
        ))}
      </Card>
      <Card title="What-if scenarios">
        {G.scenarios.map((sc) => <Row key={sc.label} k={sc.label} v={`${nm} ≈ ${signed(sc.effect)}`} color={tone(sc.effect)} />)}
      </Card>
      <Card title="Which countries' markets affect this stock">
        <Text style={[styles.small, { marginBottom: 6 }]}>Correlation of {nm}'s daily return with each market (2 years). US & Europe use the previous night's move, since they trade after NSE closes.</Text>
        <HBars width={W} rows={G.intl.slice(0, 12).map((r) => ({ label: `${r.flag} ${r.name}`, value: r.corr }))} />
      </Card>
      <Card title="Global markets now">
        {G.intl.map((r) => (
          <View key={r.sym} style={styles.sigRow}>
            <Text style={{ width: 26 }}>{r.flag}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ color: C.text, fontWeight: '600' }}>{r.name} <Text style={styles.small}>· {r.country}</Text></Text>
              <Text style={styles.small}>{r.align === 'prev' ? 'Overnight cue' : 'Same session'} · β {fx(r.beta, 2)} · implied {signed(r.impliedPct)}{r.fresh ? ' · not yet priced in' : ''}</Text>
            </View>
            <Text style={{ color: tone(r.lastMove), fontWeight: '700' }}>{signed(r.lastMove)}</Text>
          </View>
        ))}
      </Card>
      <Card title="3-month performance comparison">
        <MultiLineChart series={G.compare} width={W} />
      </Card>
    </>
  );
}

function DataTab({ A }) {
  const k = A.check;
  const t = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  return (
    <>
      <Card title="Price cross-check">
        <Row k="NSE official (NSE MCP)" v={k.nse ? `${inr(k.nse.price)} · ${k.nse.time?.replace('T', ' ').slice(0, 16)} IST` : `unavailable${k.nseError ? ` (${k.nseError})` : ''}`} color={k.nse ? C.green : C.amber} />
        <Row k="BSE (via Yahoo .BO)" v={k.bse ? `${inr(k.bse.price)}${k.bseVsNse != null ? ` · ${signed(k.bseVsNse)} vs NSE` : ''}` : 'unavailable'} />
        <Row k="Yahoo Finance (NSE)" v={k.yahoo?.price ? `${inr(k.yahoo.price)}${k.yahooVsNse != null ? ` · ${signed(k.yahooVsNse)} vs NSE` : ''} · ${t(k.yahoo.time)}` : '—'} />
        <Row k="Price used in the app" v={inr(k.price)} color={C.blue} />
        <Text style={[styles.small, { marginTop: 6 }]}>Source: {k.primary}</Text>
      </Card>
      <Card title="Daily history">
        <Row k="Days verified against NSE bhavcopy" v={`${k.overlap}`} />
        <Row k="Days replaced with official NSE OHLC" v={`${k.historyDaysReplaced}`} />
        <Row k="Newer days added from NSE" v={`${k.historyDaysAdded}`} />
        <Row k="Days where Yahoo differed >0.05%" v={`${k.mismatches.length}`} color={k.mismatches.length ? C.amber : C.green} />
        {k.mismatches.slice(-5).map((m) => <Row key={m.date} k={`  ${m.date}`} v={`Yahoo ${fmt(m.yahoo)} vs NSE ${fmt(m.nse)} (${signed(m.diff)})`} />)}
        {k.splitNote && <Text style={[styles.small, { color: C.amber }]}>{k.splitNote}</Text>}
        {k.commodityNote && <Text style={[styles.small, { color: C.amber }]}>{k.commodityNote}</Text>}
      </Card>
      <Card title="About the sources">
        <Text style={styles.bullet}>• NSE MCP is NSE's official market-data service (launched 2026): live quotes 1–3 min behind real time and the official end-of-day bhavcopy. NSE provides it for educational and research use.</Text>
        <Text style={styles.bullet}>• Yahoo Finance supplies longer history, global indices and fundamentals (~15 min delayed).</Text>
        <Text style={styles.bullet}>• BSE price is shown for comparison; NSE and BSE prices normally differ by a few paise.</Text>
      </Card>
    </>
  );
}

function NewsTab({ A }) {
  const N = A.news;
  return (
    <>
      {A.catalysts?.list?.length > 0 && (
        <Card title="⚡ Catalysts (last 36 hours)">
          {A.catalysts.list.map((c, i) => <Text key={i} style={[styles.bullet, { color: c.dir > 0 ? C.green : c.dir < 0 ? C.red : C.amber }]}>• {c.type}: <Text style={{ color: C.text }}>{c.title}</Text></Text>)}
        </Card>
      )}
      {A.earningsSoon && <Card><Text style={{ color: C.amber }}>📅 Quarterly results expected around {A.earningsSoon} — expect bigger moves; swing entries are paused until after results.</Text></Card>}
      <Card title={`News sentiment: ${N.label} (${N.score > 0 ? '+' : ''}${fx(N.score, 2)})`}>
        <Text style={styles.muted}>{N.articles.length} headlines in 7 days · {N.pos} positive · {N.neg} negative · {N.neu} neutral. Newer headlines count more.</Text>
      </Card>
      {N.articles.map((a, i) => (
        <Pressable key={i} onPress={() => a.link && Linking.openURL(a.link)} style={styles.news}>
          <View style={[styles.dot, { backgroundColor: a.label === 'Positive' ? C.green : a.label === 'Negative' ? C.red : C.muted }]} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.text }}>{a.title}</Text>
            <Text style={styles.small}>{a.source}{a.time ? ` · ${new Date(a.time).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''} · score {a.score > 0 ? '+' : ''}{fx(a.score, 2)}</Text>
          </View>
        </Pressable>
      ))}
    </>
  );
}

function FundTab({ A }) {
  const F = A.fund;
  if (!F.table.length) return <Card><Text style={styles.muted}>Fundamental data isn't available for this symbol right now.</Text></Card>;
  return (
    <>
      <Card title={`Quality / valuation score ${F.score > 0 ? '+' : ''}${fx(F.score, 0)}`}>
        {F.notes.map((n, i) => <Text key={i} style={[styles.bullet, { color: n.ok ? C.green : C.amber }]}>{n.ok ? '✓' : '!'} {n.text}</Text>)}
      </Card>
      <Card>{F.table.map((r) => <Row key={r.label} k={r.label} v={r.value} />)}</Card>
      {A.summary && <Card title="About"><Text style={styles.bullet}>{A.summary}</Text></Card>}
    </>
  );
}

function RiskTab({ A, W }) {
  const r = A.risk;
  return (
    <>
      <Card title="Returns">
        {r.returns.map((x) => <Row key={x.label} k={x.label} v={signed(x.value, 1)} color={tone(x.value)} />)}
      </Card>
      <Card title="Risk">
        <Row k="Annual volatility" v={`${fx(r.vol, 1)}%`} />
        <Row k="Sharpe ratio (1Y)" v={fx(r.sharpe, 2)} />
        <Row k="Max drawdown (1Y)" v={`${fx(r.maxDD, 1)}%`} color={C.red} />
        <Row k="1-day VaR (95%)" v={`${fx(r.var95, 2)}%`} />
        {r.beta != null && <Row k="Beta vs Nifty" v={fx(r.beta, 2)} />}
        {r.corr != null && <Row k="Correlation with Nifty" v={fx(r.corr, 2)} />}
        <Row k="52-week range" v={`${inr(r.lo52, 0)} – ${inr(r.hi52, 0)}`} />
        <Row k="Position in 52W range" v={`${fx(r.pos52, 0)}%`} />
      </Card>
    </>
  );
}

export const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  searchRow: { flexDirection: 'row', paddingHorizontal: 16, paddingTop: 8, gap: 8 },
  search: { flex: 1, backgroundColor: C.card, color: C.text, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 13, fontSize: 15, borderWidth: 1, borderColor: C.grid },
  homeBtn: { backgroundColor: C.card, borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center' },
  sugBox: { marginHorizontal: 16, marginTop: 4, backgroundColor: C.card2, borderRadius: 16, overflow: 'hidden', zIndex: 10 },
  sug: { padding: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.grid },
  sugSym: { color: C.text, fontWeight: '700' },
  tag: { color: C.blue, fontSize: 11, fontWeight: '600' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  h1: { color: C.text, fontSize: 28, fontWeight: '800', marginBottom: 6, letterSpacing: -0.6 },
  h3: { color: C.text, fontSize: 16, fontWeight: '800', marginTop: 24, marginBottom: 4, letterSpacing: -0.2 },
  muted: { color: C.muted, fontSize: 13 },
  small: { color: C.muted, fontSize: 11 },
  err: { color: C.red, marginTop: 14 },
  chip: { backgroundColor: C.card, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: C.grid },
  name: { color: C.text, fontSize: 22, fontWeight: '800', letterSpacing: -0.4 },
  price: { color: C.text, fontSize: 34, fontWeight: '800', letterSpacing: -1 },
  tab: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, backgroundColor: C.card, minHeight: 36, justifyContent: 'center', borderWidth: 1, borderColor: C.grid },
  tabOn: { backgroundColor: C.blue, borderColor: C.blue },
  card: { backgroundColor: C.card, borderRadius: 22, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: C.grid },
  cardTitle: { color: C.text, fontWeight: '800', fontSize: 16, marginBottom: 10, letterSpacing: -0.3 },
  big: { fontSize: 24, fontWeight: '800' },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5, gap: 10 },
  bullet: { color: C.text, fontSize: 13, lineHeight: 20 },
  sigRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.grid, gap: 6 },
  news: { flexDirection: 'row', backgroundColor: C.card, borderRadius: 18, padding: 14, marginBottom: 10, gap: 10, borderWidth: 1, borderColor: C.grid },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
  h2: { color: C.text, fontSize: 19, fontWeight: '800', marginTop: 20, marginBottom: 4, letterSpacing: -0.3 },
  pick: { backgroundColor: C.card, borderRadius: 20, padding: 14, marginTop: 10, borderWidth: 1, borderColor: C.grid },
  kv: { color: C.muted, fontSize: 12 },
  mini: { backgroundColor: C.card2, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6 },
});
