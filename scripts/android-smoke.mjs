/**
 * Probelauf der Android-App auf einem Gerät oder Emulator (über adb) – läuft nach jedem Build in
 * GitHub Actions (.github/workflows/android.yml), lässt sich aber auch lokal starten:
 *
 *   node scripts/android-smoke.mjs <debug.apk> [<release.apk>]
 *
 * Die Entwicklungsfassung (debug) wird über die Entwicklerwerkzeuge der WebView ferngesteuert. Geprüft
 * wird, was es nur in der App gibt: Start ohne Internet-Berechtigung, Speichern nach
 * „Dokumente/QualiCode“, Teilen, Sicherungsdatei, Zurück-Taste, Dateiauswahl, Neustart.
 * Die Freigabefassung (release) lässt keine Fernsteuerung zu; sie wird installiert, gestartet und
 * über die Bedienhilfen-Sicht von Android geprüft.
 * Bildschirmfotos und Geräteprotokolle landen in android-smoke/.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { _android as android } from '@playwright/test';

const PKG = 'io.github.freiberger97.qualicode';
const ACTIVITY = `${PKG}/.MainActivity`;
const DOCS = '/sdcard/Documents/QualiCode';
const OUT = 'android-smoke';
const [debugApk, releaseApk] = process.argv.slice(2);
if (!debugApk) {
  console.error('Aufruf: node scripts/android-smoke.mjs <debug.apk> [<release.apk>]');
  process.exit(2);
}
const en = JSON.parse(fs.readFileSync('src/i18n/en.json', 'utf8'));

// ---------- adb ----------
const BIG = { maxBuffer: 256 << 20 };
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', ...BIG });
const adbRaw = (...args) => execFileSync('adb', args, BIG);
/** Kommando in der Geräte-Shell; Fehler werden zur (leeren) Ausgabe */
const sh = (cmd) => {
  try {
    return adb('shell', cmd).trim();
  } catch (e) {
    return String(e.stdout ?? '').trim();
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const focus = () => sh('dumpsys window | grep -E "mCurrentFocus"');
const inFront = () => focus().includes(PKG);
const back = () => sh('input keyevent KEYCODE_BACK');
const files = () => sh(`ls -1 ${DOCS} 2>/dev/null`).split('\n').map((s) => s.trim()).filter(Boolean);
const pull = (name) => adbRaw('exec-out', `cat '${DOCS}/${name}'`);
const md5 = (name) => sh(`md5sum '${DOCS}/${name}'`).split(/\s+/)[0];

async function until(fn, what, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Zeitüberschreitung: ${what}`);
    await sleep(500);
  }
}

// ---------- Bildschirmfotos ----------
let shotNo = 0;
function shot(name) {
  const file = path.join(OUT, `${String(++shotNo).padStart(2, '0')}-${name}.png`);
  try {
    fs.writeFileSync(file, adbRaw('exec-out', 'screencap', '-p'));
    if (process.env.SMOKE_LOG_SHOTS) {
      // verkleinert ins Protokoll: so lassen sich die Bilder auch ohne Zugriff auf die Artefakte ansehen
      const jpg = execFileSync('convert', [file, '-resize', '360x', '-quality', '50', 'jpg:-'], BIG);
      const parts = jpg.toString('base64').match(/.{1,3000}/g) ?? [];
      parts.forEach((p, i) => console.log(`SHOT ${path.basename(file)} ${i + 1}/${parts.length} ${p}`));
    }
  } catch (e) {
    console.log(`  (Bildschirmfoto „${name}“ nicht möglich: ${String(e.message).split('\n')[0]})`);
  }
}

// ---------- Bedienhilfen-Sicht (für alles außerhalb der WebView) ----------
function uiNodes() {
  sh('uiautomator dump /data/local/tmp/qc-ui.xml');
  const xml = sh('cat /data/local/tmp/qc-ui.xml');
  const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return [...xml.matchAll(/<node [^>]*>/g)].map(([n]) => {
    const attr = (k) => unescape(new RegExp(` ${k}="([^"]*)"`).exec(n)?.[1] ?? '');
    const b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(n);
    return { text: attr('text'), desc: attr('content-desc'), x: b ? (+b[1] + +b[3]) / 2 : 0, y: b ? (+b[2] + +b[4]) / 2 : 0 };
  });
}
const matching = (re) => uiNodes().filter((n) => re.test(n.text) || re.test(n.desc));
const findNode = (re) => matching(re)[0];
/** Was gerade auf dem Bildschirm steht – für die Fehlersuche */
const visibleTexts = () => [...new Set(uiNodes().map((n) => n.text || n.desc).filter(Boolean))].slice(0, 50).join(' | ');
/** Tippt auf das erste (oder letzte) Element, dessen Text oder Beschreibung passt */
async function tapText(re, ms = 10_000, last = false) {
  const end = Date.now() + ms;
  for (;;) {
    const n = matching(re).at(last ? -1 : 0);
    if (n) {
      sh(`input tap ${Math.round(n.x)} ${Math.round(n.y)}`);
      return true;
    }
    if (Date.now() > end) return false;
    await sleep(1000);
  }
}

