import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { TopBar, useApp } from '../appctx';
import { MultiLineChart } from '../components/ProCharts';
import { searchSymbols } from '../engine/data';
import { analyseFund, searchFunds } from '../engine/funds';
import { C, dayName, fmt, inr, signed, tone } from '../theme';
import { LogoLoader } from '../components/Logo';
import { EmptyState } from '../components/Motion';
import { Badge, Card, Chips, POPULAR, Row, styles } from './Stock';

const POPULAR_ETF = ['NIFTYBEES', 'BANKBEES', 'GOLDBEES', 'SILVERBEES', 'JUNIORBEES', 'ITBEES', 'MON100', 'LIQUIDBEES'];

export function SearchScreen() {
  const { run, recent, clearRecent, feed, openActions } = useApp();
  const [mode, setMode] = useState('stocks');
  const [q, setQ] = useState('');
  const [res, setRes] = useState([]), [busy, setBusy] = useState(false), [fund, setFund] = useState(null), [fErr, setFErr] = useState(null);
  const etfs = feed.M?.etfs || [];
  const mk = feed.D?.market || {};
  const trending = [...(mk.gainers || []), ...(mk.losers || [])].filter((g) => g?.sym && Number.isFinite(g.d1)).sort((a, b) => Math.abs(b.d1) - Math.abs(a.d1)).slice(0, 10);
  useEffect(() => {
    if (q.trim().length < 2) { setRes([]); return; }
    let live = true;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        if (mode === 'stocks') {
          const ql = q.trim().toLowerCase();
          const local = etfs.filter((e) => e.sym.toLowerCase().includes(ql) || (e.name || '').toLowerCase().includes(ql)).slice(0, 5)
            .map((e) => ({ symbol: `${e.sym}.NS`, name: e.name || e.underlying || e.sym, exch: 'NSE', type: 'ETF' }));
          const remote = await searchSymbols(q).catch(() => []);
          const seen = new Set();
          const all = [...remote, ...local].filter((x) => (seen.has(x.symbol) ? false : seen.add(x.symbol)));
          if (live) setRes(all);
        } else {
          const f = await searchFunds(q);
          if (live) setRes(f);
        }
      } catch { if (live) setRes([]); }
      if (live) setBusy(false);
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [q, mode]);

  const openFund = async (f) => {
    Keyboard.dismiss(); setFErr(null); setFund({ loading: true, name: f.name });
    try { setFund(await analyseFund(f.code)); } catch (e) { setFund(null); setFErr(`${f.name}: ${e.message}`); }
  };
  if (fund) return <FundView F={fund} onBack={() => setFund(null)} />;

  const submit = () => {
    const s = q.trim().toUpperCase();
    if (!s || mode !== 'stocks') return;
    run(res[0]?.symbol || (s.endsWith('.NS') || s.endsWith('.BO') ? s : `${s}.NS`));
  };
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="Search" />
      <View style={{ flexDirection: 'row', marginHorizontal: 16, backgroundColor: C.card, borderRadius: 10, padding: 3 }}>
        {[['stocks', 'Stocks & ETFs'], ['funds', 'Mutual funds']].map(([k, l]) => (
          <Pressable key={k} onPress={() => { setMode(k); setRes([]); }} style={{ flex: 1, paddingVertical: 8, borderRadius: 8, backgroundColor: mode === k ? C.blue : 'transparent', alignItems: 'center' }}>
            <Text style={{ color: mode === k ? C.onAccent : C.muted, fontWeight: '700', fontSize: 13 }}>{l}</Text>
          </Pressable>
        ))}
      </View>
      <View style={{ paddingHorizontal: 16, marginTop: 10 }}>
        <TextInput value={q} onChangeText={setQ} onSubmitEditing={submit} autoFocus={false}
          placeholder={mode === 'stocks' ? 'Company, symbol or ETF (e.g. TCS, NIFTYBEES)' : 'Fund name (e.g. Parag Parikh Flexi Cap)'} placeholderTextColor={C.muted}
          style={[styles.search, { flex: 0 }]} autoCapitalize={mode === 'stocks' ? 'characters' : 'words'} autoCorrect={false} returnKeyType="search" />
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 30 }} keyboardShouldPersistTaps="handled">
        {busy && <ActivityIndicator color={C.blue} />}
        {fErr && <EmptyState icon="search" tone="error" title="Couldn't open that fund" text={fErr} />}
        {res.map((s) => mode === 'stocks' ? (
          <Pressable key={s.symbol} onPress={() => run(s.symbol)} onLongPress={() => openActions({ symbol: s.symbol, name: s.name })} style={styles.sug}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={styles.sugSym}>{s.symbol.replace(/\.(NS|BO)$/, '')}</Text>
              <Badge text={s.exch} color="#60a5fa" />
              {s.type === 'ETF' && <Badge text="ETF" color={C.amber} />}
            </View>
            <Text style={styles.muted} numberOfLines={1}>{s.name}</Text>
          </Pressable>
        ) : (
          <Pressable key={s.code} onPress={() => openFund(s)} style={styles.sug}>
            <Text style={{ color: C.text, fontWeight: '600' }}>{s.name}</Text>
            <Text style={styles.small}>Scheme code {s.code}{/direct/i.test(s.name) ? ' · Direct plan (lower expense ratio)' : ''}</Text>
          </Pressable>
        ))}
        {!q && mode === 'stocks' && (
          <>
            {recent.length > 0 && (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Text style={[styles.h3, { flex: 1 }]}>🕘 Search history</Text>
                  <Pressable onPress={clearRecent} hitSlop={8}><Text style={{ color: C.muted, fontSize: 12 }}>Clear</Text></Pressable>
                </View>
                <Chips items={recent.map((s) => [s, s.replace(/\.(NS|BO)$/, '')])} onPress={run} />
              </>
            )}
            {trending.length > 0 && (
              <>
                <Text style={styles.h3}>🔥 Trending (biggest moves last session)</Text>
                <Chips items={trending.map((g) => [`${g.sym}.NS`, `${g.sym} ${signed(g.d1, 1)}`])} onPress={run} />
              </>
            )}
            <Text style={styles.h3}>Popular stocks</Text>
            <Chips items={POPULAR.map((s) => [`${s}.NS`, s])} onPress={run} />
            <Text style={styles.h3}>Popular ETFs</Text>
            <Chips items={POPULAR_ETF.map((s) => [`${s}.NS`, s])} onPress={run} />
            <Text style={[styles.small, { marginTop: 14 }]}>ETFs trade like stocks, so they get the full technical analysis. Mutual funds are priced once a day (NAV), so they get a returns & risk view instead.</Text>
          </>
        )}
        {!q && mode === 'funds' && <Text style={[styles.small, { marginTop: 4 }]}>Search any Indian mutual fund scheme. Data: AMFI's official daily NAVs (via mfapi.in). Funds are shown only here, not on the home page.</Text>}
      </ScrollView>
    </View>
  );
}

