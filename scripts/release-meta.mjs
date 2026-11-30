// CI helper: give every build a higher Android build number, and write update.json for the in-app updater.
import fs from 'node:fs';
const [, , cmd, ...args] = process.argv;
const app = JSON.parse(fs.readFileSync('app.json', 'utf8'));
if (cmd === 'stamp') {
  // build number = 100 + GitHub run number → always higher than every earlier install
  const code = 100 + parseInt(process.env.GITHUB_RUN_NUMBER || '0', 10);
  app.expo.android.versionCode = code;
  fs.writeFileSync('app.json', JSON.stringify(app, null, 2) + '\n');
  console.log('versionCode', code, 'version', app.expo.version);
} else if (cmd === 'update-json') {
  const [repo, tag, apk] = args;
  const out = {
    version: app.expo.version, versionCode: app.expo.android.versionCode, tag,
    apkUrl: `https://github.com/${repo}/releases/download/${tag}/StockAnalyserIndia.apk`,
    size: fs.statSync(apk).size, notes: (process.env.NOTES || '').split('\n')[0].slice(0, 300), publishedAt: new Date().toISOString(),
  };
  fs.writeFileSync('update.json', JSON.stringify(out, null, 2));
  console.log(out);
}
