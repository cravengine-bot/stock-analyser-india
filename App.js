import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Keyboard, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { LineChart, RangeBars, ScoreBar } from './src/components/Charts';
import { HBars, IntradayChart, MultiLineChart, ProCandleChart } from './src/components/ProCharts';
import { analyse } from './src/engine/analyse';
import { searchSymbols } from './src/engine/data';
import { C, dayName, fmt, inr, signed, tone } from './src/theme';

const POPULAR = ['RELIANCE', 'TCS', 'HDFCBANK', 'INFY', 'ICICIBANK', 'SBIN', 'TATAMOTORS', 'ITC', 'BHARTIARTL', 'LT'];
const TABS = ['Overview', 'Levels', 'Chart', 'Indicators', 'Global', 'News', 'Fundamentals', 'Risk', 'Data'];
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
        {tab === 'Levels' && <LevelsTab R={R} A={A} W={W} />}
        {tab === 'Chart' && <ChartTab A={A} W={W} />}
        {tab === 'Indicators' && <IndicatorsTab A={A} W={W} />}
        {tab === 'Global' && <GlobalTab A={A} W={W} />}
        {tab === 'News' && <NewsTab A={A} />}
        {tab === 'Fundamentals' && <FundTab A={A} />}
        {tab === 'Risk' && <RiskTab A={A} W={W} />}
        {tab === 'Data' && <DataTab A={A} />}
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

function planLevels(plan, R) {
  const L = [{ price: R.high, color: C.green, label: 'Exp H' }, { price: R.low, color: C.red, label: 'Exp L' }];
  if (plan?.entry) L.push({ price: plan.entry, color: '#60a5fa', label: 'Entry' });
  if (plan?.stop) L.push({ price: plan.stop, color: '#f97316', label: 'Stop' });
  if (plan?.targets?.[0]) L.push({ price: plan.targets[0], color: '#a3e635', label: 'T1' });
  return L;
}

