import React, { createContext, useContext } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from './components/Icons';
import { ReloadButton } from './components/Motion';
import { C } from './theme';

export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

/** Page header. Every page gets a reload button; it syncs market data unless the page passes its own onReload */
export function TopBar({ title, sub, onBack, right, onMenu, onReload }) {
  const app = useContext(Ctx);
  const reload = onReload || (() => app?.feed?.reload(true));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, gap: 12 }}>
      {onBack && <Pressable onPress={onBack} hitSlop={10}><Icon name="back" color={C.text} /></Pressable>}
      {onMenu && <Pressable onPress={onMenu} hitSlop={10}><Icon name="menu" color={C.text} /></Pressable>}
      <View style={{ flex: 1 }}>
        {!!title && <Text style={{ color: C.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.7 }} numberOfLines={1}>{title}</Text>}
        {!!sub && <Text style={{ color: C.muted, fontSize: 12, marginTop: 1 }} numberOfLines={1}>{sub}</Text>}
      </View>
      {right}
      <ReloadButton onPress={reload} />
    </View>
  );
}
