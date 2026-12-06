import { registerRootComponent } from 'expo';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuth from 'expo-local-authentication';
import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { applyTheme, C, THEME_KEY } from './src/theme';
import { Splash } from './src/components/Motion';
import { Logo } from './src/components/Logo';

// Load the saved colour theme first, then load the app, so every screen picks up the right colours.
// If App lock is on, ask for fingerprint / screen lock before showing anything.
// A short animated splash shows meanwhile.
function Boot() {
  const [App, setApp] = useState(null);
  const [locked, setLocked] = useState(false);
  const unlock = async () => {
    const r = await LocalAuth.authenticateAsync({ promptMessage: 'Unlock Arth' }).catch(() => ({ success: false }));
    if (r.success) { setLocked(false); setApp(() => require('./App').default); }
  };
  useEffect(() => {
    const minSplash = new Promise((r) => setTimeout(r, 900));
    (async () => {
      try { const v = await AsyncStorage.getItem(THEME_KEY); applyTheme(v ? JSON.parse(v) : 'dark'); } catch {}
      let lock = false;
      try { lock = JSON.parse((await AsyncStorage.getItem('appLock')) || 'false'); } catch {}
      await minSplash;
      if (lock && !process.env.EXPO_PUBLIC_AUTOTEST) { setLocked(true); unlock(); return; }
      setApp(() => require('./App').default);
    })();
  }, []);
  if (App) return <App />;
  if (locked) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Logo size={80} />
        <Text style={{ color: C.text, fontSize: 22, fontWeight: '800', marginTop: 18 }}>Arth is locked</Text>
        <Pressable onPress={unlock} style={{ marginTop: 20, backgroundColor: C.blue, borderRadius: 999, paddingHorizontal: 26, paddingVertical: 13 }}>
          <Text style={{ color: '#fff', fontWeight: '800' }}>Unlock</Text>
        </Pressable>
      </View>
    );
  }
  return <Splash />;
}

// registerRootComponent calls AppRegistry.registerComponent('main', () => Boot);
registerRootComponent(Boot);
