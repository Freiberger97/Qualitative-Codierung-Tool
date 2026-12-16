/**
 * Baut die Android-APK: Web-App bauen → ins Android-Projekt übernehmen → mit Gradle paketieren.
 *   npm run android:apk            Freigabefassung (signiert, wenn android/keystore.properties vorhanden ist)
 *   npm run android:apk -- debug   Entwicklungsfassung (mit Debug-Schlüssel signiert, sofort installierbar)
 * Voraussetzungen: JDK 21 und das Android SDK (ANDROID_HOME oder android/local.properties).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const debug = process.argv.includes('debug');
const win = process.platform === 'win32';
const run = (cmd, args, cwd = '.') => {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: win });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

run('npm', ['run', 'android:sync']);
run(win ? 'gradlew.bat' : './gradlew', [debug ? 'assembleDebug' : 'assembleRelease'], 'android');

const dir = path.join('android', 'app', 'build', 'outputs', 'apk', debug ? 'debug' : 'release');
const apks = fs.readdirSync(dir).filter((f) => f.endsWith('.apk'));
for (const f of apks) console.log(`\nAPK: ${path.join(dir, f)}`);
if (apks.some((f) => f.includes('unsigned'))) {
  console.log('\nHinweis: Diese APK ist nicht signiert und lässt sich so nicht installieren.');
  console.log('Legen Sie android/keystore.properties an (Vorlage: android/keystore.properties.example).');
}
