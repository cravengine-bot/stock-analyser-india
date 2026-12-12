import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { MultiLineChart } from '../components/ProCharts';
import { LineChart } from '../components/Charts';
import { checkAlerts } from '../alerts';
import { checkForAppUpdate, updatesInfo, useApkUpdate } from '../updates';
import { JS_VERSION } from '../version';
import { TopBar, useApp } from '../appctx';
import { Confetti } from '../components/Motion';
import { Icon } from '../components/Icons';
import { fetchDaily, googleNews } from '../engine/data';
import { nseFiiDiiCash, nseIpoDetail, nseOpenIpos } from '../engine/nse';
import { marketStatus, NSE_HOLIDAYS, SPECIAL_SESSIONS } from '../engine/holidays';
import { fetchQuotes } from '../engine/quotes';
import { setUpstoxTokenCache, testUpstoxToken, upstoxOptionChain, UPSTOX_TOKEN_KEY } from '../engine/upstox';
import { charges, freshAccount, PAPER_START, useStored } from '../store';
import { C, dayName, fmt, inr, signed, tone, THEME_KEY } from '../theme';
import * as Updates from 'expo-updates';
import * as LocalAuth from 'expo-local-authentication';
import { NewListings, TrackCard } from './Setups';
import { Badge, Card, Row, showScoreGuide, styles } from './Stock';

export const MENU = [
  ['paper', 'Paper trading', 'wallet', '₹10 lakh virtual account — practise the setups'],
  ['alerts', 'Price alerts', 'bell', 'Notify me when a price is crossed'],
  ['ipo', 'IPOs & new listings', 'rocket', 'Mainboard & SME, listed in the last 260 days'],
  ['fo', 'F&O & FII data', 'chart', 'Open interest, put/call ratio, FII positioning'],
  ['holidays', 'Market holidays', 'calendar', 'NSE trading holidays & market status'],
  ['track', 'Track record', 'trophy', 'How the published picks actually did'],
  ['compare', 'Compare stocks', 'chart', 'Two stocks side by side on one chart'],
  ['guide', 'How setups are built', 'info', 'Score labels, rules, backtests, data sources'],
  ['upstox', 'Upstox live data', 'chart', 'Add your Upstox token for faster live prices'],
  ['updates', 'App updates', 'rocket', 'Version and small over-the-air updates'],
];

export function MoreScreen({ page, setPage }) {
    const back = () => setPage(null);
  if (page === 'paper') return <PaperPage onBack={back} />;
  if (page === 'alerts') return <AlertsPage onBack={back} />;
  if (page === 'ipo') return <IpoPage onBack={back} />;
  if (page === 'fo') return <FoPage onBack={back} />;
  if (page === 'holidays') return <HolidaysPage onBack={back} />;
  if (page === 'track') return <TrackPage onBack={back} />;
  if (page === 'guide') return <GuidePage onBack={back} />;
  if (page === 'upstox') return <UpstoxPage onBack={back} />;
  if (page === 'updates') return <UpdatesPage onBack={back} />;
  if (page === 'compare') return <ComparePage onBack={back} />;
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="More" />
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        {MENU.map(([k, label, icon, sub]) => (
          <Pressable key={k} onPress={() => setPage(k)} style={[styles.pick, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
            <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: C.blue + '1f', alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} color={C.blue} /></View>
            <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: '700', fontSize: 15 }}>{label}</Text><Text style={styles.small}>{sub}</Text></View>
            <Text style={{ color: C.muted }}>›</Text>
          </Pressable>
        ))}
        <RiskSetting />
        <EntryAlertSwitch />
        <ThemeSwitch />
        <LockSwitch />
        <Text style={{ color: C.text, fontWeight: '700', marginTop: 16 }}>Version {JS_VERSION}</Text>
        <Text style={[styles.small, { marginTop: 4 }]}>Arth (formerly Stock Analyser India) · Rules-based technical setups for education and research. Not investment advice or a SEBI-registered recommendation.</Text>
      </ScrollView>
    </View>
  );
}

/** Rupees the user is willing to lose on one trade; used for quantity and cost on every plan */
function RiskSetting() {
  const [risk, save] = useStored('riskPerTrade', 1000);
  return (
    <View style={[styles.pick, { gap: 8 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text style={{ fontSize: 18 }}>🎯</Text>
        <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: '700' }}>Risk per trade</Text><Text style={styles.small}>Money you accept losing if the stop is hit. Plans show quantity and costs for this.</Text></View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {[250, 500, 1000, 2000, 5000].map((v) => (
          <Pressable key={v} onPress={() => save(v)} style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 14, backgroundColor: risk === v ? C.blue : C.card2 }}>
            <Text style={{ color: risk === v ? C.onAccent : C.text, fontSize: 12, fontWeight: '700' }}>₹{v.toLocaleString('en-IN')}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** Notify when a home-page intraday pick reaches its entry between 9:30 and 11:30 */
function EntryAlertSwitch() {
  const [on, save] = useStored('entryAlerts', true);
  return (
    <Pressable onPress={() => save(!on)} style={[styles.pick, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
      <Text style={{ fontSize: 18 }}>🔔</Text>
      <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: '700' }}>Entry alerts for today's picks</Text><Text style={styles.small}>A notification when an intraday pick reaches its entry between 9:30 and 11:30 AM</Text></View>
      <View style={{ width: 46, height: 28, borderRadius: 14, backgroundColor: on ? C.green : C.card2, padding: 3, alignItems: on ? 'flex-end' : 'flex-start' }}>
        <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: '#fff' }} />
      </View>
    </Pressable>
  );
}

/** Fingerprint / face / PIN lock when the app opens (checked in index.js before anything loads) */
function LockSwitch() {
  const [on, save] = useStored('appLock', false);
  const toggle = async () => {
    if (!on) {
      const ok = (await LocalAuth.hasHardwareAsync().catch(() => false)) && (await LocalAuth.isEnrolledAsync().catch(() => false));
      if (!ok) { Alert.alert('No fingerprint set up', 'Add a fingerprint or screen lock in your phone settings first.'); return; }
      const r = await LocalAuth.authenticateAsync({ promptMessage: 'Confirm to turn on app lock' }).catch(() => ({ success: false }));
      if (!r.success) return;
    }
    await save(!on);
  };
  return (
    <Pressable onPress={toggle} style={[styles.pick, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
      <Text style={{ fontSize: 18 }}>🔒</Text>
      <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: '700' }}>App lock</Text><Text style={styles.small}>Ask for fingerprint or screen lock when Arth opens</Text></View>
      <View style={{ width: 46, height: 28, borderRadius: 14, backgroundColor: on ? C.green : C.card2, padding: 3, alignItems: on ? 'flex-end' : 'flex-start' }}>
        <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: '#fff' }} />
      </View>
    </Pressable>
  );
}

