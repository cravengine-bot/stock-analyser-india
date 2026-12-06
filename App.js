import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, AppState, BackHandler, Keyboard, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { checkAlerts, registerAlertTask, setupNotifications } from './src/alerts';
import { Icon } from './src/components/Icons';
import { Screen, TabPop } from './src/components/Motion';
import { APP_NAME, LogoLoader } from './src/components/Logo';
import { analyse } from './src/engine/analyse';
import { fetchMarketData, fetchMorningPicks } from './src/engine/daily';
import { marketStatus } from './src/engine/holidays';
import { applyCues, commoditySnapshot, liveCues } from './src/engine/morning';
import { nseDashboard } from './src/engine/nse';
import { HomeScreen } from './src/screens/Home';
import { MoreScreen } from './src/screens/More';
import { SearchScreen } from './src/screens/Search';
import { SetupsScreen } from './src/screens/Setups';
import { Result, styles } from './src/screens/Stock';
import { WatchlistScreen } from './src/screens/Watchlist';
import { AlertSheet, PaperSheet } from './src/screens/Sheets';
import { toggleWatch, useStored } from './src/store';
import { C } from './src/theme';
import { UpdateBanner } from './src/updates';
import { WhatsNew } from './src/whatsnew';
import * as Haptic from './src/haptics';
import { ActionSheet, Welcome } from './src/components/Extras';
import { shareSetup } from './src/screens/Stock';
import { Ctx, TopBar } from './src/appctx';


const NAV = [['home', 'Home', 'home'], ['setups', 'Setups', 'setups'], ['search', 'Search', 'search'], ['watch', 'Watchlist', 'star'], ['more', 'More', 'menu']];

// If any screen throws, show the error instead of closing the app
class ErrorBoundary extends React.Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { console.error('APP_RENDER_ERROR', String(err?.message || err).slice(0, 300), '| at', String(info?.componentStack || '').replace(/\s+/g, ' ').slice(0, 400)); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <SafeAreaView style={[styles.root, { padding: 20 }]}>
        <Text style={{ color: C.text, fontSize: 18, fontWeight: '800' }}>Something went wrong</Text>
        <Text selectable style={{ color: C.errText, marginTop: 10, fontSize: 12 }}>{String(this.state.err?.stack || this.state.err).slice(0, 1500)}</Text>
        <Pressable onPress={() => this.setState({ err: null })} style={[styles.chip, { marginTop: 16, alignSelf: 'flex-start' }]}><Text style={{ color: C.text }}>Try again</Text></Pressable>
        <Text style={[styles.small, { marginTop: 12 }]}>Please send a screenshot of this screen so it can be fixed.</Text>
      </SafeAreaView>
    );
  }
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style={C.mode === 'dark' ? 'light' : 'dark'} />
      <ErrorBoundary><Main /></ErrorBoundary>
    </SafeAreaProvider>
  );
}

/** Morning picks + live cues + NSE dashboard + published market data, refreshed automatically */
function useMarketFeed() {
  const [raw, setRaw] = useState(null), [rawErr, setRawErr] = useState(null);
  const [cues, setCues] = useState(null), [N, setN] = useState(null), [M, setM] = useState(null), [coms, setComs] = useState(null);
  const [loading, setLoading] = useState(true), [updated, setUpdated] = useState(null), [st, setSt] = useState(marketStatus());
  const load = useCallback(async (full = true) => {
    setLoading(true);
    const [d, n, m] = await Promise.allSettled([fetchMorningPicks(), nseDashboard(), full ? fetchMarketData() : Promise.resolve(null)]);
    if (d.status === 'fulfilled') { setRaw(d.value); setRawErr(null); } else setRawErr(d.reason?.message || 'unavailable');
    if (n.status === 'fulfilled') setN(n.value);
    if (m.status === 'fulfilled' && m.value) setM(m.value);
    setLoading(false); setUpdated(new Date()); setSt(marketStatus());
    liveCues().then(setCues).catch(() => {});
    if (full) commoditySnapshot().then(setComs).catch(() => {});
  }, []);
  useEffect(() => { load(true); }, [load]);
  // Auto-refresh: every 2 minutes while NSE is open or in pre-open, every 15 minutes otherwise
  useEffect(() => {
    let last = Date.now();
    const t = setInterval(() => {
      const s = marketStatus(); setSt(s);
      const every = s.state === 'closed' ? 15 * 60e3 : 2 * 60e3;
      if (Date.now() - last >= every && AppState.currentState === 'active') { last = Date.now(); load(false); }
    }, 30e3);
    return () => clearInterval(t);
  }, [load]);
  const D = useMemo(() => {
    if (!raw) return null;
    if (cues) return applyCues(raw, cues);
    const g = raw.intraday.groups ? Object.fromEntries(Object.entries(raw.intraday.groups).map(([k, v]) => [k, v.slice(0, 6)])) : null;
    return { ...raw, intraday: { ...raw.intraday, longs: raw.intraday.longs.slice(0, 6), shorts: [], groups: g } };
  }, [raw, cues]);
  return { D, rawErr, cues, N, M, coms, loading, updated, st, reload: load };
}