function PlanCard({ plan, compact }) {
  const sideColor = plan.side === 'BUY' ? C.green : plan.side === 'SELL' ? C.red : plan.side === 'AVOID' ? C.red : C.amber;
  return (
    <Card title={`${plan.kind} plan`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <View style={{ backgroundColor: sideColor, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2 }}><Text style={{ color: '#0b1220', fontWeight: '800' }}>{plan.side}</Text></View>
        <Text style={{ color: C.text, fontWeight: '700', flexShrink: 1 }}>{plan.headline}</Text>
      </View>
      {plan.entry != null && <Row k="Entry" v={plan.entryZone ? `${inr(plan.entryZone[0])} – ${inr(plan.entryZone[1])}` : inr(plan.entry)} color="#60a5fa" />}
      {plan.stop != null && <Row k={plan.side === 'AVOID' ? 'Exit / stop for holders' : 'Stop-loss'} v={inr(plan.stop)} color="#f97316" />}
      {plan.targets?.map((t, i) => <Row key={i} k={`Target ${i + 1}`} v={inr(t)} color="#a3e635" />)}
      {plan.rr != null && <Row k="Reward : risk (to T1)" v={`${plan.rr.toFixed(1)} : 1`} color={plan.rr >= 1.5 ? C.green : C.amber} />}
      {plan.trigger != null && <Row k="Trend-change trigger (close above)" v={inr(plan.trigger)} />}
      {plan.breakoutUp != null && !compact && <Row k="Breakout above / breakdown below" v={`${inr(plan.breakoutUp)} / ${inr(plan.breakdown)}`} />}
      <Text style={[styles.small, { marginTop: 6, lineHeight: 16 }]}>{plan.note}</Text>
    </Card>
  );
}

function Overview({ A, W }) {
  const pos = A.signals.filter((s) => s.signal > 0).length, neg = A.signals.filter((s) => s.signal < 0).length;
  const m = A.mood, G = A.global;
  return (
    <>
      <RangeHero R={A.range} />
      <PlanCard plan={A.plans.intraday} compact />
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
        {m.vix != null && <Text style={styles.bullet}>• India VIX {m.vix.toFixed(2)} — {m.vixLabel}</Text>}
        {A.patterns.length > 0 && <Text style={styles.bullet}>• Candles: {A.patterns.join(', ')}</Text>}
        {A.support.length > 0 && <Text style={styles.bullet}>• Supports: {A.support.map((s) => inr(s.price, 0)).join(', ')}</Text>}
        {A.resistance.length > 0 && <Text style={styles.bullet}>• Resistances: {A.resistance.map((s) => inr(s.price, 0)).join(', ')}</Text>}
        <Text style={styles.bullet}>• Price source: {A.check.primary}</Text>
      </Card>
    </>
  );
}

function LevelsTab({ R, A, W }) {
  const rows = Object.entries(R.estimates).map(([name, [low, high]]) => ({ name, low, high }));
  rows.push({ name: 'Blended estimate', low: R.low, high: R.high, bold: true });
  const ml = R.ml || {};
  return (
    <>
      <RangeHero R={R} />
      <PlanCard plan={A.plans.intraday} />
      <PlanCard plan={A.plans.swing} />
      {A.plans.exits.length > 0 && (
        <Card title="Entry / exit signals right now">
          {A.plans.exits.map((e, i) => <Text key={i} style={[styles.bullet, { color: e.bad ? C.amber : C.green }]}>{e.bad ? '⚠' : '✓'} {e.text}</Text>)}
        </Card>
      )}
      <Card title="Five methods, blended">
        <RangeBars rows={rows} anchor={R.anchor} width={W} />
        {Object.entries(R.weights).filter(([k]) => R.estimates[k]).map(([k, w]) => <Row key={k} k={k} v={`${(w * 100).toFixed(0)}% weight`} />)}
      </Card>
      <Card title="Inputs">
        <Row k="Previous close" v={inr(R.prevClose)} />
        {R.cueGapPct ? <Row k="Global-cue shift (pre-open)" v={signed(R.cueGapPct)} color={tone(R.cueGapPct)} /> : null}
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
      <Card title="Fibonacci retracement (6 months)">
        <Text style={styles.small}>Swing {A.fib.upMove ? 'up' : 'down'} from {inr(A.fib.upMove ? A.fib.lo : A.fib.hi)} to {inr(A.fib.upMove ? A.fib.hi : A.fib.lo)}</Text>
        {A.fib.levels.map((l) => <Row key={l.ratio} k={`${(l.ratio * 100).toFixed(1)}%`} v={inr(l.price)} color={Math.abs(l.price / A.price - 1) < 0.01 ? C.amber : C.text} />)}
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
              <Text style={{ color: C.text, fontSize: 12 }}>{l}</Text>
            </Pressable>
          ))}
        </View>
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
          {[['intraday', 'Intraday levels'], ['swing', 'Swing levels']].map(([k, l]) => (
            <Pressable key={k} onPress={() => setPlanKind(k)} style={[styles.chip, planKind === k && { backgroundColor: C.card2, borderWidth: 1, borderColor: C.blue }]}>
              <Text style={{ color: C.text, fontSize: 12 }}>{l}</Text>
            </Pressable>
          ))}
        </View>
        {show.ma && <Text style={[styles.small, { marginTop: 6 }]}><Text style={{ color: C.amber }}>━ SMA20 </Text><Text style={{ color: C.blue }}>━ SMA50 </Text><Text style={{ color: C.purple }}>━ SMA200</Text></Text>}
        {show.ichimoku && <Text style={styles.small}><Text style={{ color: '#f472b6' }}>━ Tenkan </Text><Text style={{ color: '#38bdf8' }}>━ Kijun </Text>▒ cloud</Text>}
      </Card>
      <Card title={`RSI (14): ${A.I.rsi[n - 1].toFixed(1)}`}>
        <LineChart data={Is.rsi} width={W} min={0} max={100} bands={[{ v: 70, color: C.red }, { v: 30, color: C.green }]} />
      </Card>
      <Card title="MACD histogram">
        <LineChart data={Is.macdHist} width={W} bars />
      </Card>
      <Card title={`Stochastic %K: ${A.I.stochK[n - 1].toFixed(0)} · Williams %R: ${A.I.willr[n - 1].toFixed(0)}`}>
        <LineChart data={Is.stochK} width={W} min={0} max={100} color={C.amber} bands={[{ v: 80, color: C.red }, { v: 20, color: C.green }]} />
      </Card>
      <Card title={`ADX: ${A.I.adx[n - 1].toFixed(0)} (trend strength)`}>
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
      <Card title={`${A.signals.length} indicators · ${A.techLabel} (${A.techScore > 0 ? '+' : ''}${A.techScore.toFixed(0)})`}>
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
          <Text style={styles.small}>Predicted gap at the next open from markets that closed after NSE (US, Europe, crude, VIX). Model trained on {G.cue.days} days; explains {(G.cue.r2Test * 100).toFixed(0)}% of opening gaps on unseen days. Typical gap size: {G.cue.avgAbsGapPct.toFixed(2)}%.</Text>
          {G.cue.contrib.map((c) => <Row key={c.sym} k={`${c.name} (${signed(c.move)})`} v={`${signed(c.effect)} effect`} color={tone(c.effect)} />)}
        </Card>
      )}
      <Card title="Indian market link">
        {G.india.map((r) => (
          <View key={r.sym} style={{ marginBottom: 8 }}>
            <Text style={{ color: C.text, fontWeight: '700' }}>{fmtR(r)}{r.sector ? ' (sector)' : ''} <Text style={{ color: tone(r.lastMove), fontWeight: '400' }}>{signed(r.lastMove)} on {r.lastDate}</Text></Text>
            <Text style={styles.small}>Beta {r.beta.toFixed(2)} · correlation {r.corr.toFixed(2)} — if it falls 1%, {nm} has typically moved {signed(-r.beta)}. On its big down days {nm} fell {r.downFellPct.toFixed(0)}% of the time (avg {signed(r.downAvg)}).</Text>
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
              <Text style={styles.small}>{r.align === 'prev' ? 'Overnight cue' : 'Same session'} · β {r.beta.toFixed(2)} · implied {signed(r.impliedPct)}{r.fresh ? ' · not yet priced in' : ''}</Text>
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