/** Dark / light look. Saving restarts the app so every screen picks up the new colours. */
function ThemeSwitch() {
  const [, save] = useStored(THEME_KEY, 'dark');
  const pick = async (m) => {
    if (m === (C.choice || C.mode)) return;
    await save(m);
    Updates.reloadAsync().catch(() => Alert.alert('Theme saved', 'Close and reopen the app to see the new look.'));
  };
  return (
    <View style={[styles.pick, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
      <Text style={{ fontSize: 18 }}>{C.mode === 'dark' ? '🌙' : '☀️'}</Text>
      <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: '700' }}>Appearance</Text><Text style={styles.small}>Dark, light, or Auto to follow your phone</Text></View>
      <View style={{ flexDirection: 'row', backgroundColor: C.card2, borderRadius: 10, padding: 3 }}>
        {[['dark', 'Dark'], ['light', 'Light'], ['system', 'Auto']].map(([k, l]) => { const on = (C.choice || C.mode) === k; return (
          <Pressable key={k} onPress={() => pick(k)} style={{ paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8, backgroundColor: on ? C.blue : 'transparent' }}>
            <Text style={{ color: on ? C.onAccent : C.muted, fontWeight: '700', fontSize: 12 }}>{l}</Text>
          </Pressable>
        ); })}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- Upstox token (stays on this phone)
function UpstoxPage({ onBack }) {
  const [saved, save] = useStored(UPSTOX_TOKEN_KEY, null);
  const [text, setText] = useState(''), [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  const check = async (t) => {
    setBusy(true);
    try { const p = await testUpstoxToken(t); setMsg({ ok: true, t: `Working · Nifty 50 ${fmt(p)}` }); return true; }
    catch (e) { setMsg({ ok: false, t: `Not working: ${e.message}` }); return false; }
    finally { setBusy(false); }
  };
  const onSave = async () => {
    const t = text.trim();
    if (!t || !(await check(t))) return;
    await save(t); setUpstoxTokenCache(t); setText('');
  };
  const onRemove = async () => { await save(null); setUpstoxTokenCache(null); setMsg(null); };
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="Upstox live data" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
        <Card title="Status">
          <Row k="Upstox token" v={saved ? `Saved (…${saved.slice(-4)})` : 'Not added'} color={saved ? C.green : C.muted} />
          <Row k="Live prices from" v={saved ? 'Upstox, then NSE/Yahoo if needed' : 'NSE and Yahoo'} />
          {msg && <Text style={[styles.small, { color: msg.ok ? C.green : C.red, marginTop: 6 }]}>{msg.t}</Text>}
          {saved && (
            <View style={{ flexDirection: 'row', gap: 16, marginTop: 10 }}>
              <Pressable onPress={() => check(saved)}><Text style={{ color: C.blue }}>{busy ? 'Checking…' : 'Test'}</Text></Pressable>
              <Pressable onPress={onRemove}><Text style={{ color: C.red }}>Remove</Text></Pressable>
            </View>
          )}
        </Card>
        <Card title={saved ? 'Replace token' : 'Add token'} style={{ marginTop: 14 }}>
          <TextInput value={text} onChangeText={setText} placeholder="Paste your Upstox Analytics token" placeholderTextColor={C.muted} autoCapitalize="none" autoCorrect={false} secureTextEntry style={[styles.search, { flex: 0, marginTop: 4 }]} />
          <Pressable onPress={onSave} disabled={busy || !text.trim()} style={{ marginTop: 10 }}><Text style={{ color: text.trim() ? C.blue : C.muted, fontWeight: '700' }}>{busy ? 'Checking…' : 'Test and save'}</Text></Pressable>
          <Text style={[styles.small, { marginTop: 10 }]}>Get it at account.upstox.com/developer/apps → Analytics → Generate Token. It is read-only (cannot place orders) and lasts one year. It is kept only on this phone.</Text>
        </Card>
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------- paper trading
const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const istMins = () => { const d = new Date(Date.now() + 19800000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };

function PaperPage({ onBack }) {
  const [acct, saveAcct] = useStored('paper', null);
  const A = acct || freshAccount();
  const [Q, setQ] = useState({}), [loading, setLoading] = useState(false);
  const closePos = useCallback((a, pos, price, reason) => {
    const d = pos.side === 'SELL' ? -1 : 1;
    const value = pos.qty * price, fee = charges(pos.kind, d > 0 ? 'SELL' : 'BUY', value);
    const gross = d * (price - pos.entry) * pos.qty;
    const pnl = gross - fee - (pos.fees || 0);
    return { ...a, cash: a.cash + pos.margin + gross - fee, positions: a.positions.filter((p) => p.id !== pos.id), history: [{ ...pos, exit: price, exitAt: Date.now(), reason, pnl }, ...a.history].slice(0, 200) };
  }, []);
  const refresh = useCallback(async () => {
    if (!A.positions.length) return;
    setLoading(true);
    const q = await fetchQuotes([...new Set(A.positions.map((p) => p.symbol))]);
    setQ(q);
    // apply stops / targets / intraday square-off
    const today = istToday(), late = istMins() >= 15 * 60 + 20;
    let a = acct || freshAccount();
    for (const pos of a.positions) {
      const px = q[pos.symbol]?.price;
      if (pos.kind === 'Intraday' && (pos.day < today || (late && pos.day === today))) {
        let exit = px;
        if (pos.day < today) { try { const { bars } = await fetchDaily(pos.symbol, '1mo'); exit = bars.find((b) => b.date === pos.day)?.c ?? px; } catch {} }
        if (isFinite(exit)) a = closePos(a, pos, exit, 'Auto square-off (day close)');
        continue;
      }
      if (!isFinite(px)) continue;
      const d = pos.side === 'SELL' ? -1 : 1;
      if (pos.stop && d * (px - pos.stop) <= 0) a = closePos(a, pos, pos.stop, 'Stop-loss');
      else if (pos.target && d * (px - pos.target) >= 0) a = closePos(a, pos, pos.target, 'Target');
    }
    if (a !== acct) await saveAcct(a);
    setLoading(false);
  }, [acct]);
  useEffect(() => { refresh(); }, [A.positions.length]);
  useEffect(() => { const t = setInterval(() => marketStatus().state === 'open' && refresh(), 60e3); return () => clearInterval(t); }, [refresh]);
  const open = A.positions.map((p) => ({ ...p, px: Q[p.symbol]?.price, pnl: Q[p.symbol]?.price != null ? (p.side === 'SELL' ? -1 : 1) * (Q[p.symbol].price - p.entry) * p.qty : null }));
  const unreal = open.reduce((s, p) => s + (p.pnl || 0), 0);
  const equity = A.cash + open.reduce((s, p) => s + p.margin, 0) + unreal;
  const realised = A.history.reduce((s, h) => s + h.pnl, 0);
  const wins = A.history.filter((h) => h.pnl > 0).length;
  const sell = (p) => Alert.alert(`${p.side === 'SELL' ? 'Buy back' : 'Sell'} ${p.qty} ${p.symbol.replace(/\.(NS|BO)$/, '')}?`, p.px ? `at about ${inr(p.px)}` : 'price unavailable', [
    { text: 'Cancel', style: 'cancel' },
    { text: p.side === 'SELL' ? 'Buy back' : 'Sell', onPress: () => p.px && saveAcct((a) => closePos(a || freshAccount(), p, p.px, 'Manual exit')) },
  ]);
  // Confetti when a trade closes at its target (or any winning exit) since the page opened
  const [burst, setBurst] = useState(0), seen = React.useRef(null);
  useEffect(() => {
    const n = A.history.length;
    if (seen.current != null && n > seen.current) { const h = A.history[0]; if (h && (h.reason === 'Target' || h.pnl > 0)) setBurst(Date.now()); }
    seen.current = n;
  }, [A.history.length]);
  const reset = () => Alert.alert('Reset paper account?', 'All positions and history are cleared and cash goes back to ₹10,00,000.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Reset', style: 'destructive', onPress: () => saveAcct(freshAccount()) }]);
  return (
    <View style={{ flex: 1 }}>
      <Confetti burst={burst} />
      <TopBar title="Paper trading" onBack={onBack} onReload={refresh} right={<Pressable onPress={reset}><Text style={{ color: C.muted, fontSize: 12 }}>Reset</Text></Pressable>} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 30 }}>
        <Card>
          <Text style={styles.small}>Account value</Text>
          <Text style={[styles.price, { fontSize: 26 }]}>{inr(equity, 0)}</Text>
          <Text style={{ color: tone(equity - PAPER_START), fontWeight: '700' }}>{signed(equity - PAPER_START, 0, '')} ₹ ({signed((equity / PAPER_START - 1) * 100)}) since start</Text>
          <Row k="Cash" v={inr(A.cash, 0)} />
          <Row k="Open P&L" v={`${signed(unreal, 0, '')} ₹`} color={tone(unreal)} />
          <Row k="Realised P&L (after charges)" v={`${signed(realised, 0, '')} ₹`} color={tone(realised)} />
          {A.history.length > 0 && <Row k="Closed trades" v={`${A.history.length} · ${Math.round((100 * wins) / A.history.length)}% winners`} />}
        </Card>
        {A.history.length >= 2 && <PaperReport history={A.history} />}
        <Text style={styles.h2}>Open positions</Text>
        {!open.length && <Text style={styles.muted}>None. Open a stock and tap “Paper trade”.</Text>}
        {open.map((p) => (
          <Pressable key={p.id} onPress={() => sell(p)} style={styles.pick}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ color: C.text, fontWeight: '800', flex: 1 }}>{p.symbol.replace(/\.(NS|BO)$/, '')} <Text style={styles.small}>{p.qty} @ {fmt(p.entry)}</Text></Text>
              {p.side === 'SELL' && <Badge text="SHORT" color={C.red} />}
              <Badge text={p.kind} color={p.kind === 'Intraday' ? C.amber : '#60a5fa'} />
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
              <Text style={styles.kv}>LTP {p.px ? fmt(p.px) : '…'}</Text>
              <Text style={styles.kv}>SL {p.stop ? fmt(p.stop) : '—'}</Text>
              <Text style={styles.kv}>Target {p.target ? fmt(p.target) : '—'}</Text>
              <Text style={{ color: tone(p.pnl), fontWeight: '700', fontSize: 12 }}>{p.pnl != null ? `${signed(p.pnl, 0, '')} ₹` : ''}</Text>
            </View>
            <Text style={styles.small}>Tap to {p.side === 'SELL' ? 'buy back' : 'sell'}</Text>
          </Pressable>
        ))}
        <Text style={styles.h2}>History</Text>
        {!A.history.length && <Text style={styles.muted}>No closed trades yet.</Text>}
        {A.history.slice(0, 40).map((h) => (
          <View key={h.id + h.exitAt} style={[styles.row, { borderBottomWidth: 1, borderColor: C.grid }]}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: C.text, fontSize: 13 }}>{h.symbol.replace(/\.(NS|BO)$/, '')} · {h.side === 'SELL' ? 'Short · ' : ''}{h.kind} · {h.qty} × {fmt(h.entry)} → {fmt(h.exit)}</Text>
              <Text style={styles.small}>{h.reason} · {new Date(h.exitAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</Text>
            </View>
            <Text style={{ color: tone(h.pnl), fontWeight: '700' }}>{signed(h.pnl, 0, '')} ₹</Text>
          </View>
        ))}
        <Text style={[styles.small, { marginTop: 12 }]}>Virtual money. Fills use the latest quote (NSE, 1–3 min delay); charges approximate brokerage, STT, exchange fees, GST and stamp duty. Stops/targets trigger when the app sees the price cross them, so real fills could differ.</Text>
      </ScrollView>
    </View>
  );
}

