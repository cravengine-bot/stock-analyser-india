import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { TopBar, useApp } from '../appctx';
import { Icon } from '../components/Icons';
import { marketCountdown, marketStatus, upcomingHolidays } from '../engine/holidays';
import { upstoxSectors } from '../engine/upstox';
import { CUE_SYMBOLS } from '../engine/morning';
import { C, dayName, fmt, inr, signed, tone } from '../theme';
import { BIG } from '../engine/bigmove';
import { EmptyState, Shimmer } from '../components/Motion';
import { Hero } from '../components/Logo';
import { Card, heat, LiveLabel, PickCard, Row, styles } from './Stock';
import { picks930 } from '../engine/live930';

/** Intraday buys chosen at 9:30 from the 9:15–9:30 candle (needs the Upstox key) */
function Picks930({ at930, run }) {
  const [R, setR] = useState(null), [busy, setBusy] = useState(false);
  const load = async (force) => { setBusy(true); try { setR(await picks930(at930, { force })); } finally { setBusy(false); } };
  useEffect(() => {
    load(false);
    const t = setInterval(() => { const m = new Date(Date.now() + 19800000); const mm = m.getUTCHours() * 60 + m.getUTCMinutes(); if (mm >= 570 && mm < 700) load(false); }, 60e3);
    return () => clearInterval(t);
  }, [at930?.session]);
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 8 }}>
        <Text style={[styles.h2, { flex: 1 }]}>Intraday buys (chosen at 9:30)</Text>
        {R?.state === 'ready' && <Pressable onPress={() => load(true)}><Text style={{ color: C.blue, fontSize: 12, marginBottom: 4 }}>{busy ? 'Checking…' : 'Re-check'}</Text></Pressable>}
      </View>
      <Text style={styles.small}>Buy only above the 9:15–9:30 high, before 11:30. Target 1 +0.75%, stop −1.25%. Strong picks reached Target 1 {BIG.intraday.hit} of the time in tests. If none is strong, the best stock of the day is shown ({BIG.intraday.bestHit}).</Text>
      {!R || busy && !R.picks?.length ? <Text style={[styles.muted, { marginTop: 6 }]}>Checking…</Text>
        : R.picks?.length ? R.picks.map((p, i) => <PickCard key={p.sym} index={i} p={p} run={run} />)
        : <Text style={[styles.muted, { marginTop: 6 }]}>{R.note || (R.state === 'ready' ? `No stock cleared the model's bar at 9:30 today (${R.checked} checked). No trade is a valid result.` : '')}</Text>}
    </>
  );
}

export const scanLine = (D) => {
  if (!D) return '';
  const gen = new Date(D.generatedAt);
  return `Setups for ${dayName(D.session)} · scanned ${gen.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}, ${gen.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · ${D.analysed} ${D.universe} stocks`;
};

