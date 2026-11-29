import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Keyboard, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { LineChart, RangeBars, ScoreBar } from './src/components/Charts';
import { HBars, IntradayChart, MultiLineChart, ProCandleChart } from './src/components/ProCharts';
import { analyse } from './src/engine/analyse';
import { searchSymbols } from './src/engine/data';
import { fetchMorningPicks } from './src/engine/daily';
import { applyCues, commoditySnapshot, CUE_SYMBOLS, liveCues } from './src/engine/morning';
import { nseDashboard } from './src/engine/nse';
import { C, dayName, fmt, inr, signed, tone } from './src/theme';

const POPULAR = ['RELIANCE', 'TCS', 'HDFCBANK', 'INFY', 'ICICIBANK', 'SBIN', 'ITC', 'BHARTIARTL', 'LT', 'AXISBANK'];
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

const heat = (v) => {
  if (!isFinite(v)) return C.card2;
  const a = Math.min(1, Math.abs(v) / 2.5);
  return v >= 0 ? `rgba(34,197,94,${0.15 + 0.6 * a})` : `rgba(239,68,68,${0.15 + 0.6 * a})`;
};
const sideColor = (s) => (s === 'BUY' ? C.green : s === 'SELL' || s === 'AVOID' ? C.red : C.amber);
const Badge = ({ text, color }) => (
  <View style={{ backgroundColor: color, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 1 }}><Text style={{ color: '#0b1220', fontWeight: '800', fontSize: 11 }}>{text}</Text></View>
);