// Paper trading report: profit curve, win/loss stats, best and worst trades
function PaperReport({ history }) {
  const { width } = useWindowDimensions();
  const H = [...history].reverse(); // oldest first
  let run = 0;
  const curve = [0, ...H.map((h) => (run += h.pnl))];
  const wins = H.filter((h) => h.pnl > 0), losses = H.filter((h) => h.pnl <= 0);
  const avg = (a) => (a.length ? a.reduce((s, h) => s + h.pnl, 0) / a.length : 0);
  const best = H.reduce((a, b) => (b.pnl > a.pnl ? b : a)), worst = H.reduce((a, b) => (b.pnl < a.pnl ? b : a));
  const grossWin = wins.reduce((s, h) => s + h.pnl, 0), grossLoss = -losses.reduce((s, h) => s + h.pnl, 0);
  const name = (h) => h.symbol.replace(/\.(NS|BO)$/, '');
  return (
    <Card title="Report" style={{ marginTop: 14 }}>
      <Text style={styles.small}>Profit curve (₹, after charges, trade by trade)</Text>
      <LineChart data={curve} width={width - 56} height={110} color={run >= 0 ? C.green : C.red} />
      <Row k="Win rate" v={`${Math.round((100 * wins.length) / H.length)}% (${wins.length} won · ${losses.length} lost)`} />
      <Row k="Average win / loss" v={`${signed(avg(wins), 0, '')} ₹ / ${signed(avg(losses), 0, '')} ₹`} />
      {grossLoss > 0 && <Row k="Profit factor" v={(grossWin / grossLoss).toFixed(2)} color={grossWin > grossLoss ? C.green : C.red} />}
      <Row k="Best trade" v={`${name(best)} ${signed(best.pnl, 0, '')} ₹`} color={C.green} />
      <Row k="Worst trade" v={`${name(worst)} ${signed(worst.pnl, 0, '')} ₹`} color={C.red} />
    </Card>
  );
}