// ---------- Ergebnis ----------
/** System-WebView des Geräts ist älter als die Mindestfassung: Dann muss statt der App ein Hinweis erscheinen */
let outdated = false;
let failed = 0;
const ok = (text) => console.log(`  ✓ ${text}`);
const note = (text) => console.log(`  · ${text}`);
function check(cond, text, detail = '') {
  if (cond) return ok(text);
  failed++;
  console.log(`  ✗ ${text}${detail ? ` – ${detail}` : ''}`);
}
/** Ein Abschnitt: Schlägt er fehl, laufen die übrigen trotzdem */
async function part(title, fn, recover = async () => {}) {
  try {
    await fn();
  } catch (e) {
    failed++;
    console.log(`  ✗ ${title}: ${String(e?.message ?? e).split('\n').slice(0, 3).join(' | ')}`);
    console.log(`    Fenster im Vordergrund: ${focus()}`);
    console.log(`    Auf dem Bildschirm: ${visibleTexts()}`);
    shot(`fehler-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`);
    await recover().catch(() => {});
  }
}
function saveLogcat(name) {
  const log = adb('logcat', '-d', '-v', 'threadtime');
  fs.writeFileSync(path.join(OUT, name), log);
  return log;
}
function install(apk) {
  sh(`am force-stop ${PKG}`);
  try {
    adb('uninstall', PKG);
  } catch {
    /* war nicht installiert */
  }
  adb('logcat', '-c');
  console.log(`  ${adb('install', '-r', apk).trim().split('\n').pop()}`);
  const info = sh(`dumpsys package ${PKG}`);
  check(!/android\.permission\.INTERNET\b/.test(info), 'App fordert keine Internet-Berechtigung an');
  return info;
}

