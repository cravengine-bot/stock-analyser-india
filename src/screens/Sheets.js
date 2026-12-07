import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { setupNotifications } from '../alerts';
import { charges, freshAccount, newAlert, useStored } from '../store';
import { C, fmt, inr } from '../theme';
import { Row, styles } from './Stock';

function Sheet({ visible, onClose, title, children }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }} onPress={onClose} />
        <View style={{ backgroundColor: C.bar, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 18, paddingBottom: 28, borderTopWidth: 1, borderColor: C.grid }}>
          <Text style={{ color: C.text, fontSize: 18, fontWeight: '800', marginBottom: 10 }}>{title}</Text>
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
const Field = ({ label, value, onChange, hint }) => (
  <View style={{ marginBottom: 10 }}>
    <Text style={styles.small}>{label}</Text>
    <TextInput value={value} onChangeText={onChange} keyboardType="decimal-pad" style={[styles.search, { flex: 0, marginTop: 4 }]} placeholderTextColor={C.muted} />
    {hint ? <Text style={[styles.small, { marginTop: 2 }]}>{hint}</Text> : null}
  </View>
);
const Seg = ({ items, value, onChange }) => (
  <View style={{ flexDirection: 'row', backgroundColor: C.card, borderRadius: 10, padding: 3, marginBottom: 10 }}>
    {items.map(([k, l]) => (
      <Pressable key={k} onPress={() => onChange(k)} style={{ flex: 1, paddingVertical: 8, borderRadius: 8, backgroundColor: value === k ? C.blue : 'transparent', alignItems: 'center' }}>
        <Text style={{ color: value === k ? C.onAccent : C.muted, fontWeight: '700' }}>{l}</Text>
      </Pressable>
    ))}
  </View>
);
const Btn = ({ text, onPress, color = C.blue, disabled }) => (
  <Pressable disabled={disabled} onPress={onPress} style={{ backgroundColor: disabled ? C.card2 : color, borderRadius: 12, paddingVertical: 13, alignItems: 'center', marginTop: 6 }}>
    <Text style={{ color: disabled ? C.muted : color === C.blue ? C.onAccent : '#fff', fontWeight: '800', fontSize: 15 }}>{text}</Text>
  </Pressable>
);

export function AlertSheet({ target, onClose }) {
  const [, saveAlerts] = useStored('alerts', []);
  const [op, setOp] = useState('above'), [price, setPrice] = useState(''), [done, setDone] = useState(false);
  useEffect(() => {
    if (!target) return;
    setDone(false);
    const p = target.plan;
    if ((p?.side === 'BUY' || p?.side === 'SELL') && p.entry) { setOp(target.price > p.entry ? 'below' : 'above'); setPrice(String(p.entry)); }
    else { setOp('above'); setPrice(target.price ? (Math.round(target.price * 1.02 * 20) / 20).toFixed(2) : ''); }
  }, [target]);
  if (!target) return null;
  const v = parseFloat(price);
  const save = async () => {
    await setupNotifications();
    await saveAlerts((l) => [newAlert({ symbol: target.symbol, name: target.name, op, price: v, base: target.price }), ...(l || [])].slice(0, 100));
    setDone(true); setTimeout(onClose, 700);
  };
  const quick = ['BUY', 'SELL'].includes(target.plan?.side) ? [['Entry', target.plan.entry], ['Stop', target.plan.stop], ['Target 1', target.plan.targets?.[0]]].filter(([, x]) => isFinite(x)) : [];
  return (
    <Sheet visible={!!target} onClose={onClose} title={`Price alert · ${target.symbol.replace(/\.(NS|BO)$/, '')}`}>
      <Text style={[styles.small, { marginBottom: 8 }]}>Now {inr(target.price)}</Text>
      <Seg items={[['above', 'Crosses above'], ['below', 'Falls below']]} value={op} onChange={setOp} />
      <Field label="Price (₹)" value={price} onChange={setPrice} />
      {quick.length > 0 && (
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
          {quick.map(([l, x]) => (
            <Pressable key={l} onPress={() => { setPrice(String(x)); setOp(x > target.price ? 'above' : 'below'); }} style={styles.chip}><Text style={{ color: C.text, fontSize: 12 }}>{l} {fmt(x)}</Text></Pressable>
          ))}
        </View>
      )}
      <Text style={styles.small}>Checked every minute while the app is open, and about every 15 minutes in the background (Android decides the exact timing — keep battery optimisation off for this app for the most reliable alerts).</Text>
      <Btn text={done ? 'Alert saved ✓' : 'Save alert'} onPress={save} disabled={!isFinite(v) || v <= 0 || done} />
    </Sheet>
  );
}