// ---------------------------------------------------------------- alerts
function AlertsPage({ onBack }) {
  const [alerts, saveAlerts] = useStored('alerts', []);
  const [move, saveMove] = useStored('moveAlert', { pct: 0, sent: {} });
  const [busy, setBusy] = useState(false);
  const L = alerts || [];
  const del = (a) => saveAlerts((l) => l.filter((x) => x.id !== a.id));
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="Price alerts" onBack={onBack} right={<Pressable onPress={async () => { setBusy(true); await checkAlerts({ force: true }); setBusy(false); }}><Text style={{ color: C.blue, fontSize: 12 }}>{busy ? 'Checking…' : 'Check now'}</Text></Pressable>} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 30 }}>
        <Card title="Watchlist move alert">
          <Text style={styles.small}>Notify me once a day when any watchlist stock moves up or down more than:</Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            {[0, 2, 3, 5].map((p) => (
              <Pressable key={p} onPress={() => saveMove({ ...(move || {}), pct: p })} style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 14, backgroundColor: (move?.pct || 0) === p ? C.blue : C.card2 }}>
                <Text style={{ color: C.text, fontSize: 12, fontWeight: '700' }}>{p ? `${p}%` : 'Off'}</Text>
              </Pressable>
            ))}
          </View>
        </Card>
        {!L.length && <Card style={{ marginTop: 14 }}><Text style={styles.muted}>No price alerts. Open a stock and tap 🔔 to add one.</Text></Card>}
        {L.map((a) => (
          <Pressable key={a.id} onLongPress={() => del(a)} style={[styles.pick, { opacity: a.triggered ? 0.65 : 1 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ color: C.text, fontWeight: '800', flex: 1 }}>{a.symbol.replace(/\.(NS|BO)$/, '')} {a.op === 'above' ? '↑ above' : '↓ below'} {inr(a.price)}</Text>
              <Badge text={a.triggered ? 'Triggered' : 'Active'} color={a.triggered ? C.green : C.amber} />
            </View>
            <Text style={styles.small}>{a.triggered ? `Hit ${inr(a.triggered.price)} on ${new Date(a.triggered.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : a.last ? `Last seen ${inr(a.last)}` : 'Waiting for the first check'} · long-press to delete</Text>
          </Pressable>
        ))}
        {L.some((a) => a.triggered) && <Pressable onPress={() => saveAlerts((l) => l.filter((x) => !x.triggered))}><Text style={{ color: C.blue, marginTop: 10 }}>Clear triggered alerts</Text></Pressable>}
        <Text style={[styles.small, { marginTop: 12 }]}>Checked every minute while the app is open during market hours, and about every 15 minutes in the background. On Samsung phones, set Settings → Apps → Stock Analyser India → Battery → Unrestricted for reliable background alerts.</Text>
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------- IPOs & new listings
/** Consider / Neutral / Avoid for an open IPO from NSE data: who is bidding (big institutions vs retail), fresh money vs owners selling, overall demand and board. Education only. */
function listingPlan(x, d = {}, w = {}) {
  const n = (v) => { const k = parseFloat(String(v ?? '').replace(/[^0-9.]/g, '')); return isFinite(k) ? k : null; };
  const sub = n(x.subscribed), sme = x.series === 'SME';
  const m = /(\d{1,2})-([A-Za-z]{3})-(\d{4})/.exec(String(x.end || ''));
  const mi = m ? 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(m[2][0].toUpperCase() + m[2].slice(1, 3).toLowerCase()) / 3 : -1;
  const end = m && mi >= 0 ? new Date(+m[3], mi, +m[1], 17).getTime() : NaN;
  const lastDay = !isFinite(end) || end - Date.now() < 36e5 * 24;
  let score = 0; const plus = [], minus = [];
  const { qib, retail, fresh, ofs } = d;
  if (qib != null) {
    if (qib >= 20) { score += 2; plus.push(`big institutions bid ${qib}×`); }
    else if (qib >= 5) { score += 1; plus.push(`institutions bid ${qib}×`); }
    else if (qib < 1 && lastDay) { score -= 2; minus.push(`institutions bid only ${qib}×`); }
    else if (qib < 2) { score -= 1; minus.push(`weak institutional demand (${qib}×)`); }
    if (retail != null && retail > 3 * Math.max(qib, 0.1) && qib < 5) { score -= 1; minus.push('demand comes mostly from retail, not big investors'); }
  }
  if (fresh != null || ofs != null) {
    const tot = (fresh || 0) + (ofs || 0), ofsPct = tot ? Math.round(((ofs || 0) / tot) * 100) : null;
    if (ofsPct != null && ofsPct >= 70) { score -= 1; minus.push(`${ofsPct}% is existing owners selling, not new money for the company`); }
    else if (ofsPct != null && ofsPct <= 30) { score += 1; plus.push(`${100 - ofsPct}% is fresh money for the company`); }
  }
  if (sub != null) {
    const good = sme ? 50 : 10, ok = sme ? 10 : 2;
    if (sub >= good) { score += 1; plus.push(`overall ${sub}× subscribed`); }
    else if (sub < ok && lastDay) { score -= 1; minus.push(`overall only ${sub}× subscribed`); }
  }
  if (sme) { score -= 1; minus.push('SME shares are small and can be hard to sell'); }
  // The wider picture: market mood, how recent IPOs have done, and the news about this company
  if (w.regime > 0) { score += 1; plus.push('Nifty is in an uptrend (IPOs usually list better then)'); }
  else if (w.regime < 0) { score -= 1; minus.push('Nifty is in a downtrend (listings often suffer)'); }
  if (w.ipoHeat != null) {
    if (w.ipoHeat >= 10) { score += 1; plus.push(`recent IPOs are up ${w.ipoHeat}% (median) since listing`); }
    else if (w.ipoHeat <= -5) { score -= 1; minus.push(`recent IPOs are down ${Math.abs(w.ipoHeat)}% (median) since listing`); }
  }
  const nw = (w.news || {})[x.sym + x.series];
  if (nw) {
    if (nw.score >= 2) { score += 1; plus.push(`news is positive (${nw.good} good vs ${nw.bad} bad headlines)`); }
    else if (nw.score <= -1) { score -= 1; minus.push(`news has warnings (${nw.bad} negative headlines${nw.example ? `, e.g. "${nw.example}"` : ''})`); }
  }
  const known = qib != null || fresh != null || ofs != null;
  const parts = [plus.length && `Good: ${plus.join(', ')}.`, minus.length && `Risk: ${minus.join(', ')}.`].filter(Boolean).join(' ');
  const band = String(x.band || '').match(/[0-9]+(?:\.[0-9]+)?/g), hi = band ? +band[band.length - 1] : null;
  const why = parts || 'Little data from NSE.';
  if (!lastDay && (qib == null || score < 3)) return { v: 'Wait', score, why, plan: ['Do not decide yet: most bids, especially from big institutions, come on the last day.', 'Open this page again on the last day before 3 PM and follow the Take or Skip plan shown then.'] };
  // Expected listing gain for THIS IPO, built from its own numbers (rule of thumb, not backtested)
  const lg = (v) => Math.log10(1 + Math.max(0, v || 0));
  const tot = (fresh || 0) + (ofs || 0), ofsPct = tot ? ((ofs || 0) / tot) * 100 : 50;
  let exp = -4 + 9 * lg(qib ?? sub) + 4 * lg(sub) + 2 * lg(d.nii) - 0.06 * (ofsPct - 50)
    + 3 * Math.sign(w.regime || 0) + 0.25 * Math.max(-20, Math.min(30, w.ipoHeat || 0)) + 1.5 * Math.max(-2, Math.min(2, nw?.score || 0)) - (sme ? 3 : 0);
  exp = Math.round(Math.max(-25, Math.min(90, exp)));
  const take = score >= 3 && exp >= 5;
  if (!take || !hi) return { v: 'Skip', score, exp, why: `${why} Expected listing move about ${exp > 0 ? '+' : ''}${exp}%.`, plan: [
    'Do not apply in this IPO.',
    exp < 0 ? 'Odds favour a listing at or below the issue price; the money is better kept free.' : 'The likely listing gain is too small for the risk.',
    'If you still like the company, wait 2–4 weeks after listing: look at it again in "Recently listed — with analysis" once the price settles and only buy if it holds above its listing-day high.'] };
  const t1g = Math.max(3, Math.round(exp * 0.6)), t2g = Math.max(t1g + 3, exp), stopg = Math.max(3, Math.min(10, Math.round(exp / 4)));
  const targets = { issue: hi, t1: Math.round(hi * (1 + t1g / 100)), t2: Math.round(hi * (1 + t2g / 100)), stop: Math.round(hi * (1 - stopg / 100)), g1: t1g, g2: t2g, sg: stopg };
  return { v: 'Take', score, exp, targets, why: `${why} Expected listing move about +${exp}%.`, plan: [
    `Apply at the cut-off price (₹${hi}) on the last day${sme ? '; SME lots are large, so put in only money you can lock up' : ', 1 lot is enough to test it'}.`,
    `Listing day: if it opens at or above Target 1 ₹${targets.t1} (+${t1g}%), sell half at the open and keep the rest for Target 2 ₹${targets.t2} (+${t2g}%).`,
    `If it opens between ₹${hi} and ₹${targets.t1}, hold for Target 1 but sell everything if it falls below ₹${targets.stop} (−${stopg}%).`,
    `If it opens below ₹${targets.stop}, sell at once and do not average down.`,
    'Not allotted? Do not chase it on listing day above Target 1.'] };
}

/** Long-term holding view for an IPO (months to years), separate from listing-day gains. Rule of thumb, not backtested. */
function holdPlan(x, d = {}, w = {}, L = {}) {
  const sme = x.series === 'SME';
  const band = String(x.band || '').match(/[0-9]+(?:\.[0-9]+)?/g), hi = band ? +band[band.length - 1] : null;
  const { qib, retail, fresh, ofs } = d;
  const tot = (fresh || 0) + (ofs || 0), freshPct = tot ? Math.round(((fresh || 0) / tot) * 100) : null;
  const nw = (w.news || {})[x.sym + x.series];
  let s = 0; const plus = [], minus = [];
  if (freshPct != null) {
    if (freshPct >= 60) { s += 2; plus.push(`${freshPct}% of the money goes into the business`); }
    else if (freshPct <= 30) { s -= 2; minus.push(`only ${freshPct}% goes into the business; owners are mostly cashing out`); }
  }
  if (qib != null) {
    if (qib >= 30) { s += 2; plus.push(`big institutions bid ${qib}×, a sign they rate the business`); }
    else if (qib >= 10) { s += 1; plus.push(`institutions bid ${qib}×`); }
    else if (qib < 3) { s -= 2; minus.push(`institutions bid only ${qib}×`); }
    if (retail != null && retail > 3 * Math.max(qib, 0.1)) { s -= 1; minus.push('demand is mostly retail hype'); }
  }
  if (sme) { s -= 2; minus.push('SME stocks trade thinly and are hard to exit'); }
  if (nw && nw.score <= -1) { s -= 2; minus.push('warning signs in the news'); }
  else if (nw && nw.score >= 2) { s += 1; plus.push('news flow is positive'); }
  const why = [plus.length && `Good: ${plus.join(', ')}.`, minus.length && `Risk: ${minus.join(', ')}.`].filter(Boolean).join(' ') || 'Little data to judge the business.';
  if (L.v === 'Wait') return { v: 'Wait', why, plan: ['Decide on the last day, once big institutions have bid.'] };
  const exp = L.exp ?? 0;
  if (s < 3 || !hi) return { v: 'Skip', why, plan: [
    'Not one to hold long term on today\'s data.',
    'If you get shares anyway, follow the listing plan and do not turn a listing trade into a long-term hold.',
    'Look at it again after its first 2 quarterly results; buy only if sales and profit grow and the price stays above the issue price.'] };
  const g1 = Math.min(60, Math.round(Math.max(exp, 5) * 0.8 + 5 + 2 * s)), g2 = Math.round(g1 * 1.6);
  const stop = Math.round(hi * 0.85);
  return { v: 'Take', why, targets: { t1: Math.round(hi * (1 + g1 / 100)), t2: Math.round(hi * (1 + g2 / 100)), g1, g2, stop }, plan: [
    `Apply at the cut-off price (₹${hi}). Plan to hold 1–2 years, not just for listing day.`,
    `Targets: ₹${Math.round(hi * (1 + g1 / 100))} (+${g1}%) in about 12 months, then ₹${Math.round(hi * (1 + g2 / 100))} (+${g2}%) if results keep growing.`,
    `Exit if it closes a full week below ₹${stop} (−15% from the issue price).`,
    'Expect a dip around 30 and 90 days after listing, when anchor investors may sell; do not panic-sell then if results are fine.',
    'Check each quarterly result: if sales or profit fall two quarters in a row, exit.',
    'Not allotted? Buy only after listing if it holds above the issue price for 2–3 weeks.'] };
}

export function ipoVerdict(x, d = {}, w = {}) {
  const L = listingPlan(x, d, w);
  return { ...L, hold: holdPlan(x, d, w, L) };
}

function IpoPage({ onBack }) {
  const { feed, run } = useApp();
  const [news, setNews] = useState(null);
  useEffect(() => {
    Promise.all([googleNews('IPO opens for subscription NSE', 10), googleNews('SME IPO subscription NSE Emerge', 10)])
      .then(([a, b]) => { const seen = new Set(); setNews([...a, ...b].filter((x) => (seen.has(x.title) ? false : seen.add(x.title))).sort((x, y) => (y.time || 0) - (x.time || 0)).slice(0, 15)); })
      .catch(() => setNews([]));
  }, []);
  const [ipos, setIpos] = useState(null);
  useEffect(() => { nseOpenIpos().then(setIpos).catch(() => setIpos([])); }, []);
  const [det, setDet] = useState({});
  const [ipoNews, setIpoNews] = useState({});
  useEffect(() => {
    const GOOD = /oversubscri|strong|robust|anchor|gmp (rises|up|jumps)|profit (rises|jumps|up)|growth|top pick|subscribe rating|bullish/i;
    const BAD = /\bloss|sebi|probe|fraud|raid|default|decline|weak|gmp (falls|drops|crash|down)|avoid|controvers|lawsuit|penalty/i;
    (ipos || []).slice(0, 12).forEach((x) => googleNews(`${(x.name || x.sym).replace(/limited|ltd\.?/gi, '').trim()} IPO`, 30).then((items) => {
      const good = items.filter((i) => GOOD.test(i.title)).length, badItems = items.filter((i) => BAD.test(i.title));
      setIpoNews((o) => ({ ...o, [x.sym + x.series]: { good, bad: badItems.length, score: good - 2 * badItems.length, example: badItems[0]?.title?.slice(0, 70) } }));
    }).catch(() => {}));
  }, [ipos]);
  useEffect(() => {
    (ipos || []).slice(0, 12).forEach((x) => nseIpoDetail(x.sym, x.series).then((d) => setDet((o) => ({ ...o, [x.sym + x.series]: d }))).catch(() => {}));
  }, [ipos]);
  const D = feed.D, listings = feed.M?.listings || [];
  const recentIpos = (D?.newListings || []).filter((l) => l.board !== 'SME' && l.days <= 90 && l.sinceListingPct != null);
  const ipoHeat = recentIpos.length >= 3 ? Math.round(recentIpos.map((l) => l.sinceListingPct).sort((a, b) => a - b)[Math.floor(recentIpos.length / 2)]) : null;
  const world = { regime: feed.M?.regime, ipoHeat, news: ipoNews };
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="IPOs & new listings" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 30 }}>
        {ipos?.length > 0 && (
          <>
            <Text style={styles.h2}>Open for subscription now (NSE)</Text>
            {ipos.map((x) => (
              <View key={x.sym + x.series} style={styles.pick}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ color: C.text, fontWeight: '800', flex: 1 }} numberOfLines={1}>{x.name || x.sym}</Text>
                  <Badge text={x.series === 'SME' ? 'SME' : 'Mainboard'} color={x.series === 'SME' ? C.amber : '#60a5fa'} />
                </View>
                <Text style={styles.small}>Price band {x.band || '—'}{x.lot ? ` · lot ${x.lot} shares` : ''}</Text>
                <Text style={styles.small}>Open {x.start || '—'} → closes {x.end || '—'}</Text>
                {x.subscribed != null && x.subscribed !== '' && <Text style={{ color: +x.subscribed >= 1 ? C.green : C.amber, fontSize: 12, fontWeight: '700' }}>Subscribed {x.subscribed}×</Text>}
                {(() => { const r = ipoVerdict(x, det[x.sym + x.series], world); const col = r.v === 'Take' ? C.green : r.v === 'Skip' ? C.red : C.amber; return (<>
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 6 }}>
                    <Badge text={r.v} color={col} />
                    <Text style={[styles.small, { flex: 1 }]}>{r.why}</Text>
                  </View>
                  <Text style={{ color: C.text, fontSize: 12, fontWeight: '800', marginTop: 6 }}>For listing gains: {r.v === 'Take' ? 'TAKE' : r.v === 'Skip' ? 'SKIP' : 'WAIT'}</Text>
                  {(r.plan || []).map((t, i) => <Text key={i} style={[styles.small, { marginTop: 2 }]}>{i + 1}. {t}</Text>)}
                  {r.hold && <>
                    <Text style={{ color: r.hold.v === 'Take' ? C.green : r.hold.v === 'Skip' ? C.red : C.amber, fontSize: 12, fontWeight: '800', marginTop: 8 }}>For holding long term: {r.hold.v === 'Take' ? 'TAKE' : r.hold.v === 'Skip' ? 'SKIP' : 'WAIT'}</Text>
                    <Text style={[styles.small, { marginTop: 2 }]}>{r.hold.why}</Text>
                    {r.hold.plan.map((t, i) => <Text key={i} style={[styles.small, { marginTop: 2 }]}>{i + 1}. {t}</Text>)}
                  </>}
                  </>); })()}
              </View>
            ))}
          </>
        )}
        <Text style={styles.h2}>Recently listed — with analysis</Text>
        {D ? <NewListings D={D} run={run} /> : <Text style={styles.muted}>Loading…</Text>}
        {listings.length > 0 && (
          <Card title={`All NSE listings in the last year (${listings.length})`} style={{ marginTop: 14 }}>
            {listings.slice(0, 40).map((l) => (
              <Pressable key={l.sym} onPress={() => run(`${l.sym}.NS`)}><Row k={`${l.sym} · ${l.board}`} v={dayName(l.listed)} /></Pressable>
            ))}
          </Card>
        )}
        <Text style={styles.h2}>Open & upcoming IPOs (news)</Text>
        <Text style={styles.small}>Latest IPO news headlines. Take / Skip / Wait on open IPOs is a rough guide from NSE data (institutional vs retail demand, fresh money vs owners selling, overall demand) plus market mood, how recent IPOs have done and news headlines. Targets are worked out for each IPO from its own numbers but are not backtested. Company financials and valuation are not included. Not advice. Always check the issue details on NSE/BSE or your broker before applying.</Text>
        {news === null && <Text style={styles.muted}>Loading headlines…</Text>}
        {(news || []).map((a, i) => (
          <Pressable key={i} onPress={() => a.link && Linking.openURL(a.link)} style={styles.news}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: C.text }}>{a.title}</Text>
              <Text style={styles.small}>{a.source}{a.time ? ` · ${new Date(a.time).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}</Text>
            </View>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------- F&O & FII
function FoPage({ onBack }) {
  const { feed, run } = useApp();
  const M = feed.M, P = M?.participants || feed.D?.market?.participants;
  const rows = useMemo(() => Object.entries(M?.fo?.bySymbol || {}).filter(([k, v]) => v.b && !/NIFTY|SENSEX|BANKEX/.test(k)), [M]);
  const top = (b) => rows.filter(([, v]) => v.b === b).sort((a, z) => Math.abs(z[1].oi) - Math.abs(a[1].oi)).slice(0, 8);
  const idx = (k) => M?.fo?.bySymbol?.[k];
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="F&O & FII data" onBack={onBack} sub={M?.fo?.date ? `NSE F&O bhavcopy · ${dayName(M.fo.date)}` : ''} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 30 }}>
        {!M && <Text style={styles.muted}>Loading… (published with the morning scan)</Text>}
        {P && (
          <Card title={`Who is positioned how (index futures) · ${P.date ? dayName(P.date) : ''}`}>
            {['FII', 'DII', 'PRO', 'CLIENT'].filter((k) => P[k]).map((k) => (
              <Row key={k} k={{ FII: 'Foreign institutions (FII)', DII: 'Domestic institutions (DII)', PRO: 'Proprietary traders', CLIENT: 'Retail & other clients' }[k]} v={`${P[k].indexFutLongPct}% long · net ${P[k].indexFutNet > 0 ? '+' : ''}${P[k].indexFutNet.toLocaleString('en-IN')}`} color={P[k].indexFutLongPct > 50 ? C.green : C.red} />
            ))}
            {P.reading && <Text style={[styles.small, { marginTop: 4 }]}>{P.reading}. FII index-futures positioning is a widely watched gauge of foreign money's short-term view.</Text>}
          </Card>
        )}
        <FiiDiiCash />
        <LiveChain name="NIFTY" ukey="NSE_INDEX|Nifty 50" expiry="current_week" />
        <LiveChain name="BANKNIFTY" ukey="NSE_INDEX|Nifty Bank" expiry="current_month" />
        {['NIFTY', 'BANKNIFTY', 'FINNIFTY'].filter(idx).map((k) => (
          <Card key={k} title={`${k} options (expiry ${idx(k).exp || ''})`}>
            <Row k="Put/Call ratio (OI)" v={`${idx(k).pcr}`} color={idx(k).pcr > 1.2 ? C.green : idx(k).pcr < 0.7 ? C.red : C.text} />
            <Row k="Max pain" v={fmt(idx(k).mp, 0)} />
            <Row k="Biggest put OI (support)" v={fmt(idx(k).pw, 0)} color={C.green} />
            <Row k="Biggest call OI (resistance)" v={fmt(idx(k).cw, 0)} color={C.red} />
          </Card>
        ))}
        {[['Long build-up', C.green, 'price ↑ and open interest ↑ — fresh buying'], ['Short covering', '#a3e635', 'price ↑, OI ↓ — shorts exiting'], ['Short build-up', C.red, 'price ↓ and OI ↑ — fresh selling'], ['Long unwinding', C.amber, 'price ↓, OI ↓ — longs exiting']].map(([b, col, why]) => top(b).length > 0 && (
          <Card key={b} title={b}>
            <Text style={[styles.small, { marginBottom: 4 }]}>{why}</Text>
            {top(b).map(([s, v]) => <Pressable key={s} onPress={() => run(`${s}.NS`)}><Row k={s} v={`OI ${signed(v.oi)} · PCR ${v.pcr ?? '—'}`} color={col} /></Pressable>)}
          </Card>
        ))}
        <Text style={styles.small}>Source: NSE's official end-of-day F&O bhavcopy and participant-wise open interest files. Updated once a day with the morning scan. Live chains above come from Upstox.</Text>
      </ScrollView>
    </View>
  );
}

// FII/DII cash-market flows (NSE publishes them after the close)
function FiiDiiCash() {
  const [d, setD] = useState(null), [err, setErr] = useState(null);
  useEffect(() => { nseFiiDiiCash().then(setD).catch((e) => setErr(e.message)); }, []);
  if (err) return null; // NSE sometimes blocks the request; the card simply stays hidden
  return (
    <Card title={`FII/DII cash market${d ? ` · ${d.date}` : ''}`}>
      {!d && <Text style={styles.muted}>Loading from NSE…</Text>}
      {d && [['Foreign institutions (FII)', d.fii], ['Domestic institutions (DII)', d.dii]].map(([k, v]) => (
        <Row key={k} k={k} v={`${v.net > 0 ? 'Bought' : 'Sold'} ₹${fmt(Math.abs(v.net), 0)} cr net`} color={tone(v.net)} />
      ))}
      {d && <Text style={[styles.small, { marginTop: 4 }]}>Net buying minus selling in the cash market (₹ crore). FII bought ₹{fmt(d.fii.buy, 0)} cr and sold ₹{fmt(d.fii.sell, 0)} cr; DII bought ₹{fmt(d.dii.buy, 0)} cr and sold ₹{fmt(d.dii.sell, 0)} cr.</Text>}
    </Card>
  );
}

// Live option chain from Upstox (shown only when a token is saved); refreshes every minute while the market is open
function LiveChain({ name, ukey, expiry }) {
  const [token] = useStored(UPSTOX_TOKEN_KEY, null);
  const [d, setD] = useState(null), [err, setErr] = useState(null);
  const load = useCallback(async () => {
    try { setD(await upstoxOptionChain(ukey, expiry)); setErr(null); } catch (e) { setErr(e.message); }
  }, [ukey, expiry]);
  useEffect(() => { if (token) load(); }, [token, load]);
  useEffect(() => { if (!token) return; const t = setInterval(() => marketStatus().state === 'open' && load(), 60e3); return () => clearInterval(t); }, [token, load]);
  if (!token) return null;
  return (
    <Card title={`${name} live option chain${d ? ` · expiry ${dayName(d.expiry)}` : ''}`}>
      {err && <Text style={[styles.small, { color: C.red }]}>Upstox: {err}</Text>}
      {!d && !err && <Text style={styles.muted}>Loading from Upstox…</Text>}
      {d && (
        <>
          <Row k="Spot" v={fmt(d.spot)} />
          <Row k="Put/Call ratio (OI)" v={`${d.pcr}`} color={d.pcr > 1.2 ? C.green : d.pcr < 0.7 ? C.red : C.text} />
          <Row k="Max pain" v={fmt(d.maxPain, 0)} />
          <Row k="Biggest put OI (support)" v={fmt(d.putWall, 0)} color={C.green} />
          <Row k="Biggest call OI (resistance)" v={fmt(d.callWall, 0)} color={C.red} />
          <View style={{ flexDirection: 'row', marginTop: 8 }}>
            {['Call OI chg', 'Call ₹', 'Strike', 'Put ₹', 'Put OI chg'].map((h) => <Text key={h} style={[styles.small, { flex: 1, textAlign: 'center' }]}>{h}</Text>)}
          </View>
          {d.near.map((x) => (
            <View key={x.k} style={{ flexDirection: 'row', paddingVertical: 2, backgroundColor: x.k === d.atm ? C.card2 : 'transparent' }}>
              <Text style={{ flex: 1, textAlign: 'center', fontSize: 12, color: tone(x.cChg) }}>{(x.cChg / 1e5).toFixed(1)}L</Text>
              <Text style={{ flex: 1, textAlign: 'center', fontSize: 12, color: C.text }}>{fmt(x.cLtp, 1)}</Text>
              <Text style={{ flex: 1, textAlign: 'center', fontSize: 12, color: C.text, fontWeight: '700' }}>{x.k}</Text>
              <Text style={{ flex: 1, textAlign: 'center', fontSize: 12, color: C.text }}>{fmt(x.pLtp, 1)}</Text>
              <Text style={{ flex: 1, textAlign: 'center', fontSize: 12, color: tone(x.pChg) }}>{(x.pChg / 1e5).toFixed(1)}L</Text>
            </View>
          ))}
          <Text style={[styles.small, { marginTop: 6 }]}>Live from Upstox · updated {new Date(d.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} · refreshes every minute while the market is open.</Text>
        </>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- holidays
function HolidaysPage({ onBack }) {
  const st = marketStatus(), today = istToday();
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="Market holidays" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 30 }}>
        <Card title="Right now">
          <Row k="NSE" v={st.state === 'open' ? 'Open' : st.state === 'pre-open' ? 'Pre-open' : 'Closed'} color={st.state === 'open' ? C.green : C.amber} />
          <Text style={styles.small}>{st.reason}{st.next ? ` · next session ${dayName(st.next)}` : ''}</Text>
        </Card>
        <Card title="NSE trading holidays 2026 (equity & F&O)">
          {Object.entries(NSE_HOLIDAYS).map(([d, n]) => <Row key={d} k={dayName(d)} v={n} color={d < today ? C.muted : C.text} />)}
        </Card>
        {Object.keys(SPECIAL_SESSIONS).length > 0 && <Card title="Special sessions">{Object.entries(SPECIAL_SESSIONS).map(([d, n]) => <Row key={d} k={dayName(d)} v={n} />)}</Card>}
        <Text style={styles.small}>From NSE circulars. The morning scan skips these days automatically. The 2027 list will be added when NSE publishes it.</Text>
      </ScrollView>
    </View>
  );
}

const LOSS_ORDER = ['unconfirmed', 'entry', 'gap', 'stop', 'closed', 'time', 'nodata'];
const LOSS_TEXT = {
  unconfirmed: 'Setup not confirmed (first 15 min)',
  entry: 'Entry never reached',
  gap: 'Gapped past stop',
  stop: 'Stop hit first',
  closed: 'Closed without reaching target',
  time: 'Time exit, no target in 15 sessions',
  nodata: 'No price data',
};

function TrackPage({ onBack }) {
  const { feed } = useApp();
  const D = feed.D;
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="Track record" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 30 }}>
        {D?.drift?.warn && (
          <View style={{ backgroundColor: C.red + '22', borderRadius: 12, padding: 10, marginBottom: 10 }}>
            <Text style={{ color: C.red, fontWeight: '800' }}>⚠ Live results are below the backtest</Text>
            <Text style={styles.small}>Last {D.drift.n} picks won {D.drift.live}% (likely {Math.round(D.drift.range[0])}–{Math.round(D.drift.range[1])}%), but their backtests promised about {D.drift.expected}%. Treat picks with extra care until this recovers.</Text>
          </View>
        )}
        {D ? <TrackSummary T={D.trackRecord} /> : <Text style={styles.muted}>Loading…</Text>}
        {D?.trackRecord && <TrackByGroup T={D.trackRecord} />}
        {D && <TrackLosses days={D.trackDays} />}
        {D && <TrackDays days={D.trackDays} />}
        {D?.experiments && <TrackExperiments X={D.experiments} drift={D.drift} />}
        <Text style={[styles.small, { marginTop: 14 }]}>Every pick is either a WIN or a LOSS. A WIN means the entry was reached and Target 1 was hit. Anything else is a LOSS, with the reason shown.</Text>
      </ScrollView>
    </View>
  );
}

// Rule changes being tested quietly on the same picks; nothing changes until one wins over 20+ sessions
function TrackExperiments({ X, drift }) {
  const pct = (v) => (v == null ? '—' : `${Math.round(v)}%`), rr = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v}R`);
  return (
    <Card title="Being tested (not used for picks yet)">
      <Text style={styles.small}>{X.ready ? `${X.sessions} sessions recorded.` : `${X.sessions} of ${X.needed} sessions recorded. Results mean little until ${X.needed}.`}</Text>
      {X.list.map((e) => (
        <View key={e.key} style={{ marginTop: 8 }}>
          <Text style={{ color: C.text, fontWeight: '700', fontSize: 13 }}>{e.name}</Text>
          {e.test.picks + e.test.skipped ? (
            <Text style={styles.small}>
              With it: {pct(e.test.winRate)} wins, {rr(e.test.avgR)} avg on {e.test.picks} picks{e.test.skipped ? ` (${e.test.skipped} skipped)` : ''} · now: {pct(e.base.winRate)} wins, {rr(e.base.avgR)} avg
            </Text>
          ) : <Text style={styles.small}>No checked picks yet.</Text>}
        </View>
      ))}
      {drift && !drift.warn && drift.live != null && <Text style={[styles.small, { marginTop: 8 }]}>Live vs backtest (last {drift.n} intraday picks): {drift.live}% won, backtests expected about {drift.expected}%.</Text>}
      <Text style={[styles.small, { marginTop: 8 }]}>{X.note}</Text>
    </Card>
  );
}

// Headline numbers: last 30 sessions or all time, intraday and swing side by side
function TrackSummary({ T }) {
  const [all, setAll] = useState(false);
  if (!T) return null;
  const P = all && T.allTime ? T.allTime : T;
  const Col = ({ title, s }) => (
    <View style={{ flex: 1, backgroundColor: C.card2, borderRadius: 14, padding: 12 }}>
      <Text style={[styles.small, { fontWeight: '700' }]}>{title}</Text>
      {s?.trades ? (
        <>
          <Text style={{ color: s.winRate >= 50 ? C.green : C.red, fontSize: 26, fontWeight: '800', marginTop: 4 }}>{s.winRate}%</Text>
          <Text style={styles.small}>win rate{s.range ? ` (likely ${Math.round(s.range[0])}–${Math.round(s.range[1])}%)` : ''}</Text>
          <Text style={{ color: C.text, fontSize: 13, marginTop: 6 }}><Text style={{ color: C.green }}>{s.wins} wins</Text> · <Text style={{ color: C.red }}>{s.losses} losses</Text></Text>
          <Text style={[styles.small, { marginTop: 4 }]}>Avg {s.avgR > 0 ? '+' : ''}{s.avgR}R · total {s.totalR > 0 ? '+' : ''}{s.totalR}R</Text>
          {s.netAvgR != null && <Text style={[styles.small, { color: s.netAvgR > 0 ? C.green : C.red }]}>After costs {s.netAvgR > 0 ? '+' : ''}{s.netAvgR}R a pick</Text>}
          {!s.reliable && <Text style={[styles.small, { color: C.amber, marginTop: 4 }]}>Under 30 picks: not reliable yet</Text>}
        </>
      ) : <Text style={[styles.muted, { marginTop: 6 }]}>Builds up as picks are checked.</Text>}
    </View>
  );
  const Tab = ({ on, label, onPress }) => (
    <Pressable onPress={onPress} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, backgroundColor: on ? C.blue : C.card2 }}>
      <Text style={{ color: on ? C.onAccent : C.text, fontSize: 12, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
  return (
    <Card title={all ? `All time${T.since ? ` (since ${dayName(T.since)})` : ''}` : 'Last 30 sessions'}>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
        <Tab on={!all} label="30 sessions" onPress={() => setAll(false)} />
        <Tab on={all} label="All time" onPress={() => setAll(true)} />
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Col title="Intraday" s={P.intraday} />
        <Col title="Swing" s={P.swing} />
      </View>
    </Card>
  );
}

// Results split by share-price range, for intraday and swing (all time)
function TrackByGroup({ T }) {
  const A = T.allTime || T;
  if (!A.intradayByGroup) return null;
  const rows = (m) => Object.entries(m || {}).filter(([, s]) => s.trades > 0);
  const Block = ({ title, m }) => (
    <View style={{ marginTop: 8 }}>
      <Text style={{ color: C.text, fontWeight: '700', fontSize: 13 }}>{title}</Text>
      {rows(m).length === 0 && <Text style={styles.small}>No finished picks yet.</Text>}
      {rows(m).map(([g, s]) => (
        <View key={g} style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
          <Text style={{ color: C.text, fontSize: 12, flex: 1 }}>{g}</Text>
          <Text style={{ color: s.winRate >= 50 ? C.green : C.red, fontSize: 12, fontWeight: '700' }}>{s.winRate}%</Text>
          <Text style={[styles.small, { width: 120, textAlign: 'right' }]}>{s.wins}W · {s.losses}L{s.reliable ? '' : ' · few'}</Text>
        </View>
      ))}
    </View>
  );
  return (
    <Card title="By price range (all time)" style={{ marginTop: 14 }}>
      <Block title="Intraday" m={A.intradayByGroup} />
      <Block title="Swing" m={A.swingByGroup} />
      <Text style={[styles.small, { marginTop: 8 }]}>"few" = under 30 finished picks, so the win rate can still change a lot.</Text>
    </Card>
  );
}

// Why the losses happened, counted over the last 30 sessions
function TrackLosses({ days }) {
  if (!days?.length) return null;
  const count = { intraday: {}, swing: {} };
  for (const d of days) for (const [k, list] of [['intraday', d.intraday], ['swing', d.swing]]) for (const p of list || []) if (p.verdict === 'fail' && p.lossReason) count[k][p.lossReason] = (count[k][p.lossReason] || 0) + 1;
  const total = (m) => Object.values(m).reduce((a, b) => a + b, 0);
  const Bars = ({ title, m }) => {
    const t = total(m);
    if (!t) return null;
    return (
      <View style={{ marginTop: 10 }}>
        <Text style={{ color: C.text, fontWeight: '700', fontSize: 13 }}>{title} · {t} losses</Text>
        {LOSS_ORDER.filter((k) => m[k]).map((k) => (
          <View key={k} style={{ marginTop: 6 }}>
            <Text style={{ color: C.text, fontSize: 12 }}>{LOSS_TEXT[k]} · {m[k]} ({Math.round((100 * m[k]) / t)}%)</Text>
            <View style={{ height: 6, borderRadius: 3, backgroundColor: C.card2, marginTop: 3, overflow: 'hidden' }}>
              <View style={{ height: 6, width: `${(100 * m[k]) / t}%`, backgroundColor: C.red, borderRadius: 3 }} />
            </View>
          </View>
        ))}
      </View>
    );
  };
  return (
    <Card title="Why picks lost" style={{ marginTop: 14 }}>
      <Bars title="Intraday" m={count.intraday} />
      <Bars title="Swing" m={count.swing} />
      {!total(count.intraday) && !total(count.swing) && <Text style={styles.muted}>No losses in the last 30 sessions.</Text>}
    </Card>
  );
}

// Day-by-day wins and losses of the morning picks, last 30 days (computed in the morning scan, same on every phone).
const verdictOf = (v) => ({ pass: ['WIN', C.green], fail: ['LOSS', C.red] }[v] || ['Pending', C.amber]);
function TrackDays({ days }) {
  const [open, setOpen] = useState(null);
  if (!days) return <Card title="Daily results (last 30 days)" style={{ marginTop: 14 }}><Text style={styles.muted}>Daily results appear after the next morning scan.</Text></Card>;
  const tot = days.reduce((a, d) => ({ p: a.p + d.passed, f: a.f + d.failed }), { p: 0, f: 0 });
  return (
    <Card title="Daily results (last 30 days)" style={{ marginTop: 14 }}>
      <Text style={{ color: C.text, fontSize: 13 }}>
        <Text style={{ color: C.green }}>{tot.p} wins</Text> · <Text style={{ color: C.red }}>{tot.f} losses</Text>
        {tot.p + tot.f > 0 ? ` · ${Math.round((100 * tot.p) / (tot.p + tot.f))}% win rate` : ''}
      </Text>
      {days.length === 0 && <Text style={styles.muted}>No checked days yet.</Text>}
      {days.map((d) => (
        <View key={d.session} style={{ marginTop: 10 }}>
          <Pressable onPress={() => setOpen(open === d.session ? null : d.session)}>
            <Text style={{ color: C.text, fontSize: 13, fontWeight: '600' }}>
              {dayName(d.session)}  <Text style={{ color: C.green }}>✓ {d.passed}</Text>  <Text style={{ color: C.red }}>✗ {d.failed}</Text>
              <Text style={{ color: C.muted, fontWeight: '400' }}>{d.pending ? `  · ${d.pending} pending` : ''}  {open === d.session ? '▲' : '▼'}</Text>
            </Text>
          </Pressable>
          {open === d.session && [['Intraday', d.intraday], ['Swing', d.swing]].map(([label, list]) => list.length > 0 && (
            <View key={label} style={{ marginTop: 4 }}>
              <Text style={styles.small}>{label}</Text>
              {list.map((p, i) => {
                const [vt, vc] = verdictOf(p.verdict);
                return (
                  <View key={p.sym + i} style={{ marginTop: 4, paddingLeft: 8, borderLeftWidth: 2, borderLeftColor: vc }}>
                    <Text style={{ color: C.text, fontSize: 12 }}>{p.sym} {p.side === 'SELL' ? 'sell' : 'buy'} · <Text style={{ color: vc, fontWeight: '700' }}>{vt}</Text>{p.lossLabel ? <Text style={{ color: C.muted }}> · {p.lossLabel}</Text> : null}</Text>
                    <Text style={[styles.small, { marginTop: 1 }]}>{p.why}</Text>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      ))}
    </Card>
  );
}

function GuidePage({ onBack }) {
  const { feed } = useApp();
  const B = ({ children }) => <Text style={styles.bullet}>• {children}</Text>;
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="How setups are built" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 30 }}>
        <Card title="1 · Data">
          <B>NSE official data: daily candles (bhavcopy), live quotes, indices, breadth, India VIX, corporate actions.</B>
          <B>NSE end-of-day archives: delivery %, F&O open interest, participant OI (FII/DII), bulk & block deals, index lists, new listings.</B>
          <B>Yahoo Finance: 5-minute candles, global markets, fundamentals. Google News: headlines and catalysts. AMFI: mutual fund NAVs.</B>
        </Card>
        <Card title="2 · Setup quality score">
          <B>About 15–20 checks in 5 groups: Trend (EMA 21/50, Supertrend, market structure, ADX), Momentum (MACD, RSI, divergence, squeeze, strength vs Nifty), Levels (CPR, closing strength, VWAP, volume profile, anchored VWAP), Volume (volume, delivery %), Intraday (15-min chart, opening range).</B>
          <B>Each group is averaged first, so similar indicators can't outvote the rest. The score = how strongly and how consistently the groups agree.</B>
          <B>70–100 Strong · 55–69 Moderate · below 55 Weak (no trade).</B>
          <Pressable onPress={showScoreGuide}><Text style={{ color: C.blue, marginTop: 4 }}>Show the score guide</Text></Pressable>
        </Card>
        <Card title="3 · Intraday (buy and sell)">
          <B>Buy: a dip to the central pivot range (CPR) / support, confirmed by the first 15-minute candle. Needs quality ≥ 62 and Nifty above a rising 20-day average. Stop 0.3–0.6 ATR below; Target 1 at least 1.5× the risk.</B>
          <B>Sell (short): a rise to CPR / resistance on a bearish read, mirror-image levels; squared off the same day.</B>
          <B>Each side must show a positive backtest on that stock; bad news, split/bonus ex-dates and opposite F&O build-up veto a pick.</B>
          <B>Tested on 97 Nifty stocks over about 2.5 years: this mix averaged +0.069R per trade (profit factor 1.19) vs +0.044R for the previous version, and was better in both the older and newer halves.</B>
        </Card>
        <Card title="4 · Swing (days to weeks)">
          <B>70% technicals (weekly trend, 50/200-day trend, Ichimoku, relative strength, market structure, divergence, volume profile, delivery trend, F&O build-up, bulk deals) + 30% sentiment (news, catalysts, global cues, fundamentals).</B>
          <B>Entry on a pullback to the 21-day EMA or a breakout above the 20-day high; stop 1.5–3 ATR; hold up to 15 sessions. Paused around quarterly results.</B>
          <B>v4 beat v3 in testing on 97 stocks (average +0.065R vs +0.052R per trade, profit factor 1.16 vs 1.12) in both the older and newer halves of the data.</B>
        </Card>
        <Card title="5 · Ranking & groups">
          <Text style={styles.bullet}>{feed.D?.method || ''}</Text>
          <B>Picks are grouped by share price (under ₹500, ₹500–1,000, ₹1,000–2,000, ₹2,000–5,000, above ₹5,000), up to 6 each, plus the overall best.</B>
        </Card>
        <Card title="6 · Backtests">
          <B>Every plan is replayed on that stock's past daily candles with no look-ahead. If a day touched both the stop and the target, it counts as a stop. Gaps past the stop are skipped.</B>
        </Card>
        <Text style={styles.small}>For education and research. Not investment advice. Markets carry risk; size positions so a stop-loss hit is affordable.</Text>
      </ScrollView>
    </View>
  );
}

function UpdatesPage({ onBack }) {
  const info = updatesInfo();
  const apk = useApkUpdate();
  const [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await checkForAppUpdate({ apply: true });
      if (r.status === 'apk') { await apk.check(true); setMsg(`${r.text} Tap "Update now".`); } else setMsg(r.text);
    } catch (e) { setMsg(`Couldn't check: ${e.message}`); }
    setBusy(false);
  };
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="App updates" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <Card title="This app">
          <Row k="Version" v={JS_VERSION} />
          <Row k="Android app (APK)" v={`${info.version || '—'} · build ${info.build || '—'}`} />
          {apk.info ? <Row k="Newest version" v={`${apk.info.version} (build ${apk.info.versionCode})`} color={C.green} /> : <Row k="Status" v="Up to date" color={C.green} />}
          {info.enabled && <Row k="Small code updates" v={info.embedded ? 'On · none yet' : `On · from ${info.createdAt ? info.createdAt.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}`} />}
        </Card>
        {apk.info && (
          <Card title={`What's new in ${apk.info.version}`}>
            <Text style={styles.bullet}>{apk.info.notes || '—'}</Text>
            <Pressable disabled={apk.progress != null} onPress={() => apk.install()} style={{ backgroundColor: C.green, borderRadius: 12, paddingVertical: 13, alignItems: 'center', marginTop: 10 }}>
              <Text style={{ color: C.badgeText, fontWeight: '800' }}>{apk.progress != null ? `Downloading ${Math.round(apk.progress * 100)}%` : `Update now (${apk.info.size ? `${Math.round(apk.info.size / 1e6)} MB` : 'APK'})`}</Text>
            </Pressable>
            {!!apk.error && <Text style={{ color: C.red, marginTop: 6 }}>{apk.error}</Text>}
          </Card>
        )}
        <Pressable disabled={busy} onPress={run} style={{ backgroundColor: C.blue, borderRadius: 12, paddingVertical: 13, alignItems: 'center' }}>
          <Text style={{ color: C.onAccent, fontWeight: '800' }}>{busy ? 'Checking…' : 'Check for updates now'}</Text>
        </Pressable>
        {msg && <Text style={[styles.muted, { marginTop: 10 }]}>{msg}</Text>}
        <Text style={[styles.small, { marginTop: 14 }]}>The app checks for a new version when it opens (and every few hours). When one is out, a green "Update available" bar appears: tap it, the new version downloads, and Android asks you to confirm the install. Your watchlist, alerts and paper-trading account are kept. Every release is tested on an Android emulator before it is published.</Text>
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------- compare two stocks
function ComparePage({ onBack }) {
  const { run } = useApp();
  const { width } = useWindowDimensions();
  const [a, setA] = useState('RELIANCE'), [b, setB] = useState('TCS'), [range, setRange] = useState('1y');
  const [data, setData] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState(null);
  const sym = (x) => { const s = x.trim().toUpperCase(); return /\.(NS|BO)$/.test(s) ? s : `${s}.NS`; };
  const go = async () => {
    setBusy(true); setErr(null);
    try {
      const [da, db] = await Promise.all([fetchDaily(sym(a), range), fetchDaily(sym(b), range)]);
      const norm = (bars) => bars.length ? bars.map((x) => ({ date: x.date, v: (x.c / bars[0].c - 1) * 100 })) : [];
      const thin = (pts) => { const st = Math.max(1, Math.floor(pts.length / 200)); return pts.filter((_, i) => i % st === 0 || i === pts.length - 1); };
      const A1 = thin(norm(da.bars)), B1 = thin(norm(db.bars));
      if (A1.length < 3 || B1.length < 3) throw new Error('Not enough price history');
      setData({ series: [{ name: sym(a).replace(/\.(NS|BO)$/, ''), series: A1 }, { name: sym(b).replace(/\.(NS|BO)$/, ''), series: B1 }],
        ra: A1[A1.length - 1].v, rb: B1[B1.length - 1].v });
    } catch (e) { setErr(e.message); setData(null); }
    setBusy(false);
  };
  useEffect(() => { go(); }, [range]);
  const box = { flex: 1, backgroundColor: C.card, color: C.text, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11, borderWidth: 1, borderColor: C.grid, fontWeight: '700' };
  return (
    <View style={{ flex: 1 }}>
      <TopBar title="Compare stocks" onBack={onBack} onReload={go} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 30 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <TextInput value={a} onChangeText={setA} autoCapitalize="characters" style={box} placeholder="Stock 1" placeholderTextColor={C.muted} onSubmitEditing={go} />
          <Text style={{ color: C.muted, fontWeight: '800' }}>vs</Text>
          <TextInput value={b} onChangeText={setB} autoCapitalize="characters" style={box} placeholder="Stock 2" placeholderTextColor={C.muted} onSubmitEditing={go} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          {[['1mo', '1M'], ['6mo', '6M'], ['1y', '1Y'], ['3y', '3Y']].map(([k, l]) => (
            <Pressable key={k} onPress={() => setRange(k)} style={[styles.chip, range === k && { backgroundColor: C.blue, borderColor: C.blue }]}><Text style={{ color: range === k ? C.onAccent : C.text, fontWeight: '700' }}>{l}</Text></Pressable>
          ))}
          <View style={{ flex: 1 }} />
          <Pressable onPress={go} style={[styles.chip, { backgroundColor: C.blue, borderColor: C.blue }]}><Text style={{ color: C.onAccent, fontWeight: '800' }}>{busy ? '…' : 'Compare'}</Text></Pressable>
        </View>
        {err && <Text style={[styles.err, { marginTop: 12 }]}>{err}</Text>}
        {data && (
          <Card title="Growth (%)" style={{ marginTop: 14 }}>
            <MultiLineChart series={data.series} width={width - 66} height={220} />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
              {[[data.series[0].name, data.ra], [data.series[1].name, data.rb]].map(([n, r]) => (
                <Pressable key={n} onPress={() => run(`${n}.NS`)} style={{ flex: 1, backgroundColor: C.card2, borderRadius: 14, padding: 12 }}>
                  <Text style={styles.small}>{n}</Text>
                  <Text style={{ color: tone(r), fontSize: 20, fontWeight: '800' }}>{signed(r, 1)}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={[styles.small, { marginTop: 8 }]}>Both start at 0% on the first day of the period. Tap a stock to open it. Past returns don't predict future returns.</Text>
          </Card>
        )}
      </ScrollView>
    </View>
  );
}