function Main() {
  const [tab, setTab] = useState('home');
  const [page, setPage] = useState(null); // a "More" sub-page
  const [stock, setStock] = useState(null); // { A, ctx }
  const [busy, setBusy] = useState(null), [err, setErr] = useState(null);
  const [stockTab, setStockTab] = useState('Overview');
  const [alertFor, setAlertFor] = useState(null), [paperFor, setPaperFor] = useState(null), [actFor, setActFor] = useState(null);
  const [watch, saveWatch] = useStored('watchlist', []);
  const [recent, saveRecent] = useStored('recent', []);
  const feed = useMarketFeed();
  const reqId = useRef(0);

  useEffect(() => { setupNotifications().then(registerAlertTask); }, []);
  // Price alerts: check every minute while the app is open and the market is open
  useEffect(() => {
    checkAlerts().catch(() => {});
    const t = setInterval(() => { if (marketStatus().state !== 'closed') checkAlerts().catch(() => {}); }, 60e3);
    return () => clearInterval(t);
  }, []);

  const run = useCallback(async (symbol, opts = {}) => {
    Keyboard.dismiss();
    setErr(null);
    const id = ++reqId.current;
    if (!opts.keepTab) setStockTab('Overview');
    setBusy({ symbol, step: 'Starting…' });
    try {
      const A = await analyse(symbol, (step) => id === reqId.current && setBusy({ symbol, step }));
      if (id !== reqId.current) return;
      // attach today's morning plan for this stock (same levels as the home page)
      let morning = opts.morning ? { p: opts.morning, kind: opts.kind || 'intraday', at: feed.D?.generatedAt } : null;
      if (!morning && feed.D) {
        const sym = symbol.replace(/\.(NS|BO)$/, '');
        const all = [...(feed.D.intraday.longs || []), ...Object.values(feed.D.intraday.groups || {}).flat()];
        const p = all.find((x) => x.sym === sym), s = (feed.D.swing || []).concat(Object.values(feed.D.swingGroups || {}).flat()).find((x) => x.sym === sym);
        if (p) morning = { p, kind: 'intraday', at: feed.D.generatedAt }; else if (s) morning = { p: s, kind: 'swing', at: feed.D.generatedAt };
      }
      setStock({ A, morning });
      saveRecent((r) => [symbol, ...(r || []).filter((s) => s !== symbol)].slice(0, 10));
    } catch (e) {
      if (id === reqId.current) setErr(`${symbol.replace(/\.(NS|BO)$/, '')}: ${e.message}`);
      console.warn('APP_ANALYSE_ERROR', symbol, String(e?.message || e));
    } finally {
      if (id === reqId.current) setBusy(null);
    }
  }, [feed.D]);

  const back = useCallback(() => {
    if (busy) { reqId.current++; setBusy(null); return true; }
    if (stock) { setStock(null); return true; }
    if (page) { setPage(null); return true; }
    if (tab !== 'home') { setTab('home'); return true; }
    // On Home: ask before leaving; the app only closes when you choose Quit
    Alert.alert(`Exit ${APP_NAME}?`, 'Do you want to close the app?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Quit', style: 'destructive', onPress: () => BackHandler.exitApp() },
    ], { cancelable: true });
    return true;
  }, [busy, stock, page, tab]);
  useEffect(() => { const s = BackHandler.addEventListener('hardwareBackPress', back); return () => s.remove(); }, [back]);

  const isWatched = (sym) => (watch || []).some((x) => x.symbol === sym);
  const ctx = {
    run, feed, watch: watch || [], saveWatch, recent: recent || [], clearRecent: () => saveRecent([]), isWatched,
    toggleWatch: (item) => toggleWatch(saveWatch, item),
    openAlert: (a) => setAlertFor(a), openPaper: (p) => setPaperFor(p), openActions: (it) => setActFor(it),
    openPage: (p) => { setStock(null); setPage(p); setTab('more'); },
    goTab: (t) => { setStock(null); setPage(null); setTab(t); },
  };
  // Emulator smoke test (only in test builds made with EXPO_PUBLIC_AUTOTEST=1): visit every main screen,
  // open a new listing (short history) and a large stock, flip through every stock tab, then report.
  useEffect(() => {
    if (!process.env.EXPO_PUBLIC_AUTOTEST) return;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      const step = (m) => console.log(`AUTOTEST ${m}`);
      await wait(12000); step('home');
      for (const t of ['setups', 'search', 'watch', 'more', 'home']) { setTab(t); await wait(3000); step(`tab ${t}`); }
      for (const p of ['paper', 'alerts', 'ipo', 'fo', 'holidays', 'track', 'guide', 'updates']) { setTab('more'); setPage(p); await wait(1500); step(`page ${p}`); }
      setPage(null); setTab('home');
      for (const sym of ['JPL.NS', 'RELIANCE.NS', 'NIFTYBEES.NS']) {
        await runRef.current(sym); await wait(2000); step(`stock ${sym}`);
        for (const t of ['Overview', 'Levels', 'Chart', 'Indicators', 'Global', 'News', 'Fundamentals', 'Risk', 'Data']) { setStockTab(t); await wait(1500); }
        setStock(null); await wait(1000);
      }
      step('DONE');
    })().catch((e) => console.error('AUTOTEST FAILED', String(e)));
  }, []);
  const runRef = useRef(run); runRef.current = run;

  const stockCtx = stock && {
    morning: stock.morning, isWatched,
    onToggleWatch: (A) => ctx.toggleWatch({ symbol: A.symbol, name: A.name }),
    onAlert: (A, price) => setAlertFor({ symbol: A.symbol, name: A.name, price, plan: A.plans.intraday }),
    onPaper: (A, price) => setPaperFor({ symbol: A.symbol, name: A.name, price, plan: A.plans.intraday, swing: A.plans.swing }),
  };

  return (
    <Ctx.Provider value={ctx}>
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
        <UpdateBanner />
        <View style={{ flex: 1 }}>
          {busy ? (
            <View style={styles.center}>
              <LogoLoader label={busy.symbol.replace(/\.(NS|BO)$/, '')} sub={busy.step} />
              <Pressable onPress={() => { reqId.current++; setBusy(null); }} style={[styles.chip, { marginTop: 16 }]}><Text style={{ color: C.text }}>Cancel</Text></Pressable>
            </View>
          ) : stock ? (
            <Screen k={stock.A.symbol + stock.A.asOf} from="right">
              <TopBar title="" onBack={() => setStock(null)} onReload={() => run(stock.A.symbol, { keepTab: true, morning: stock.morning?.p, kind: stock.morning?.kind })} />
              <Result A={stock.A} tab={stockTab} setTab={setStockTab} onRefresh={() => run(stock.A.symbol, { keepTab: true, morning: stock.morning?.p, kind: stock.morning?.kind })} ctx={stockCtx} />
            </Screen>
          ) : (
            <>
              {err && <Pressable onPress={() => setErr(null)} style={{ backgroundColor: C.errBg, padding: 10, marginHorizontal: 12, borderRadius: 10, marginTop: 6 }}><Text style={{ color: C.errText, fontSize: 12 }}>{err}  ✕</Text></Pressable>}
              <Screen k={`${tab}:${page || ''}`} from={page ? 'right' : tab === 'home' ? 'home' : 'up'}>
                {tab === 'home' && <HomeScreen />}
                {tab === 'setups' && <SetupsScreen />}
                {tab === 'search' && <SearchScreen />}
                {tab === 'watch' && <WatchlistScreen />}
                {tab === 'more' && <MoreScreen page={page} setPage={setPage} />}
              </Screen>
            </>
          )}
        </View>
        <BottomBar tab={stock ? null : tab} onTab={(t) => { reqId.current++; setBusy(null); setStock(null); if (t === 'more') setPage(null); setTab(t); }} />
        <AlertSheet target={alertFor} onClose={() => setAlertFor(null)} />
        <PaperSheet target={paperFor} onClose={() => setPaperFor(null)} />
        <ActionSheet open={!!actFor} onClose={() => setActFor(null)} title={actFor?.symbol?.replace(/\.(NS|BO)$/, '')} sub={actFor?.name}
          actions={actFor ? [
            { icon: 'chart', label: 'Open full analysis', onPress: () => run(actFor.symbol) },
            { icon: 'star', label: isWatched(actFor.symbol) ? 'Remove from watchlist' : 'Add to watchlist', onPress: () => ctx.toggleWatch({ symbol: actFor.symbol, name: actFor.name }), danger: isWatched(actFor.symbol) },
            { icon: 'bell', label: 'Set price alert', onPress: () => setAlertFor({ symbol: actFor.symbol, name: actFor.name, price: actFor.price }) },
            actFor.price ? { icon: 'wallet', label: 'Paper trade', onPress: () => setPaperFor({ symbol: actFor.symbol, name: actFor.name, price: actFor.price }) } : null,
            { icon: 'rocket', label: 'Share', onPress: () => shareSetup({ sym: actFor.symbol.replace(/\.(NS|BO)$/, ''), name: actFor.name, price: actFor.price }) },
          ] : []} />
        {!process.env.EXPO_PUBLIC_AUTOTEST && <WhatsNew />}
        {!process.env.EXPO_PUBLIC_AUTOTEST && <Welcome />}
      </SafeAreaView>
    </Ctx.Provider>
  );
}

