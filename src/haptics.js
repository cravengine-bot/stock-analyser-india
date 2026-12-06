// Light vibration feedback. Never throws, so a phone without a vibration motor just stays silent.
import * as H from 'expo-haptics';

export const tap = () => { H.selectionAsync().catch(() => {}); };
export const press = () => { H.impactAsync(H.ImpactFeedbackStyle.Light).catch(() => {}); };
export const success = () => { H.notificationAsync(H.NotificationFeedbackType.Success).catch(() => {}); };
