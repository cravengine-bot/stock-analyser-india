// Small over-the-air updates (Expo Updates): new code downloads in the background and is used on the next start.
import * as Updates from 'expo-updates';
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { C } from './theme';

export const updatesInfo = () => ({
  enabled: Updates.isEnabled,
  channel: Updates.channel,
  runtime: Updates.runtimeVersion,
  updateId: Updates.updateId,
  createdAt: Updates.createdAt,
  embedded: Updates.isEmbeddedLaunch,
});

/** Check, download and (if asked) restart into the newest update. Returns a short status line. */
export async function checkForAppUpdate({ apply = false } = {}) {
  if (!Updates.isEnabled) return { status: 'off', text: 'Small updates are not enabled in this build.' };
  const r = await Updates.checkForUpdateAsync();
  if (!r.isAvailable) return { status: 'latest', text: 'You have the latest version.' };
  await Updates.fetchUpdateAsync();
  if (apply) { await Updates.reloadAsync(); return { status: 'applied', text: 'Restarting…' }; }
  return { status: 'ready', text: 'Update downloaded — restart to use it.' };
}

/** Banner shown when an update has been downloaded in the background */
export function UpdateBanner() {
  const u = Updates.useUpdates();
  if (!Updates.isEnabled || !u?.isUpdatePending) return null;
  return (
    <Pressable onPress={() => Updates.reloadAsync().catch(() => {})} style={{ backgroundColor: '#1e3a8a', marginHorizontal: 12, marginTop: 6, borderRadius: 10, padding: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ color: '#fff', fontWeight: '800', flex: 1 }}>⬆ App update ready</Text>
        <Text style={{ color: '#bfdbfe', fontWeight: '700' }}>Tap to restart</Text>
      </View>
      <Text style={{ color: '#bfdbfe', fontSize: 11 }}>A small update was downloaded in the background. It also applies by itself next time you open the app.</Text>
    </Pressable>
  );
}