function BottomBar({ tab, onTab }) {
  const ins = useSafeAreaInsets();
  const [w, setW] = useState(0);
  const idx = NAV.findIndex(([k]) => k === tab);
  const x = useRef(new Animated.Value(0)).current, vis = useRef(new Animated.Value(idx >= 0 ? 1 : 0)).current;
  const PAD = 6, tabW = w ? (w - PAD * 2) / NAV.length : 0;
  useEffect(() => {
    if (idx >= 0 && tabW) Animated.spring(x, { toValue: idx * tabW, speed: 16, bounciness: 7, useNativeDriver: true }).start();
    Animated.timing(vis, { toValue: idx >= 0 ? 1 : 0, duration: 180, useNativeDriver: true }).start();
  }, [idx, tabW]);
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={{ flexDirection: 'row', backgroundColor: C.bar, borderWidth: 1, borderColor: C.grid, borderRadius: 28, marginHorizontal: 14, marginBottom: Math.max(ins.bottom, 10), marginTop: 4, padding: PAD,
        elevation: 14, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } }}>
      {tabW > 0 && (
        <Animated.View pointerEvents="none" style={{ position: 'absolute', top: PAD, bottom: PAD, left: PAD, width: tabW, borderRadius: 22, backgroundColor: C.blue + '2e',
          borderWidth: 1, borderColor: C.blue + '55', opacity: vis, transform: [{ translateX: x }] }} />
      )}
      {NAV.map(([k, label, icon]) => {
        const on = tab === k;
        return (
          <Pressable key={k} onPress={() => { Haptic.tap(); onTab(k); }} style={{ flex: 1, alignItems: 'center', paddingVertical: 7, gap: 3 }}>
            <TabPop on={on}><Icon name={icon} color={on ? C.blue : C.muted} size={22} /></TabPop>
            <Text style={{ color: on ? C.blue : C.muted, fontSize: 10.5, fontWeight: on ? '800' : '500' }}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