export function HomeScreen() {
  const { feed, run, goTab, openPage } = useApp();
  const { D, N, M: MD, cues, coms, loading, updated, st, rawErr, reload } = feed;
  const { width } = useWindowDimensions();
  const M = D?.market, mood = N?.mood || M?.mood;
  const [liveSec, setLiveSec] = useState(null);
  useEffect(() => {
    const load = () => upstoxSectors().then((s) => s?.length && setLiveSec(s)).catch(() => {});
    load();
    const t = setInterval(() => marketStatus().state === 'open' && load(), 60e3);
    return () => clearInterval(t);
  }, []);
  const sectors = liveSec || (N?.sectors?.length ? N.sectors : (M?.sectors || []).map((x) => ({ name: x.name.replace(/^Nifty /, ''), pct: x.d1 })));
  const tileW = (width - 32 - 24 - 12) / 3;
  const todayIst = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const fresh = D && D.session >= todayIst;
  const pre = cues?.live || {};
  const fii = M?.participants?.FII;
  const hol = upcomingHolidays(todayIst, 2);
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="Markets" right={<Pressable onPress={() => goTab('search')} hitSlop={10}><Icon name="search" /></Pressable>} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 4, paddingBottom: 30 }}>
        <Greeting M={M} />
        <LiveLabel st={st} at={updated} />
        <Countdown />
        <Text style={[styles.small, { marginTop: 2 }]}>{D ? scanLine(D) : loading ? 'Loading today\'s setups…' : ''}</Text>
        {D && !fresh && <Text style={[styles.small, { color: C.amber }]}>Latest available setups. The next scan runs about 7:30–8:00 AM on the next trading day.</Text>}
        {!D && loading && !rawErr && <Shimmer rows={4} />}
        {rawErr && <EmptyState icon="setups" tone="error" title="Couldn't load today's setups" text={`Check your internet and try again. (${rawErr})`} action="Try again" onAction={() => reload(true)} />}

        {mood?.benchmarks && (() => {
          const E = Object.entries(mood.benchmarks), [k0, v0] = E[0];
          return (
            <Hero tone={v0.change_pct >= 0 ? 'up' : 'down'} style={{ marginTop: 12 }}>
              <Text style={{ color: C.muted, fontSize: 12, fontWeight: '700', letterSpacing: 1 }}>{k0.replace('NIFTY ', 'NIFTY ').toUpperCase()}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10, marginTop: 2 }}>
                <Text style={{ color: C.text, fontSize: 38, fontWeight: '800', letterSpacing: -1.2 }}>{fmt(v0.close, 0)}</Text>
                <View style={{ backgroundColor: tone(v0.change_pct) + '26', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
                  <Text style={{ color: tone(v0.change_pct), fontWeight: '800' }}>{v0.change_pct >= 0 ? '▲' : '▼'} {signed(v0.change_pct)}</Text>
                </View>
              </View>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                {E.slice(1).map(([k, v]) => (
                  <View key={k} style={{ flex: 1, backgroundColor: C.bg + 'aa', borderRadius: 14, padding: 10 }}>
                    <Text style={styles.small}>{k.replace('NIFTY ', 'Nifty ')}</Text>
                    <Text style={{ color: C.text, fontWeight: '800', fontSize: 15 }}>{fmt(v.close, 0)}</Text>
                    <Text style={{ color: tone(v.change_pct), fontWeight: '700', fontSize: 12 }}>{signed(v.change_pct)}</Text>
                  </View>
                ))}
              </View>
            </Hero>
          );
        })()}

        {D && <DailySummary D={D} M={M} mood={mood} run={run} />}

        {(M || mood) && (
          <Card title="Market mood" style={{ marginTop: 12 }}>
            {M && <Row k="Nifty trend" v={M.regimeLabel} color={M.regime > 0 ? C.green : M.regime < 0 ? C.red : C.amber} />}
            {mood?.stock_breadth && <Row k="Breadth (all NSE stocks)" v={`${mood.stock_breadth.up} up · ${mood.stock_breadth.down} down`} color={mood.stock_breadth.up_pct >= 60 ? C.green : mood.stock_breadth.up_pct <= 40 ? C.red : C.amber} />}
            {mood?.india_vix && <Row k="India VIX (fear gauge)" v={`${fmt(mood.india_vix.level, 2)}${mood.india_vix.vs_1w_ago ? ` · ${mood.india_vix.vs_1w_ago.direction} vs last week` : ''}`} color={mood.india_vix.level > 20 ? C.red : C.text} />}
            {fii && <Row k="FII index futures" v={`${fii.indexFutLongPct}% long · ${M.participants.reading.replace('FIIs ', '')}`} color={fii.indexFutLongPct > 50 ? C.green : C.red} />}
            {M?.nifty?.pcr != null && <Row k="Nifty put/call ratio · max pain" v={`${M.nifty.pcr} · ${fmt(M.nifty.maxPain, 0)}`} />}
            {M?.nifty?.putWall != null && <Row k="Nifty OI support / resistance" v={`${fmt(M.nifty.putWall, 0)} / ${fmt(M.nifty.callWall, 0)}`} />}
            {mood?.date && <Text style={styles.small}>NSE official data for {mood.date}{M?.foDate ? ` · F&O ${M.foDate}` : ''}</Text>}
            <Pressable onPress={() => openPage('fo')}><Text style={{ color: C.blue, fontSize: 12, marginTop: 4 }}>F&O & FII details →</Text></Pressable>
          </Card>
        )}

        {cues && (
          <Card title="Live global cues">
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {CUE_SYMBOLS.filter(([s]) => pre[s]).map(([s, l]) => (
                <View key={s} style={[styles.mini, { backgroundColor: heat(s === 'INR=X' ? -pre[s].changePct * 3 : pre[s].changePct) }]}>
                  <Text style={styles.small}>{l}</Text><Text style={{ color: C.text, fontWeight: '700' }}>{signed(pre[s].changePct)}</Text>
                </View>
              ))}
            </View>
            <Text style={[styles.small, { marginTop: 6 }]}>As of {cues.at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}. Picks are re-ranked by how strongly each stock follows these markets.</Text>
          </Card>
        )}

        {D && (
          <>
            <Picks930 at930={D.intraday.at930} run={run} />
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 8 }}>
              <Text style={[styles.h2, { flex: 1 }]}>Swing picks: aim +5% in 3 weeks</Text>
              <Pressable onPress={() => goTab('setups')}><Text style={{ color: C.blue, fontSize: 12, marginBottom: 4 }}>See all →</Text></Pressable>
            </View>
            {D.swing.length ? D.swing.slice(0, 3).map((p, i) => <PickCard key={p.sym} index={i} p={p} run={run} swing />) : <Text style={styles.muted}>No stock clears the model's bar today. Swing picks appear on about half of trading days.</Text>}
            <Text style={[styles.small, { marginTop: 4 }]}>Buy at the next open. Target 1 +5%, stop −8%, exit after 15 trading days. All liquid Nifty 500 stocks are checked each night. STRONG picks clear the model's bar; otherwise the BEST OF TODAY is shown (8 of 10 finished ones reached +5% in the last 30 sessions' replay).</Text>
          </>
        )}

        {sectors.length > 0 && (
          <Card title={liveSec ? 'Sector heatmap (live · Upstox)' : 'Sector heatmap (last session)'} style={{ marginTop: 14 }}>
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

        <Text style={styles.h2}>Commodities</Text>
        <Text style={styles.small}>International prices in ₹ (MCX usually a little higher due to import duty).</Text>
        {!coms && <Text style={styles.muted}>Loading commodities…</Text>}
        {(coms || []).map((c) => (
          <Pressable key={c.sym} onPress={() => run(c.sym)} style={styles.pick}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 18 }}>{c.icon}</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: C.text, fontWeight: '800' }}>{c.name} <Text style={styles.small}>{c.unit}</Text></Text>
                <Text style={styles.small}>Intraday: {c.intraday.side}{c.intraday.entry ? ` @ ${fmt(c.intraday.entry)} · SL ${fmt(c.intraday.stop)}` : ''} · Swing: {c.swing.side}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ color: C.text, fontWeight: '700' }}>{inr(c.price, 0)}</Text>
                <Text style={{ color: tone(c.d1), fontSize: 12 }}>{signed(c.d1)}</Text>
              </View>
            </View>
          </Pressable>
        ))}

        {M?.gainers && (
          <Card title={`${D.universe || 'Nifty'} movers (last session)`} style={{ marginTop: 14 }}>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>{M.gainers.map((g) => <Pressable key={g.sym} onPress={() => run(`${g.sym}.NS`)}><Row k={g.sym} v={signed(g.d1)} color={C.green} /></Pressable>)}</View>
              <View style={{ flex: 1 }}>{M.losers.map((g) => <Pressable key={g.sym} onPress={() => run(`${g.sym}.NS`)}><Row k={g.sym} v={signed(g.d1)} color={C.red} /></Pressable>)}</View>
            </View>
          </Card>
        )}

        {hol.length > 0 && (
          <Pressable onPress={() => openPage('holidays')}>
            <Card title="Upcoming NSE holidays">
              {hol.map((h) => <Row key={h.date} k={dayName(h.date)} v={h.name} />)}
            </Card>
          </Pressable>
        )}
        <Text style={[styles.small, { marginTop: 12 }]}>Rules-based technical setups for education and research, not investment advice or a SEBI-registered recommendation. Data: NSE (official), Yahoo Finance, Google News.</Text>
      </ScrollView>
    </View>
  );
}

