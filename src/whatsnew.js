import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { installedBuild } from './appupdate';
import { JS_VERSION } from './version';
import { CHANGELOG } from './changelog';
import { getStored, setStored } from './store';
import { C } from './theme';

/** Shows once per version, right after an update is installed */
export function WhatsNew() {
  const [show, setShow] = useState(null);
  useEffect(() => {
    const v = JS_VERSION;
    if (!v || !CHANGELOG[v]) return;
    getStored('seenVersion', null).then((seen) => { if (seen !== v) setShow(v); });
  }, []);
  if (!show) return null;
  const close = () => { setStored('seenVersion', show); setShow(null); };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 22 }}>
        <View style={{ backgroundColor: '#0f1729', borderRadius: 18, padding: 20, borderWidth: 1, borderColor: C.grid, maxHeight: '80%' }}>
          <Text style={{ fontSize: 30 }}>🎉</Text>
          <Text style={{ color: C.text, fontSize: 20, fontWeight: '800', marginTop: 4 }}>Updated to {show}</Text>
          <Text style={{ color: C.green, fontSize: 12, marginTop: 2 }}>✓ The update reached your phone (app build {installedBuild()})</Text>
          <Text style={{ color: C.text, fontWeight: '700', marginTop: 14, marginBottom: 6 }}>What's new</Text>
          <ScrollView>
            {CHANGELOG[show].map((t, i) => <Text key={i} style={{ color: C.text, fontSize: 13, lineHeight: 20, marginBottom: 6 }}>• {t}</Text>)}
          </ScrollView>
          <Pressable onPress={close} style={{ backgroundColor: C.blue, borderRadius: 12, paddingVertical: 12, alignItems: 'center', marginTop: 12 }}>
            <Text style={{ color: '#fff', fontWeight: '800' }}>Got it</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
