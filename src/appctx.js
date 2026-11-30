import React, { createContext, useContext } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from './components/Icons';
import { C } from './theme';

export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export function TopBar({ title, sub, onBack, right, onMenu }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 6, paddingBottom: 4, gap: 10 }}>
      {onBack && <Pressable onPress={onBack} hitSlop={10}><Icon name="back" /></Pressable>}
      {onMenu && <Pressable onPress={onMenu} hitSlop={10}><Icon name="menu" /></Pressable>}
      <View style={{ flex: 1 }}>
        {!!title && <Text style={{ color: C.text, fontSize: 20, fontWeight: '800' }} numberOfLines={1}>{title}</Text>}
        {!!sub && <Text style={{ color: C.muted, fontSize: 11 }} numberOfLines={1}>{sub}</Text>}
      </View>
      {right}
    </View>
  );
}