function Countdown() {
  const [c, setC] = useState(marketCountdown());
  useEffect(() => { const t = setInterval(() => setC(marketCountdown()), 30e3); return () => clearInterval(t); }, []);
  const open = c.state === 'open';
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6, backgroundColor: open ? C.okBg : C.card, alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 }}>
      <Text style={{ fontSize: 13 }}>{open ? '🟢' : '⏰'}</Text>
      <Text style={{ color: C.text, fontWeight: '800' }}>{c.label} {c.text}</Text>
      {!open && c.next && <Text style={styles.small}>· {dayName(c.next)}, 9:15 AM</Text>}
      {open && <Text style={styles.small}>· 3:30 PM close</Text>}
    </View>
  );
}

/** "Good morning" + today's date and a one-word market mood chip */
function Greeting({ M }) {
  const h = new Date(Date.now() + 19800000).getUTCHours();
  const hi = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const date = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
  const mood = M ? (M.regime > 0 ? ['Bullish mood', C.green] : M.regime < 0 ? ['Bearish mood', C.red] : ['Sideways mood', C.amber]) : null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: C.text, fontSize: 18, fontWeight: '800', letterSpacing: -0.3 }}>{hi} 👋</Text>
        <Text style={styles.small}>{date}</Text>
      </View>
      {mood && <View style={{ backgroundColor: mood[1] + '22', borderColor: mood[1] + '55', borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 }}><Text style={{ color: mood[1], fontWeight: '800', fontSize: 12 }}>{mood[0]}</Text></View>}
    </View>
  );
}

