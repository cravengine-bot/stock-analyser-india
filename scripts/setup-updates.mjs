// Run in CI after `eas init`: point expo-updates at this project's EAS Update URL.
import fs from 'node:fs';
const app = JSON.parse(fs.readFileSync('app.json', 'utf8'));
const id = app.expo?.extra?.eas?.projectId;
if (!id) { console.log('No EAS projectId yet — small updates stay off for this build.'); process.exit(0); }
app.expo.updates = { ...(app.expo.updates || {}), url: `https://u.expo.dev/${id}` };
fs.writeFileSync('app.json', JSON.stringify(app, null, 2) + '\n');
console.log('EAS Update URL set for project', id);