function PickCard({ p, run, swing }) {
  const [open, setOpen] = useState(false);
  return (
    <Pressable onPress={() => run(p.ysym)} onLongPress={() => setOpen(!open)} style={styles.pick}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ color: C.text, fontWeight: '800', fontSize: 15 }}>{p.sym}</Text>
        <Badge text={p.side} color={sideColor(p.side)} />
        <Text style={[styles.small, { flex: 1 }]} numberOfLines={1}>{p.sector}</Text>
        <Text style={{ color: C.blue, fontWeight: '800' }}>{Math.round(p.pickScore)}</Text>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
        <Text style={styles.kv}>Entry <Text style={{ color: '#60a5fa' }}>{fmt(p.entry)}</Text></Text>
        <Text style={styles.kv}>Stop <Text style={{ color: '#f97316' }}>{fmt(p.stop)}</Text></Text>
        <Text style={styles.kv}>T1 <Text style={{ color: '#a3e635' }}>{fmt(p.targets?.[0])}</Text></Text>
        <Text style={styles.kv}>R:R <Text style={{ color: C.text }}>{p.rr?.toFixed(1)}</Text></Text>
      </View>
      <Text style={[styles.small, { marginTop: 4 }]} numberOfLines={open ? 6 : 2}>
        {swing ? `Tech ${Math.round(p.tech)} · Sentiment ${Math.round(p.sentiment)} · ` : `Setup quality ${Math.round(p.quality)}/100 · `}
        {p.backtest?.trades ? `Backtest: ${Math.round(p.backtest.winRate)}% wins, ${p.backtest.avgR > 0 ? '+' : ''}${p.backtest.avgR}R avg (${p.backtest.trades} trades)` : 'Backtest: too few trades'}
        {p.preMarketPct != null ? ` · Live global cue ${signed(p.preMarketPct)}${p.cueAgainst ? ' ⚠ against the trade' : ''}` : ''}
      </Text>
      {p.catalysts?.length > 0 && <Text style={[styles.small, { color: p.catalysts[0].dir > 0 ? C.green : p.catalysts[0].dir < 0 ? C.red : C.amber }]} numberOfLines={open ? 3 : 1}>⚡ {p.catalysts[0].type}: {p.catalysts[0].title}</Text>}
      {open && p.why?.map((w, i) => <Text key={i} style={styles.small}>• {w}</Text>)}
      {open && p.factors && <Text style={styles.small}>Factors: {Object.entries(p.factors).map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${v}`).join(' · ')}</Text>}
    </Pressable>
  );
}

function Home({ recent, run, err }) {
  const { width } = useWindowDimensions();
  const [raw, setRaw] = useState(null), [dErr, setDErr] = useState(null), [N, setN] = useState(null), [loading, setLoading] = useState(true);
  const [cues, setCues] = useState(null), [coms, setComs] = useState(null);
  const load = useCallback(async () => {
    setLoading(true);
    const [d, n] = await Promise.allSettled([fetchMorningPicks(), nseDashboard()]);
    if (d.status === 'fulfilled') { setRaw(d.value); setDErr(null); } else setDErr(d.reason?.message || 'unavailable');
    if (n.status === 'fulfilled') setN(n.value);
    setLoading(false);
    liveCues().then(setCues).catch(() => {});
    commoditySnapshot().then(setComs).catch(() => {});
  }, []);
  const D = useMemo(() => (raw && cues ? applyCues(raw, cues) : raw && { ...raw, intraday: { longs: raw.intraday.longs.slice(0, 6), shorts: raw.intraday.shorts.slice(0, 4) } }), [raw, cues]);
  useEffect(() => { load(); }, [load]);
  const M = D?.market, mood = N?.mood || M?.mood;
  const sectors = N?.sectors?.length ? N.sectors : (M?.sectors || []).map((x) => ({ name: x.name.replace(/^Nifty /, ''), pct: x.d1 }));
  const tileW = (width - 32 - 24 - 12) / 3;
  const gen = D ? new Date(D.generatedAt) : null;
  const fresh = D && D.session >= new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const pre = cues?.live || {};
  const PRE = CUE_SYMBOLS;
  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.text} />}>
      <Text style={styles.h1}>Today's market</Text>
      <Text style={styles.muted}>{D ? `Setups for ${dayName(D.session)} · NSE close ${D.lastClose ? dayName(D.lastClose) : ''} · scanned ${gen.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}, ${gen.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : loading ? 'Loading today\'s setups…' : ''}</Text>
      {D && !fresh && <Text style={[styles.small, { color: C.amber }]}>These are the latest available setups; today's scan runs around 8:40 AM on trading days.</Text>}
      {err && <Text style={styles.err}>{err}</Text>}
      {dErr && <Card><Text style={styles.muted}>Morning setups unavailable: {dErr}</Text></Card>}

      {(M || mood) && (
        <Card title="Market mood">
          {mood?.benchmarks && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
              {Object.entries(mood.benchmarks).map(([k, v]) => (
                <View key={k} style={styles.mini}><Text style={styles.small}>{k.replace('NIFTY ', 'Nifty ')}</Text><Text style={{ color: tone(v.change_pct), fontWeight: '700' }}>{signed(v.change_pct)}</Text></View>
              ))}
            </View>
          )}
          {M && <Row k="Nifty trend" v={M.regimeLabel} color={M.regime > 0 ? C.green : M.regime < 0 ? C.red : C.amber} />}
          {mood?.stock_breadth && <Row k="Breadth (all NSE stocks)" v={`${mood.stock_breadth.up} up · ${mood.stock_breadth.down} down — ${mood.stock_breadth.reading}`} color={mood.stock_breadth.up_pct >= 60 ? C.green : mood.stock_breadth.up_pct <= 40 ? C.red : C.amber} />}
          {(mood?.india_vix || M?.indiaVix) && <Row k="India VIX" v={`${(mood?.india_vix?.level ?? M.indiaVix).toFixed(2)}${mood?.india_vix?.vs_1w_ago ? ` · ${mood.india_vix.vs_1w_ago.direction} vs last week` : ''}`} />}
          {mood?.date && <Text style={styles.small}>NSE official data for {mood.date}</Text>}
        </Card>
      )}

      {cues && (
        <Card title="Live global cues">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {PRE.filter(([s]) => pre[s]).map(([s, l]) => (
              <View key={s} style={[styles.mini, { backgroundColor: heat(s === 'INR=X' ? -pre[s].changePct * 3 : pre[s].changePct) }]}>
                <Text style={styles.small}>{l}</Text><Text style={{ color: C.text, fontWeight: '700' }}>{signed(pre[s].changePct)}</Text>
              </View>
            ))}
          </View>
          <Text style={[styles.small, { marginTop: 6 }]}>Live as of {cues.at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}. US futures and Asian markets trade before NSE opens; each pick below is adjusted by how strongly that stock follows them.</Text>
        </Card>
      )}

      {sectors.length > 0 && (
        <Card title="Sector heatmap (last session)">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {sectors.map((x) => (
              <View key={x.name} style={{ width: tileW, backgroundColor: heat(x.pct), borderRadius: 8, padding: 6 }}>
                <Text style={{ color: C.text, fontSize: 11 }} numberOfLines={1}>{x.name}</Text>
                <Text style={{ color: C.text, fontWeight: '800' }}>{signed(x.pct)}</Text>
              </View>
            ))}
          </View>
        </Card>
      )}

      {D && (
        <>
          <Text style={styles.h2}>Top intraday setups — buy</Text>
          <Text style={styles.small}>Ranked on technicals, backtested edge, news & catalysts, pre-market cues, sector and market trend. Tap to open · long-press for reasons.</Text>
          {D.intraday.longs.length ? D.intraday.longs.map((p) => <PickCard key={p.sym} p={p} run={run} />) : <Text style={styles.muted}>No high-quality long setups today.</Text>}
          <Text style={styles.h2}>Top intraday setups — sell (short)</Text>
          {D.intraday.shorts.length ? D.intraday.shorts.map((p) => <PickCard key={p.sym} p={p} run={run} />) : <Text style={styles.muted}>No high-quality short setups today.</Text>}
          <Text style={styles.h2}>Top swing setups (days–weeks)</Text>
          {D.swing.length ? D.swing.map((p) => <PickCard key={p.sym} p={p} run={run} swing />) : <Text style={styles.muted}>No swing setups pass the filters today.</Text>}

          <Text style={styles.h2}>Commodities</Text>
          <Text style={styles.small}>International prices in ₹ (MCX is usually a little higher due to import duty; % moves track closely).</Text>
          {!coms && <Text style={styles.muted}>Loading commodities…</Text>}
          {(coms || []).map((c) => (
            <Pressable key={c.sym} onPress={() => run(c.sym)} style={styles.pick}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ fontSize: 18 }}>{c.icon}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: C.text, fontWeight: '800' }}>{c.name} <Text style={styles.small}>{c.unit}</Text></Text>
                  <Text style={styles.small}>Intraday: {c.intraday.side}{c.intraday.entry ? ` @ ${fmt(c.intraday.entry)} · SL ${fmt(c.intraday.stop)} · T1 ${fmt(c.intraday.targets[0])}` : ''} · Swing: {c.swing.side} · quality {Math.round(c.intraday.quality)}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={{ color: C.text, fontWeight: '700' }}>{inr(c.price, 0)}</Text>
                  <Text style={{ color: tone(c.d1), fontSize: 12 }}>{signed(c.d1)}</Text>
                </View>
              </View>
            </Pressable>
          ))}

          <Card title="Track record (last 30 sessions)" style={{ marginTop: 12 }}>
            {D.trackRecord.intraday.trades ? (
              <>
                <Row k="Intraday picks" v={`${D.trackRecord.intraday.trades} trades · ${D.trackRecord.intraday.winRate}% wins · ${D.trackRecord.intraday.avgR > 0 ? '+' : ''}${D.trackRecord.intraday.avgR}R avg`} color={D.trackRecord.intraday.avgR > 0 ? C.green : C.red} />
                {D.trackRecord.swing.trades > 0 && <Row k="Swing picks" v={`${D.trackRecord.swing.trades} trades · ${D.trackRecord.swing.winRate}% wins · ${D.trackRecord.swing.avgR > 0 ? '+' : ''}${D.trackRecord.swing.avgR}R avg`} color={D.trackRecord.swing.avgR > 0 ? C.green : C.red} />}
              </>
            ) : <Text style={styles.muted}>The record starts building after the first trading day — every pick is checked against what the stock actually did (5-minute data).</Text>}
            {D.recentDays.slice(0, 5).map((d) => (
              <View key={d.session} style={{ marginTop: 6 }}>
                <Text style={styles.small}>{dayName(d.session)}</Text>
                <Text style={{ color: C.text, fontSize: 12 }}>{d.intraday.map((p) => `${p.sym} ${p.result ? `${p.r > 0 ? '+' : ''}${p.r ?? 0}R` : '…'}`).join('  ·  ')}</Text>
              </View>
            ))}
          </Card>

          {M?.gainers && (
            <Card title="Nifty 100 movers (last session)">
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <View style={{ flex: 1 }}>{M.gainers.map((g) => <Pressable key={g.sym} onPress={() => run(`${g.sym}.NS`)}><Row k={g.sym} v={signed(g.d1)} color={C.green} /></Pressable>)}</View>
                <View style={{ flex: 1 }}>{M.losers.map((g) => <Pressable key={g.sym} onPress={() => run(`${g.sym}.NS`)}><Row k={g.sym} v={signed(g.d1)} color={C.red} /></Pressable>)}</View>
              </View>
            </Card>
          )}
        </>
      )}

      {recent.length > 0 && <><Text style={styles.h3}>Recent</Text><Chips items={recent.map((s) => [s, s.replace(/\.(NS|BO)$/, '')])} onPress={run} /></>}
      <Text style={styles.h3}>Popular</Text>
      <Chips items={POPULAR.map((s) => [`${s}.NS`, s])} onPress={run} />
      {D && <Text style={[styles.small, { marginTop: 20 }]}>How picks are ranked: {D.method}</Text>}
      <Text style={[styles.small, { marginTop: 8 }]}>Rules-based technical setups for education and research — not investment advice or a SEBI-registered recommendation. Data: NSE (official), Yahoo Finance, Google News.</Text>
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
        {TABS.filter((t) => !(A.commodity && (t === 'Global' || t === 'Fundamentals'))).map((t) => (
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

function PlanCard({ plan, compact, bt }) {
  const [why, setWhy] = useState(false);
  const sc = sideColor(plan.side);
  return (
    <Card title={`${plan.kind} plan`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <Badge text={plan.side} color={sc} />
        <Text style={{ color: C.text, fontWeight: '700', flexShrink: 1 }}>{plan.headline}</Text>
      </View>
      {plan.quality != null && <ScoreBar label={`Setup quality ${Math.round(plan.quality)}/100${plan.tech != null ? ` · technical ${Math.round(plan.tech)} · sentiment ${Math.round(plan.sentiment)}` : ''}`} value={plan.quality * 2 - 100} />}
      {plan.entry != null && <Row k="Entry" v={plan.entryZone ? `${inr(plan.entryZone[0])} – ${inr(plan.entryZone[1])}` : inr(plan.entry)} color="#60a5fa" />}
      {plan.stop != null && <Row k={plan.side === 'AVOID' ? 'Exit / stop for holders' : 'Stop-loss'} v={inr(plan.stop)} color="#f97316" />}
      {plan.targets?.map((t, i) => <Row key={i} k={`Target ${i + 1}`} v={inr(t)} color="#a3e635" />)}
      {plan.rr != null && <Row k="Reward : risk (to T1)" v={`${plan.rr.toFixed(1)} : 1`} color={plan.rr >= 1.5 ? C.green : C.amber} />}
      {plan.trigger != null && <Row k="Trend-change trigger (close above)" v={inr(plan.trigger)} />}
      {plan.breakoutUp != null && !compact && <Row k="Breakout above / breakdown below" v={`${inr(plan.breakoutUp)} / ${inr(plan.breakdown)}`} />}
      {plan.cpr && !compact && <Row k={`CPR${plan.narrowCpr ? ' (narrow → trending day likely)' : ''}`} v={`${fmt(plan.cpr.BC)} – ${fmt(plan.cpr.TC)}`} />}
      <Text style={[styles.small, { marginTop: 6, lineHeight: 16 }]}>{plan.note}</Text>
      {(plan.timing || plan.horizon) && <Text style={[styles.small, { lineHeight: 16 }]}>⏱ {plan.timing || plan.horizon}</Text>}
      {bt && (
        <View style={{ marginTop: 8, backgroundColor: C.card2, borderRadius: 8, padding: 8 }}>
          <Text style={{ color: C.text, fontWeight: '700', fontSize: 12 }}>Backtest of these rules on this stock ({bt.days} sessions)</Text>
          {bt.trades ? (
            <Text style={[styles.small, { lineHeight: 16 }]}>
              {bt.trades} trades · win rate {bt.winRate.toFixed(0)}% · hit Target 1 {bt.t1HitRate.toFixed(0)}% · avg {bt.avgR > 0 ? '+' : ''}{bt.avgR.toFixed(2)}R per trade · profit factor {bt.profitFactor.toFixed(2)} · worst losing streak {bt.maxLosingStreak}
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
          <Text style={{ flex: 1, textAlign: 'right', color: C.text, fontSize: 12 }}>{m.maeUp.toFixed(2)}%</Text>
          <Text style={{ flex: 1, textAlign: 'right', color: C.text, fontSize: 12 }}>{m.maeDn.toFixed(2)}%</Text>
        </View>
      ))}
      <Text style={[styles.small, { marginTop: 6 }]}>{N.chosen} joins the blend {N.beatsRidge ? 'with a large weight (it beat ridge regression)' : 'with a small weight (ridge was more accurate here)'}. Networks are trained on this phone from scratch for every analysis.</Text>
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
      {A.corpActions?.length > 0 && <Card><Text style={{ color: C.amber }}>⚠ Corporate action: {A.corpActions.map((a) => `${a.purpose} — ex-date ${a.exDate}`).join(', ')}. Prices adjust on the ex-date; levels computed before it won't apply after.</Text></Card>}
      <PlanCard plan={A.plans.intraday} bt={A.backtest.intraday} />
      <PlanCard plan={A.plans.swing} bt={A.backtest.swing} />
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
  h2: { color: C.text, fontSize: 17, fontWeight: '800', marginTop: 18, marginBottom: 2 },
  pick: { backgroundColor: C.card, borderRadius: 12, padding: 12, marginTop: 8 },
  kv: { color: C.muted, fontSize: 12 },
  mini: { backgroundColor: C.card2, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5 },
});