/** "Today in 30 seconds": market direction, breadth, the biggest movers and how many setups passed */
function DailySummary({ D, M, mood, run }) {
  const b = mood?.stock_breadth;
  const top = M?.gainers?.[0], low = M?.losers?.[0];
  const buys = D.intraday?.longs?.length || 0, swings = D.swing?.length || 0;
  const line = (icon, text, color, onPress) => (
    <Pressable onPress={onPress} disabled={!onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
      <View style={{ width: 28, height: 28, borderRadius: 9, backgroundColor: (color || C.blue) + '1f', alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 13 }}>{icon}</Text></View>
      <Text style={{ color: C.text, flex: 1, fontSize: 13.5 }}>{text}</Text>
    </Pressable>
  );
  return (
    <Card title="⚡ Today in 30 seconds" style={{ marginTop: 14 }}>
      {M && line(M.regime > 0 ? '📈' : M.regime < 0 ? '📉' : '↔️', `Nifty is in ${M.regimeLabel ? M.regimeLabel.toLowerCase() : 'a range'}`, M.regime > 0 ? C.green : M.regime < 0 ? C.red : C.amber)}
      {b && Number.isFinite(b.advances ?? b.up) && line('⚖️', `${b.advances ?? b.up} stocks up, ${b.declines ?? b.down} down`, C.blue)}
      {top && line('🚀', `Top gainer: ${top.sym} ${signed(top.d1)}`, C.green, () => run(`${top.sym}.NS`))}
      {low && line('🔻', `Top loser: ${low.sym} ${signed(low.d1)}`, C.red, () => run(`${low.sym}.NS`))}
      {line('🎯', `${buys} intraday buy${buys === 1 ? '' : 's'} and ${swings} swing setup${swings === 1 ? '' : 's'} passed today's filters`, C.purple)}
    </Card>
  );
}