// ---------- Entwicklungsfassung: ferngesteuert ----------
async function debugFlow() {
  console.log(`\n== Entwicklungsfassung: ${debugApk}`);
  sh(`rm -rf ${DOCS}`);
  install(debugApk);
  sh(`am start -W -n ${ACTIVITY}`);

  const [device] = await android.devices();
  if (!device) throw new Error('kein Gerät über adb erreichbar');
  // In der Entwicklungsfassung schreibt Capacitor jede abgelehnte Anfrage als Fehler in die Konsole – auch
  // erwartete: die Frage „gibt es die Datei schon?“ (nein) und den abgebrochenen „Teilen“-Dialog. Beim Neuladen
  // setzt es außerdem CSS-Variablen, bevor das Dokument da ist. Nichts davon ist ein Fehler der App.
  const expected = [/OS-PLUG-FILE-0008/, /Share canceled/, /Error injecting safe area CSS/];
  const problems = [];
  const report = (text) => expected.some((re) => re.test(text)) || problems.push(text);
  const attach = async () => {
    const webview = await device.webView({ pkg: PKG }, { timeout: 120_000 });
    const page = await webview.page();
    page.setDefaultTimeout(45_000);
    page.on('pageerror', (e) => report(`Fehler in der Seite: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && report(`Konsole: ${m.text()}`));
    return page;
  };
  let page = await attach();

  const chrome = Number(/Chrome\/(\d+)/.exec(await page.evaluate(() => navigator.userAgent))?.[1] ?? 0);
  console.log(`  Android-API ${sh('getprop ro.build.version.sdk')}, System-WebView ${chrome}, Bildschirm ${sh('wm size').replace(/^.*: /, '')}`);

  if (chrome < 107) {
    // zu alte WebView: statt einer leeren Seite muss der Hinweis erscheinen (capacitor.config.ts)
    outdated = true;
    await part('Hinweis bei veralteter WebView', async () => {
      await page.waitForURL(/webview-update\.html/);
      check(/nicht starten/.test((await page.locator('h1').first().textContent()) ?? ''), 'veraltete WebView: Hinweisseite statt leerer Seite');
      check(((await page.locator('#version').textContent()) ?? '').includes(String(chrome)), 'Hinweis nennt die installierte Fassung');
      shot('webview-veraltet');
    });
    await device.close();
    return;
  }

  let lang = 'de';
  const L = (de) => (lang === 'en' ? (en[de] ?? de) : de);
  const menu = async (label) => {
    await page.locator('.brand').click();
    await page.locator('.menu-item', { hasText: label }).click();
  };
  /** Aufräumen nach einem Fehler: Fremdes Fenster und offene Dialoge schließen */
  const recover = async () => {
    for (let i = 0; i < 3 && !inFront(); i++) {
      back();
      await sleep(1000);
    }
    if (!inFront()) sh(`am start -n ${ACTIVITY}`);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape').catch(() => {});
  };
  let projectName = '';
  let exported = '';

  await part('Start', async () => {
    // Verstöße gegen die Inhaltsrichtlinie (CSP) und Fehler schon beim Laden mitschneiden
    await page.addInitScript(() => {
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    await page.reload();
    await page.locator('.start-card').first().waitFor();
    check(page.url().startsWith('https://localhost/'), 'App wird aus dem Paket geladen (https://localhost)', page.url());
    const cap = await page.evaluate(() => ({ native: window.Capacitor?.isNativePlatform?.(), platform: window.Capacitor?.getPlatform?.() }));
    check(cap.native === true && cap.platform === 'android', 'Brücke zu Android ist aktiv', JSON.stringify(cap));
    lang = await page.evaluate(() => document.documentElement.lang);
    note(`Sprache der Oberfläche: ${lang}`);
    const workers = await page.evaluate(async () => (navigator.serviceWorker ? (await navigator.serviceWorker.getRegistrations()).length : 0));
    check(workers === 0, 'kein Service Worker in der App');
    check((await page.locator('.start-card', { hasText: L('Gemeinsamer Ordner') }).count()) === 0, 'Startseite ohne „Gemeinsamer Ordner“');
    shot('start');
  }, recover);

  await part('Beispielprojekt', async () => {
    await page.locator('.start-card', { hasText: L('Beispielprojekt') }).click();
    await page.locator('.project-name').waitFor();
    projectName = ((await page.locator('.project-name').textContent()) ?? '').trim();
    await page.locator('.para').first().waitFor();
    ok(`Beispielprojekt geöffnet: „${projectName}“`);
    shot('projekt');
    // was die WebView nicht kann, wird gar nicht erst angeboten
    await page.locator('.brand').click();
    await page.locator('.menu-item').first().waitFor();
    const items = await page.locator('.menu-item').allTextContents();
    check(!items.some((i) => i.includes(L('Drucken …')) || i.includes(L('Gemeinsamer Ordner …'))), 'Projektmenü ohne „Drucken“ und „Gemeinsamer Ordner“', items.join(' / '));
    shot('projektmenue');
    await page.keyboard.press('Escape');
    await page.locator('.menu').waitFor({ state: 'detached' });
    if (await page.evaluate(() => matchMedia('(max-width: 700px)').matches)) {
      await page.getByRole('button', { name: L('Dokumente und Codes'), exact: true }).click();
      await page.locator('.sidebar-drawer .doc-row').first().waitFor();
      await page.locator('.sidebar-drawer .code-row').first().waitFor();
      shot('schublade');
      await page.locator('.sidebar-drawer .doc-row').nth(1).click();
      await page.locator('.sidebar-drawer').waitFor({ state: 'detached' });
      ok('Handy-Layout: Dokumente und Codes in der Schublade, Dokumentwechsel schließt sie');
    } else {
      note('breiter Bildschirm: Spalten-Layout wie am Tablet');
    }
  }, recover);

  await part('Codieren', async () => {
    const stripes = await page.locator('.stripe').count();
    await page.locator('.para').nth(4).locator('.ptext').click({ clickCount: 3 });
    await page.locator('.quick-code .qc-item').first().waitFor();
    shot('schnellfenster');
    await page.locator('.quick-code .qc-item').first().click();
    await until(async () => (await page.locator('.stripe').count()) > stripes, 'neue Codierung erscheint');
    ok('Absatz markiert und codiert');
  }, recover);

  await part('Speichern', async () => {
    await menu(L('Als Projektdatei sichern (.qcproj)'));
    const toast = page.locator('.toast', { hasText: 'QualiCode' }).last();
    await toast.waitFor();
    const said = (await toast.textContent()) ?? '';
    const list = await until(() => (files().length ? files() : null), 'Datei in Dokumente/QualiCode');
    exported = list.find((f) => f.endsWith('.qcproj')) ?? '';
    check(!!exported, 'Projektdatei liegt in „Dokumente/QualiCode“', list.join(', '));
    check(said.includes(exported), 'Meldung nennt Ordner und Dateinamen', said);
    shot('gespeichert');

    // Teilen (die Meldung bleibt nur einige Sekunden stehen): Android zeigt seine Auswahl der Apps
    await toast.locator('button.link').click();
    await until(() => /chooser|resolver/i.test(focus()), '„Teilen“-Auswahl von Android', 20_000);
    await sleep(1000);
    shot('teilen');
    back();
    await until(inFront, 'zurück in der App');
    await sleep(1500);
    check((await page.locator('.toast.error').count()) === 0, '„Teilen“ öffnet die Auswahl von Android; Abbrechen ist kein Fehler');

    const text = pull(exported).toString('utf8');
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* unten gemeldet */
    }
    check(!!parsed && text.includes(projectName), `Projektdatei ist vollständig lesbar (${text.length} Zeichen)`);
  }, recover);

  await part('Zweite Datei und Binärformat', async () => {
    // gleicher Name: nichts überschreiben, sondern „… (2)“
    await menu(L('Als Projektdatei sichern (.qcproj)'));
    const second = exported.replace(/\.qcproj$/, ' (2).qcproj');
    await until(() => files().includes(second), `zweite Datei „${second}“`);
    ok('gleichnamige Datei wird nicht überschrieben („… (2)“)');
    // Binärdatei (ZIP): prüft das stückweise Schreiben
    await menu(L('REFI-QDA-Export (.qdpx)'));
    const qdpx = await until(() => files().find((f) => f.endsWith('.qdpx')), 'REFI-QDA-Datei');
    await sleep(1500); // letzte Stücke abwarten
    const entries = Object.keys(unzipSync(new Uint8Array(pull(qdpx))));
    check(entries.some((e) => e.endsWith('.qde')), `REFI-QDA-Export ist ein unbeschädigtes ZIP (${entries.length} Einträge)`, entries.join(', '));
  }, recover);

  await part('Sicherungsdatei', async () => {
    const before = files();
    await menu(L('Sicherungen & Wiederherstellung …'));
    await page.locator('.modal').waitFor();
    check(((await page.locator('.modal').textContent()) ?? '').includes(L('Projekte liegen im Speicher der App.')), 'Sicherungsdialog erklärt den App-Speicher');
    await page.locator('.modal button', { hasText: L('Einschalten') }).click();
    const backup = await until(() => files().find((f) => !before.includes(f)), 'Sicherungsdatei wird angelegt');
    await page.locator('.modal button', { hasText: L('Trennen') }).waitFor();
    ok(`Sicherungsdatei eingeschaltet: „${backup}“`);
    shot('sicherung');
    const first = md5(backup);
    // Projekt ändern, dann von Hand sichern: dieselbe Datei muss den neuen Stand bekommen
    back();
    await page.locator('.modal-backdrop').waitFor({ state: 'detached' });
    check(inFront(), 'Zurück-Taste schließt den Dialog, die App bleibt offen');
    const stripes = await page.locator('.stripe').count();
    await page.locator('.para').nth(1).locator('.ptext').click({ clickCount: 3 });
    await page.locator('.quick-code .qc-item').first().click();
    await until(async () => (await page.locator('.stripe').count()) !== stripes, 'Änderung am Projekt');
    await menu(L('Sicherungen & Wiederherstellung …'));
    const listed = files();
    await page.locator('.modal button', { hasText: L('Jetzt sichern') }).click();
    await until(() => md5(backup) !== first, 'Sicherungsdatei wird aktualisiert');
    check(files().length === listed.length, 'Sicherung überschreibt ihre eigene Datei (keine Kopien)', files().join(', '));
    let parsed = null;
    try {
      parsed = JSON.parse(pull(backup).toString('utf8'));
    } catch {
      /* unten gemeldet */
    }
    check(!!parsed, 'aktualisierte Sicherungsdatei ist vollständig lesbar');
    back();
    await page.locator('.modal-backdrop').waitFor({ state: 'detached' });
  }, recover);

  await part('Datei öffnen', async () => {
    await menu(L('Projekt importieren (QualiCode, REFI-QDA, Taguette) …'));
    await until(() => /documentsui/i.test(focus()), 'Dateiauswahl von Android', 20_000);
    ok('Dateiauswahl von Android öffnet sich');
    await sleep(1500);
    shot('dateiauswahl');
    // Versuch, die eben gespeicherte Datei über die Auswahl zu öffnen (die Auswahl sieht je nach Android anders aus)
    const fileRe = new RegExp(`^${exported.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
    let picked = await tapText(fileRe, 3000);
    if (!picked && (await tapText(/^(Search|Suchen|Suche)$/i, 5000))) {
      // über die Suche der Dateiauswahl
      await sleep(1500);
      sh('input text Homeoffice');
      sh('input keyevent KEYCODE_ENTER');
      await sleep(3000);
      shot('dateiauswahl-suche');
      picked = await tapText(fileRe, 8000);
      if (!picked) note(`Suche ohne Treffer, auf dem Bildschirm: ${visibleTexts()}`);
    }
    if (!picked) {
      // über die Ordner: Gerät → Dokumente → QualiCode (der letzte Treffer ist der Ordner, nicht der Filter darüber)
      const model = sh('getprop ro.product.model');
      const steps = [/^(Show roots|Navigationsleiste anzeigen|Open navigation drawer)$/i, new RegExp(`^${model.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), /^(Documents|Dokumente)$/, /^QualiCode$/];
      let reached = true;
      for (const re of steps) {
        reached = await tapText(re, 6000, true);
        if (!reached) {
          note(`Ordner ${re} nicht gefunden, auf dem Bildschirm: ${visibleTexts()}`);
          break;
        }
        await sleep(1500);
      }
      shot('dateiauswahl-ordner');
      picked = reached && (await tapText(fileRe, 6000));
    }
    if (picked) {
      await until(inFront, 'zurück in der App');
      await page.locator('.modal', { hasText: L('Projekt existiert bereits') }).waitFor();
      ok('gewählte Projektdatei wird gelesen (Rückfrage „Projekt existiert bereits“)');
      await page.locator('.modal button', { hasText: L('Als Kopie importieren') }).click();
      await until(async () => ((await page.locator('.project-name').textContent()) ?? '').includes('(Kopie)'), 'Kopie des Projekts ist geöffnet');
      ok('Projekt aus der Datei geöffnet');
      shot('importiert');
    } else {
      note('gespeicherte Datei in der Auswahl nicht gefunden – nur das Öffnen der Auswahl geprüft');
      for (let i = 0; i < 4 && !inFront(); i++) {
        back();
        await sleep(1000);
      }
      await until(inFront, 'zurück in der App');
      await sleep(1000);
      check((await page.locator('.toast.error').count()) === 0, 'Abbrechen der Dateiauswahl ist kein Fehler');
    }
  }, recover);

  await part('Zurück-Taste und Neustart', async () => {
    projectName = ((await page.locator('.project-name').textContent()) ?? '').trim();
    // nichts mehr offen: Zurück legt die App in den Hintergrund, beendet sie aber nicht
    let presses = 0;
    while (inFront() && presses < 4) {
      back();
      presses++;
      await sleep(1500);
    }
    check(!inFront() && presses <= 2, 'Zurück-Taste legt die App in den Hintergrund', `${presses}× gedrückt, vorn: ${focus()}`);
    check(sh(`pidof ${PKG}`) !== '', 'App läuft im Hintergrund weiter');
    sh(`am start -n ${ACTIVITY}`);
    await until(inFront, 'App wieder im Vordergrund');
    check(((await page.locator('.project-name').textContent()) ?? '').trim() === projectName, 'Projekt ist nach der Rückkehr unverändert offen');

    const csp = await page.evaluate(() => window.__csp ?? []);
    check(csp.length === 0, 'keine Verstöße gegen die Inhaltsrichtlinie (CSP)', csp.join('; '));

    // App beenden und neu starten: Das Projekt kommt aus dem Speicher der App zurück
    sh(`am force-stop ${PKG}`);
    await sleep(3000);
    sh(`am start -W -n ${ACTIVITY}`);
    page = await attach();
    await page.locator('.project-name').waitFor();
    check(((await page.locator('.project-name').textContent()) ?? '').trim() === projectName, 'Projekt ist nach einem Neustart der App wieder da');
    await page.locator('.para').first().waitFor();
    await sleep(2500); // im Emulator hinkt das Bild der Seite hinterher
    shot('neustart');
  }, recover);

  check(problems.length === 0, 'keine Fehler in der Konsole der App', problems.join(' | '));
  const log = saveLogcat('logcat-debug.txt');
  check(!new RegExp(`FATAL EXCEPTION[\\s\\S]{0,600}${PKG.replace(/\./g, '\\.')}`).test(log), 'kein Absturz im Geräteprotokoll');
  await device.close();
}

// ---------- Freigabefassung: installieren, starten, ansehen ----------
async function releaseFlow() {
  console.log(`\n== Freigabefassung: ${releaseApk}`);
  const info = install(releaseApk);
  const flags = /pkgFlags=\[([^\]]*)\]/.exec(info)?.[1] ?? '';
  check(!/DEBUGGABLE/.test(flags), 'Freigabefassung ist nicht debugfähig', flags);
  check(!/ALLOW_BACKUP/.test(flags), 'Android-Datensicherung in die Cloud ist abgeschaltet', flags);
  sh(`am start -W -n ${ACTIVITY}`);
  if (outdated) {
    await part('Hinweis bei veralteter WebView (Freigabefassung)', async () => {
      await until(() => findNode(/nicht starten|cannot start/), 'Hinweisseite erscheint', 90_000);
      ok('veraltete WebView: Hinweisseite statt leerer Seite');
      shot('release-webview-veraltet');
    });
    return;
  }
  await part('Start der Freigabefassung', async () => {
    const card = /Beispielprojekt|Sample project/;
    await until(() => findNode(card), 'Startseite erscheint', 90_000);
    ok('Startseite erscheint');
    shot('release-start');
    await tapText(card);
    await until(() => findNode(/Homeoffice/), 'Beispielprojekt öffnet sich', 60_000);
    ok('Beispielprojekt lässt sich öffnen');
    await sleep(1500);
    shot('release-projekt');
    const pid = sh(`pidof ${PKG}`);
    check(pid !== '' && !sh('cat /proc/net/unix').includes(`webview_devtools_remote_${pid}`), 'keine Fernsteuerung möglich (WebView-Debugging aus)');
    const log = saveLogcat('logcat-release.txt');
    check(!/\s[VDIWE]\s+Capacitor(\/\S+)?\s*:/.test(log), 'Freigabefassung schreibt nichts ins Geräteprotokoll');
    check(!new RegExp(`FATAL EXCEPTION[\\s\\S]{0,600}${PKG.replace(/\./g, '\\.')}`).test(log), 'kein Absturz im Geräteprotokoll');
  });
}

fs.mkdirSync(OUT, { recursive: true });
for (const [apk, flow] of [[debugApk, debugFlow], [releaseApk, releaseFlow]]) {
  if (!apk) continue;
  try {
    await flow();
  } catch (e) {
    failed++;
    console.log(`  ✗ Abbruch: ${String(e?.stack ?? e).split('\n').slice(0, 6).join(' | ')}`);
    console.log(`    Fenster im Vordergrund: ${focus()}`);
    shot('abbruch');
    try {
      saveLogcat(`logcat-abbruch-${shotNo}.txt`);
    } catch {
      /* Gerät nicht erreichbar */
    }
  }
}
console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(failed ? 1 : 0);