export function PaperSheet({ target, onClose }) {
  const [acct, saveAcct] = useStored('paper', null);
  const [side, setSide] = useState('BUY');
  const [kind, setKind] = useState('Intraday'), [qty, setQty] = useState(''), [sl, setSl] = useState(''), [tg, setTg] = useState(''), [msg, setMsg] = useState(null);
  const A = acct || freshAccount();
  useEffect(() => { if (target) setSide(target.plan?.side === 'SELL' ? 'SELL' : 'BUY'); }, [target]);
  useEffect(() => { if (side === 'SELL') setKind('Intraday'); }, [side]);
  useEffect(() => {
    if (!target) return;
    setMsg(null);
    const plan = kind === 'Intraday' ? target.plan : target.swing;
    const match = plan?.side === side;
    const stop = match ? plan.stop : null;
    setSl(stop ? String(stop) : '');
    setTg(match && plan.targets?.[0] ? String(plan.targets[0]) : '');
    // default size: risk 1% of capital to the stop, capped by cash; else ₹1 lakh worth
    const risk = stop && Math.abs(target.price - stop) > 0 ? Math.abs(target.price - stop) : null;
    const n = risk ? Math.floor((0.01 * (A.cash + 0)) / risk) : Math.floor(100000 / target.price);
    setQty(String(Math.max(1, Math.min(n, Math.floor((A.cash * (kind === 'Intraday' ? 5 : 1)) / target.price)))));
  }, [target, kind, side]);
  if (!target) return null;
  const q = parseInt(qty, 10), value = q * target.price;
  const margin = kind === 'Intraday' ? value / 5 : value; // intraday: 5× leverage like most brokers (MIS)
  const fee = isFinite(value) ? charges(kind, side, value) : 0;
  const ok = q > 0 && margin + fee <= A.cash;
  const buy = async () => {
    await saveAcct((a0) => {
      const a = a0 || freshAccount();
      const pos = { id: `${Date.now()}`, symbol: target.symbol, name: target.name, kind, side, qty: q, entry: target.price, margin, stop: parseFloat(sl) || null, target: parseFloat(tg) || null, openedAt: Date.now(), day: new Date(Date.now() + 19800000).toISOString().slice(0, 10), fees: fee };
      return { ...a, cash: a.cash - margin - fee, positions: [pos, ...a.positions] };
    });
    setMsg(`${side === 'BUY' ? 'Bought' : 'Sold short'} ✓ — see More → Paper trading`); setTimeout(onClose, 900);
  };
  return (
    <Sheet visible={!!target} onClose={onClose} title={`Paper ${side === 'BUY' ? 'buy' : 'short sell'} · ${target.symbol.replace(/\.(NS|BO)$/, '')}`}>
      <Seg items={[['BUY', 'Buy'], ['SELL', 'Sell (short)']]} value={side} onChange={setSide} />
      {side === 'BUY' ? <Seg items={[['Intraday', 'Intraday (MIS)'], ['Delivery', 'Delivery (CNC)']]} value={kind} onChange={setKind} /> : <Text style={[styles.small, { marginBottom: 8 }]}>Short selling is intraday only (MIS) — squared off the same day.</Text>}
      <Row k="Price (latest)" v={inr(target.price)} />
      <Row k="Virtual cash available" v={inr(A.cash, 0)} />
      <Field label="Quantity" value={qty} onChange={setQty} hint={`Value ${inr(value || 0, 0)} · ${kind === 'Intraday' ? `margin ${inr(margin || 0, 0)} (5×)` : 'full amount'} · charges ≈ ${inr(fee)}`} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Field label="Stop-loss (₹, optional)" value={sl} onChange={setSl} /></View>
        <View style={{ flex: 1 }}><Field label="Target (₹, optional)" value={tg} onChange={setTg} /></View>
      </View>
      <Text style={styles.small}>{kind === 'Intraday' ? 'Intraday positions are squared off automatically at the day\'s close price if you don\'t exit by 3:20 PM.' : 'Delivery positions are held until you sell them.'} Stop and target are applied when the app sees the price cross them. Virtual money only.</Text>
      {msg ? <Text style={{ color: C.green, marginTop: 8 }}>{msg}</Text> : <Btn text={`${side === 'BUY' ? 'Buy' : 'Sell short'} ${q > 0 ? q : ''}`} color={side === 'BUY' ? C.green : C.red} onPress={buy} disabled={!ok} />}
      {!ok && q > 0 && <Text style={[styles.small, { color: C.amber, marginTop: 4 }]}>Not enough virtual cash for this size.</Text>}
    </Sheet>
  );
}
