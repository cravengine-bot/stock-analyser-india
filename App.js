import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Keyboard, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { CandleChart, LineChart, RangeBars, ScoreBar } from './src/components/Charts';
import { analyse } from './src/engine/analyse';
import { searchSymbols } from './src/engine/data';
import { C, dayName, fmt, inr, signed, tone } from './src/theme';

const POPULAR = ['RELIANCE', 'TCS', 'HDFCBANK', 'INFY', 'ICICIBANK', 'SBIN', 'TATAMOTORS', 'ITC', 'BHARTIARTL', 'LT'];
const TABS = ['Overview', 'Range', 'Technical', 'News', 'Fundamentals', 'Risk'];
const PERIODS = [['1M', 22], ['3M', 64], ['6M', 126], ['1Y', 250]];

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Main />
    </SafeAreaProvider>
  );
}

function Main() {
  const [q, setQ] = useState('');
  const [sugs, setSugs] = useState([]);
  const [recent, setRecent] = useState([]);
  const [A, setA] = useState(null);
  const [step, setStep] = useState(null);
  const [err, setErr] = useState(null);
  const [tab, setTab] = useState('Overview');
  const [current, setCurrent] = useState(null);

  useEffect(() => {
    AsyncStorage.getItem('recent').then((v) => v && setRecent(JSON.parse(v))).catch(() => {});
  }, []);

  useEffect(() => {
    if (q.length < 2) return setSugs([]);
    const t = setTimeout(() => searchSymbols(q).then(setSugs).catch(() => setSugs([])), 300);
    return () => clearTimeout(t);
  }, [q]);

  const run = useCallback(async (symbol, keepTab = false) => {
    Keyboard.dismiss();
    setSugs([]);
    setErr(null);
    setCurrent(symbol);
    if (!keepTab) setTab('Overview');
    try {
      const res = await analyse(symbol, setStep);
      setA(res);
      setQ('');
      const r = [symbol, ...recent.filter((s) => s !== symbol)].slice(0, 8);
      setRecent(r);
      AsyncStorage.setItem('recent', JSON.stringify(r)).catch(() => {});
    } catch (e) {
      setErr(`${symbol}: ${e.message}`);
    } finally {
      setStep(null);
    }
  }, [recent]);

  const submit = () => {
    const s = q.trim().toUpperCase();
    if (!s) return;
    run(sugs[0]?.symbol || (s.endsWith('.NS') || s.endsWith('.BO') ? s : `${s}.NS`));
  };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <View style={styles.searchRow}>
        <TextInput value={q} onChangeText={setQ} onSubmitEditing={submit} placeholder="Search NSE / BSE stock…" placeholderTextColor={C.muted}
          style={styles.search} autoCapitalize="characters" autoCorrect={false} returnKeyType="search" />
        {A && !step && <Pressable onPress={() => { setA(null); setErr(null); }} style={styles.homeBtn}><Text style={{ color: C.text }}>⌂</Text></Pressable>}
      </View>
      {sugs.length > 0 && (
        <View style={styles.sugBox}>
          {sugs.slice(0, 7).map((s) => (
            <Pressable key={s.symbol} onPress={() => run(s.symbol)} style={styles.sug}>
              <Text style={styles.sugSym}>{s.symbol.replace(/\.(NS|BO)$/, '')} <Text style={styles.tag}>{s.exch}</Text></Text>
              <Text style={styles.muted} numberOfLines={1}>{s.name}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {step ? (
        <View style={styles.center}><ActivityIndicator size="large" color={C.blue} /><Text style={[styles.muted, { marginTop: 12 }]}>{step}</Text></View>
      ) : A ? (
        <Result A={A} tab={tab} setTab={setTab} onRefresh={() => run(current, true)} />
      ) : (
        <Home recent={recent} run={run} err={err} />
      )}
    </SafeAreaView>
  );
}

function Home({ recent, run, err }) {
  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <Text style={styles.h1}>Indian Stock Analyser</Text>
      <Text style={styles.muted}>Technical, sentiment and fundamental analysis with an expected low/high for the day.</Text>
      {err && <Text style={styles.err}>{err}</Text>}
      {recent.length > 0 && <><Text style={styles.h3}>Recent</Text><Chips items={recent.map((s) => [s, s.replace(/\.(NS|BO)$/, '')])} onPress={run} /></>}
      <Text style={styles.h3}>Popular</Text>
      <Chips items={POPULAR.map((s) => [`${s}.NS`, s])} onPress={run} />
      <Text style={[styles.small, { marginTop: 28 }]}>Data from Yahoo Finance (may be delayed ~15 min) and Google News. For education only — not investment advice.</Text>
    </ScrollView>
  );
}

const Chips = ({ items, onPress, active }) => (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
    {items.map(([key, label]) => (
      <Pressable key={key} onPress={() => onPress(key)} style={[styles.chip, active === key && { backgroundColor: C.blue }]}>
        <Text style={{ color: C.text, fontSize: 13 }}>{label}</Text>
      </Pressable>
    ))}
  </View>
);

const Card = ({ title, children, style }) => (
  <View style={[styles.card, style]}>{title && <Text style={styles.cardTitle}>{title}</Text>}{children}</View>
);

const Row = ({ k, v, color }) => (
  <View style={styles.row}><Text style={styles.muted}>{k}</Text><Text style={{ color: color || C.text, fontWeight: '600', flexShrink: 1, textAlign: 'right' }}>{v}</Text></View>
);

function Result({ A, tab, setTab, onRefresh }) {
  const { width } = useWindowDimensions();
  const W = width - 32 - 24;
  const R = A.range;
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => { setRefreshing(true); await onRefresh(); setRefreshing(false); };
  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 16, paddingTop: 4 }}>
        <Text style={styles.name} numberOfLines={1}>{A.name}</Text>
        <Text style={styles.muted}>{A.symbol} · {A.exchange}{A.sector ? ` · ${A.sector}` : ''} · market {A.marketState}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', marginTop: 4 }}>
          <Text style={styles.price}>{inr(A.price)}</Text>
          <Text style={{ color: tone(A.changePct), fontSize: 16, marginLeft: 8, fontWeight: '600' }}>{signed(A.changePct)}</Text>
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0, marginVertical: 8 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
        {TABS.map((t) => (
          <Pressable key={t} onPress={() => setTab(t)} style={[styles.tab, tab === t && styles.tabOn]}>
            <Text style={{ color: tab === t ? '#fff' : C.muted, fontWeight: '600' }}>{t}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 4, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={C.text} />}>
        {tab === 'Overview' && <Overview A={A} W={W} />}
        {tab === 'Range' && <RangeTab R={R} A={A} W={W} />}
        {tab === 'Technical' && <TechTab A={A} W={W} />}
        {tab === 'News' && <NewsTab A={A} />}
        {tab === 'Fundamentals' && <FundTab A={A} />}
        {tab === 'Risk' && <RiskTab A={A} W={W} />}
        <Text style={[styles.small, { marginTop: 8 }]}>Pull down to refresh · {A.asOf.toLocaleTimeString('en-IN')} · Not investment advice.</Text>
      </ScrollView>
    </View>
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

function Overview({ A, W }) {
  const pos = A.signals.filter((s) => s.signal > 0).length, neg = A.signals.filter((s) => s.signal < 0).length;
  const m = A.mood;
  return (
    <>
      <RangeHero R={A.range} />
      <Card title={`Overall: ${A.combinedLabel}`}>
        <ScoreBar label="Overall" value={A.combined} />
        <ScoreBar label={`Technical · ${A.techLabel}`} value={A.techScore} />
        <ScoreBar label={`News · ${A.news.label}`} value={A.newsScore} />
        <ScoreBar label="Market mood" value={(m.score || 0) * 100} />
        <ScoreBar label="Fundamentals" value={A.fund.score} />
      </Card>
      <Card title="Key points">
        <Text style={styles.bullet}>• {pos} bullish vs {neg} bearish of {A.signals.length} indicators</Text>
        <Text style={styles.bullet}>• News (7 days): {A.news.pos} positive, {A.news.neg} negative, {A.news.neu} neutral</Text>
        {m.nifty1d != null && <Text style={styles.bullet}>• Nifty {signed(m.nifty1d)} today, {signed(m.nifty5d)} over 5 days</Text>}
        {m.rel1m != null && <Text style={styles.bullet}>• {m.rel1m > 0 ? 'Outperformed' : 'Underperformed'} Nifty by {Math.abs(m.rel1m).toFixed(1)}% in 1 month</Text>}
        {m.vix != null && <Text style={styles.bullet}>• India VIX {m.vix.toFixed(2)} — {m.vixLabel}</Text>}
        {A.patterns.length > 0 && <Text style={styles.bullet}>• Candles: {A.patterns.join(', ')}</Text>}
        {A.support.length > 0 && <Text style={styles.bullet}>• Supports: {A.support.map((s) => inr(s.price, 0)).join(', ')}</Text>}
        {A.resistance.length > 0 && <Text style={styles.bullet}>• Resistances: {A.resistance.map((s) => inr(s.price, 0)).join(', ')}</Text>}
      </Card>
      {A.intraday.length > 5 && (
        <Card title="Today (5-min)">
          <LineChart data={A.intraday.map((b) => b.c)} width={W} height={140} color={C.blue}
            bands={[{ v: A.range.high, color: C.green, label: 'H' }, { v: A.range.low, color: C.red, label: 'L' }]} />
        </Card>
      )}
    </>
  );
}

function RangeTab({ R, W }) {
  const rows = Object.entries(R.estimates).map(([name, [low, high]]) => ({ name, low, high }));
  rows.push({ name: 'Blended estimate', low: R.low, high: R.high, bold: true });
  const ml = R.ml || {};
  return (
    <>
      <RangeHero R={R} />
      <Card title="Five methods, blended">
        <RangeBars rows={rows} anchor={R.anchor} width={W} />
        {Object.entries(R.weights).filter(([k]) => R.estimates[k]).map(([k, w]) => <Row key={k} k={k} v={`${(w * 100).toFixed(0)}% weight`} />)}
      </Card>
      <Card title="Inputs">
        <Row k="Previous close" v={inr(R.prevClose)} />
        {R.gapPct != null && <Row k="Opening gap" v={signed(R.gapPct)} color={tone(R.gapPct)} />}
        {R.realized && <><Row k="Today's high so far" v={inr(R.realized.high)} /><Row k="Today's low so far" v={inr(R.realized.low)} /></>}
        <Row k="ATR (14)" v={inr(R.atr)} />
        <Row k="Daily volatility σ" v={`${R.sigmaPct.toFixed(2)}%`} />
      </Card>
      <Card title="How accurate has it been?">
        {ml.maeUp != null ? (
          <Text style={styles.bullet}>
            On the last {ml.testDays} sessions (not used for training), the ML model was off by {ml.maeUp.toFixed(2)}% on the high and {ml.maeDn.toFixed(2)}% on the low on average, versus {ml.naiveUp.toFixed(2)}% for a naive "same as yesterday" guess. The wide band contained the real high {ml.covUp.toFixed(0)}% and the low {ml.covDn.toFixed(0)}% of the time.
          </Text>
        ) : <Text style={styles.muted}>ML model unavailable: {ml.error}</Text>}
      </Card>
      <Card title="Pivot levels">
        <View style={styles.row}>{['', 'Classic', 'Fibonacci', 'Camarilla'].map((h) => <Text key={h} style={[styles.muted, { flex: 1, textAlign: 'right' }]}>{h}</Text>)}</View>
        {['R3', 'R2', 'R1', 'P', 'S1', 'S2', 'S3'].map((lv) => (
          <View key={lv} style={styles.row}>
            <Text style={{ flex: 1, textAlign: 'right', color: lv[0] === 'R' ? C.green : lv[0] === 'S' ? C.red : C.text }}>{lv}</Text>
            {['Classic', 'Fibonacci', 'Camarilla'].map((t) => <Text key={t} style={{ flex: 1, textAlign: 'right', color: C.text }}>{fmt(R.pivots[t][lv], 1)}</Text>)}
          </View>
        ))}
      </Card>
    </>
  );
}

function TechTab({ A, W }) {
  const [p, setP] = useState(126);
  const n = A.bars.length, s = Math.max(0, n - p);
  const sl = (k) => A.I[k].slice(s);
  return (
    <>
      <Card>
        <Chips items={PERIODS.map(([l, d]) => [d, l])} onPress={setP} active={p} />
        <CandleChart bars={A.bars.slice(s)} width={W}
          overlays={[{ data: sl('sma20'), color: C.amber }, { data: sl('sma50'), color: C.blue }, { data: sl('sma200'), color: C.purple }]}
          levels={[...A.support.map((x) => ({ price: x.price, color: C.green })), ...A.resistance.map((x) => ({ price: x.price, color: C.red }))]} />
        <Text style={styles.small}><Text style={{ color: C.amber }}>━ SMA20 </Text><Text style={{ color: C.blue }}>━ SMA50 </Text><Text style={{ color: C.purple }}>━ SMA200 </Text>  ┅ support / resistance</Text>
        <Text style={[styles.muted, { marginTop: 10 }]}>RSI (14): {A.I.rsi[n - 1].toFixed(1)}</Text>
        <LineChart data={sl('rsi')} width={W} min={0} max={100} bands={[{ v: 70, color: C.red }, { v: 30, color: C.green }]} />
        <Text style={[styles.muted, { marginTop: 6 }]}>MACD histogram</Text>
        <LineChart data={sl('macdHist')} width={W} bars />
      </Card>
      <Card title={`Indicators · ${A.techLabel} (${A.techScore > 0 ? '+' : ''}${A.techScore.toFixed(0)})`}>
        {A.signals.map((x) => (
          <View key={x.name} style={styles.sigRow}>
            <Text style={{ color: x.signal > 0 ? C.green : x.signal < 0 ? C.red : C.muted, width: 18 }}>{x.signal > 0 ? '▲' : x.signal < 0 ? '▼' : '●'}</Text>
            <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: '600' }}>{x.name}</Text><Text style={styles.small}>{x.note}</Text></View>
            <Text style={{ color: C.text }}>{x.value}</Text>
          </View>
        ))}
      </Card>
    </>
  );
}

function NewsTab({ A }) {
  const N = A.news;
  return (
    <>
      <Card title={`News sentiment: ${N.label} (${N.score > 0 ? '+' : ''}${N.score.toFixed(2)})`}>
        <Text style={styles.muted}>{N.articles.length} headlines in 7 days · {N.pos} positive · {N.neg} negative · {N.neu} neutral. Newer headlines count more.</Text>
      </Card>
      {N.articles.map((a, i) => (
        <Pressable key={i} onPress={() => a.link && Linking.openURL(a.link)} style={styles.news}>
          <View style={[styles.dot, { backgroundColor: a.label === 'Positive' ? C.green : a.label === 'Negative' ? C.red : C.muted }]} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.text }}>{a.title}</Text>
            <Text style={styles.small}>{a.source}{a.time ? ` · ${new Date(a.time).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''} · score {a.score > 0 ? '+' : ''}{a.score.toFixed(2)}</Text>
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
      <Card title={`Quality / valuation score ${F.score > 0 ? '+' : ''}${F.score.toFixed(0)}`}>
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
        <Row k="Annual volatility" v={`${r.vol.toFixed(1)}%`} />
        <Row k="Sharpe ratio (1Y)" v={r.sharpe.toFixed(2)} />
        <Row k="Max drawdown (1Y)" v={`${r.maxDD.toFixed(1)}%`} color={C.red} />
        <Row k="1-day VaR (95%)" v={`${r.var95.toFixed(2)}%`} />
        {r.beta != null && <Row k="Beta vs Nifty" v={r.beta.toFixed(2)} />}
        {r.corr != null && <Row k="Correlation with Nifty" v={r.corr.toFixed(2)} />}
        <Row k="52-week range" v={`${inr(r.lo52, 0)} – ${inr(r.hi52, 0)}`} />
        <Row k="Position in 52W range" v={`${r.pos52.toFixed(0)}%`} />
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  searchRow: { flexDirection: 'row', paddingHorizontal: 16, paddingTop: 8, gap: 8 },
  search: { flex: 1, backgroundColor: C.card, color: C.text, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 15 },
  homeBtn: { backgroundColor: C.card, borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center' },
  sugBox: { marginHorizontal: 16, marginTop: 4, backgroundColor: C.card2, borderRadius: 12, overflow: 'hidden', zIndex: 10 },
  sug: { padding: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.grid },
  sugSym: { color: C.text, fontWeight: '700' },
  tag: { color: C.blue, fontSize: 11, fontWeight: '600' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  h1: { color: C.text, fontSize: 24, fontWeight: '800', marginBottom: 6 },
  h3: { color: C.text, fontSize: 15, fontWeight: '700', marginTop: 22 },
  muted: { color: C.muted, fontSize: 13 },
  small: { color: C.muted, fontSize: 11 },
  err: { color: C.red, marginTop: 14 },
  chip: { backgroundColor: C.card, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16 },
  name: { color: C.text, fontSize: 20, fontWeight: '800' },
  price: { color: C.text, fontSize: 28, fontWeight: '800' },
  tab: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, backgroundColor: C.card, minHeight: 34, justifyContent: 'center' },
  tabOn: { backgroundColor: C.blue },
  card: { backgroundColor: C.card, borderRadius: 14, padding: 12, marginBottom: 12 },
  cardTitle: { color: C.text, fontWeight: '700', fontSize: 15, marginBottom: 8 },
  big: { fontSize: 24, fontWeight: '800' },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5, gap: 10 },
  bullet: { color: C.text, fontSize: 13, lineHeight: 20 },
  sigRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.grid, gap: 6 },
  news: { flexDirection: 'row', backgroundColor: C.card, borderRadius: 12, padding: 12, marginBottom: 8, gap: 10 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
});
