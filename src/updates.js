// App updates, two ways:
//  1. New APK on GitHub → banner "Update available" → one tap downloads it and opens Android's installer.
//  2. (Optional) Expo over-the-air updates, when the EXPO_TOKEN secret is set: small code-only updates.
import * as Updates from 'expo-updates';
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Pressable, Text, View } from 'react-native';
import { checkForApkUpdate, downloadAndInstall, installedBuild, installedVersion } from './appupdate';
import { C } from './theme';

export const updatesInfo = () => ({
  enabled: Updates.isEnabled, channel: Updates.channel, runtime: Updates.runtimeVersion,
  updateId: Updates.updateId, createdAt: Updates.createdAt, embedded: Updates.isEmbeddedLaunch,
  version: installedVersion(), build: installedBuild(),
});

export async function checkForAppUpdate({ apply = false } = {}) {
  const apk = await checkForApkUpdate().catch(() => null);
  if (apk) return { status: 'apk', info: apk, text: `Version ${apk.version} is available.` };
  if (!Updates.isEnabled) return { status: 'latest', text: 'You have the latest version.' };
  const r = await Updates.checkForUpdateAsync();
  if (!r.isAvailable) return { status: 'latest', text: 'You have the latest version.' };
  await Updates.fetchUpdateAsync();
  if (apply) { await Updates.reloadAsync(); return { status: 'applied', text: 'Restarting…' }; }
  return { status: 'ready', text: 'Update downloaded — restart to use it.' };
}

/** Shared hook: looks for a new APK at launch, when the app returns to the foreground, and every 6 hours */
let lastCheck = 0, cached = null;
export function useApkUpdate() {
  const [info, setInfo] = useState(cached);
  const [progress, setProgress] = useState(null), [error, setError] = useState(null);
  const check = useCallback(async (force = false) => {
    if (!force && Date.now() - lastCheck < 6 * 3600e3) { setInfo(cached); return cached; }
    lastCheck = Date.now();
    cached = await checkForApkUpdate().catch(() => null);
    setInfo(cached);
    return cached;
  }, []);
  useEffect(() => {
    check();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && check());
    return () => sub.remove();
  }, [check]);
  const install = useCallback(async (target = info) => {
    if (!target) return;
    setError(null); setProgress(0);
    try { await downloadAndInstall(target, setProgress); } catch (e) { setError(e.message); }
    setProgress(null);
  }, [info]);
  return { info, progress, error, check, install };
}

export function UpdateBanner() {
  const u = Updates.useUpdates();
  const apk = useApkUpdate();
  if (apk.info) {
    const p = apk.progress;
    return (
      <Pressable disabled={p != null} onPress={() => apk.install()} style={{ backgroundColor: '#14532d', marginHorizontal: 12, marginTop: 6, borderRadius: 10, padding: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ color: '#fff', fontWeight: '800', flex: 1 }}>⬆ Update available · v{apk.info.version}</Text>
          <Text style={{ color: '#bbf7d0', fontWeight: '800' }}>{p != null ? `Downloading ${Math.round(p * 100)}%` : 'Update now'}</Text>
        </View>
        {!!apk.info.notes && <Text style={{ color: '#bbf7d0', fontSize: 11 }} numberOfLines={2}>{apk.info.notes}</Text>}
        {p != null && <View style={{ height: 4, backgroundColor: '#166534', borderRadius: 2, marginTop: 6 }}><View style={{ width: `${Math.round(p * 100)}%`, height: 4, backgroundColor: '#4ade80', borderRadius: 2 }} /></View>}
        {!!apk.error && <Text style={{ color: '#fecaca', fontSize: 11, marginTop: 4 }}>{apk.error} — tap to try again</Text>}
        <Text style={{ color: '#bbf7d0', fontSize: 10, marginTop: 2 }}>Android will ask you to confirm. The first time, allow "Install unknown apps" for Stock Analyser India.</Text>
      </Pressable>
    );
  }
  if (!Updates.isEnabled || !u?.isUpdatePending) return null;
  return (
    <Pressable onPress={() => Updates.reloadAsync().catch(() => {})} style={{ backgroundColor: '#1e3a8a', marginHorizontal: 12, marginTop: 6, borderRadius: 10, padding: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ color: '#fff', fontWeight: '800', flex: 1 }}>⬆ App update ready</Text>
        <Text style={{ color: '#bfdbfe', fontWeight: '700' }}>Tap to restart</Text>
      </View>
    </Pressable>
  );
}
