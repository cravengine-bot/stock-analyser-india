import { registerRootComponent } from 'expo';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useEffect, useState } from 'react';
import { applyTheme, THEME_KEY } from './src/theme';
import { Splash } from './src/components/Motion';

// Load the saved colour theme first, then load the app, so every screen picks up the right colours.
// A short animated splash shows meanwhile.
function Boot() {
  const [App, setApp] = useState(null);
  useEffect(() => {
    const minSplash = new Promise((r) => setTimeout(r, 900));
    AsyncStorage.getItem(THEME_KEY)
      .then((v) => applyTheme(v ? JSON.parse(v) : 'dark'))
      .catch(() => {})
      .then(() => minSplash)
      .then(() => setApp(() => require('./App').default));
  }, []);
  return App ? <App /> : <Splash />;
}

// registerRootComponent calls AppRegistry.registerComponent('main', () => Boot);
registerRootComponent(Boot);