function FundView({ F, onBack }) {
  const { width } = useWindowDimensions();
  const [p, setP] = useState(1095);
  const series = useMemo(() => {
    if (!F.history) return [];
    const from = Date.parse(F.history[F.history.length - 1].date) - p * 864e5;
    const h = F.history.filter((x) => Date.parse(x.date) >= from);
    const step = Math.max(1, Math.floor(h.length / 250));
    const pts = h.filter((_, i) => i % step === 0 || i === h.length - 1);
    return [{ name: 'NAV', series: pts.map((x) => ({ date: x.date, v: (x.v / pts[0].v - 1) * 100 })) }];
  }, [F, p]);
  if (F.loading) return <View style={styles.center}><LogoLoader size={56} label="Loading fund" sub={F.name} /></View>;
  const chg = F.prev ? (F.nav / F.prev - 1) * 100 : null;
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="Mutual fund" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 30 }}>
        <Text style={styles.name}>{F.name}</Text>
        <Text style={styles.muted}>{F.house} · {F.category}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 6 }}>
          <Text style={styles.price}>NAV ₹{fmt(F.nav, 4)}</Text>
          {chg != null && <Text style={{ color: tone(chg), fontWeight: '700' }}>{signed(chg)}</Text>}
        </View>
        <Text style={styles.small}>As of {dayName(F.navDate)} · {F.source}</Text>
        <Card title="Growth (%)" style={{ marginTop: 12 }}>
          <Chips items={[[365, '1Y'], [1095, '3Y'], [1826, '5Y'], [3652, '10Y']]} onPress={setP} active={p} />
          <View style={{ height: 8 }} />
          {series[0]?.series.length > 2 && <MultiLineChart series={series} width={width - 56} height={200} />}
        </Card>
        <Card title="Returns">
          {F.returns.map((r) => <Row key={r.label} k={r.label} v={signed(r.value)} color={tone(r.value)} />)}
        </Card>
        <Card title="Risk (last 3 years)">
          <Row k="Volatility (annualised)" v={`${fmt(F.volPct, 1)}%`} />
          <Row k="Worst fall from a peak" v={signed(F.maxDrawdownPct, 1)} color={C.red} />
          {F.sharpe != null && <Row k="Return per unit of risk (Sharpe, vs 6.5% T-bill)" v={fmt(F.sharpe)} color={F.sharpe > 0.7 ? C.green : F.sharpe < 0.2 ? C.amber : C.text} />}
          {F.rolling1y && <Row k="Any 1-year holding: positive" v={`${fmt(F.rolling1y.pctPositive, 0)}% of the time`} />}
          {F.rolling1y && <Row k="1-year returns: worst · median · best" v={`${signed(F.rolling1y.min, 0)} · ${signed(F.rolling1y.median, 0)} · ${signed(F.rolling1y.max, 0)}`} />}
        </Card>
        <Text style={styles.small}>Past returns don't guarantee future returns. Compare a fund with others in the same category and check its expense ratio and portfolio on the AMC's factsheet. Not investment advice.</Text>
      </ScrollView>
    </View>
  );
}
