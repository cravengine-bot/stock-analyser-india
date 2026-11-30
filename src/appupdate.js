// In-app updater: every new release on GitHub carries update.json; the app compares its own
// build number, downloads the new APK and opens Android's installer (one tap: "Update").
import * as Application from 'expo-application';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { Platform } from 'react-native';

const FEEDS = [
  'https://github.com/cravengine-bot/stock-analyser-data/releases/latest/download/update.json',
  'https://github.com/cravengine-bot/stock-analyser-india/releases/latest/download/update.json',
];

export const installedBuild = () => parseInt(Application.nativeBuildVersion || '0', 10) || 0;
export const installedVersion = () => Application.nativeApplicationVersion || '';

/** Newest release info, or null if this install is already up to date */
export async function checkForApkUpdate() {
  if (Platform.OS !== 'android') return null;
  let best = null;
  for (const url of FEEDS) {
    try {
      const r = await fetch(`${url}?t=${Date.now()}`, { headers: { 'Cache-Control': 'no-cache' } });
      if (!r.ok) continue;
      const j = await r.json();
      if (j && j.versionCode && j.apkUrl && (!best || j.versionCode > best.versionCode)) best = j;
    } catch {}
  }
  if (!best) return null;
  return best.versionCode > installedBuild() ? best : null;
}

/** Download the APK (progress 0–1) and hand it to Android's package installer */
export async function downloadAndInstall(info, onProgress = () => {}) {
  const file = `${FileSystem.cacheDirectory}StockAnalyserIndia-${info.versionCode}.apk`;
  const have = await FileSystem.getInfoAsync(file).catch(() => null);
  if (!have?.exists || (info.size && have.size !== info.size)) {
    const dl = FileSystem.createDownloadResumable(info.apkUrl, file, {}, (p) => {
      if (p.totalBytesExpectedToWrite > 0) onProgress(p.totalBytesWritten / p.totalBytesExpectedToWrite);
    });
    const res = await dl.downloadAsync();
    if (!res || res.status !== 200) throw new Error(`Download failed (${res?.status ?? 'no response'})`);
  }
  onProgress(1);
  const uri = await FileSystem.getContentUriAsync(file);
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: uri, flags: 1 /* FLAG_GRANT_READ_URI_PERMISSION */, type: 'application/vnd.android.package-archive',
  });
}
