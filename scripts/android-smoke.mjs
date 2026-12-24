/**
 * Probelauf der Android-App auf einem Gerät oder Emulator (über adb) – läuft nach jedem Build in
 * GitHub Actions (.github/workflows/android.yml), lässt sich aber auch lokal starten:
 *
 *   node scripts/android-smoke.mjs <debug.apk> [<release.apk>]
 *
 * Die App wird über die Entwicklerwerkzeuge der WebView ferngesteuert; was außerhalb der WebView liegt
 * (Teilen, Dateiauswahl, Tastatur, Zurück-Taste, echte Berührungen), läuft über adb. Geprüft wird, was es
 * nur in der App gibt: Start ohne Internet-Berechtigung, Speichern nach „Dokumente/QualiCode“, Teilen,
 * Sicherungsdatei, Markieren mit dem Finger, Bildschirmtastatur, Zurück-Taste, Dateiauswahl, Neustart.
 *
 * Erst läuft die Entwicklungsfassung (debug), dann die Freigabefassung (release) – ohne den Ordner
 * „Dokumente/QualiCode“ zu leeren: Für Android ist das eine andere App, die Dateien der ersten darf sie
 * weder lesen noch überschreiben. So sieht es auch nach einer Neuinstallation auf einem echten Gerät aus.
 * Die Freigabefassung lässt sich nur auf Emulatoren mit Entwickler-Android fernsteuern (dort erlaubt das
 * jede WebView); sonst wird sie gestartet und über die Bedienhilfen-Sicht von Android geprüft.
 *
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

/** Zeitgrenze für Aufrufe, die selbst keine haben */
const limit = (promise, ms, what) => Promise.race([promise, sleep(ms).then(() => Promise.reject(new Error(`Zeitüberschreitung: ${what}`)))]);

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
    return { text: attr('text'), desc: attr('content-desc'), cls: attr('class'), left: b ? +b[1] : 0, top: b ? +b[2] : 0, x: b ? (+b[1] + +b[3]) / 2 : 0, y: b ? (+b[2] + +b[4]) / 2 : 0 };
  });
}
/**
 * Bildschirmpunkt (in Pixeln) eines Elements der Seite – für echte Berührungen über adb.
 * `fx`/`fy`: Lage im Element (0 = links/oben, 1 = rechts/unten).
 */
async function screenPoint(locator, fx = 0.5, fy = 0.5) {
  const r = await locator.evaluate((el) => {
    const b = el.getBoundingClientRect();
    return { x: b.left, y: b.top, w: b.width, h: b.height, dpr: devicePixelRatio };
  });
  return toScreen(r.x + r.w * fx, r.y + r.h * fy, r.dpr);
}
/** Punkt der Seite (CSS-Pixel im Fenster) → Bildschirmkoordinate */
function toScreen(x, y, dpr) {
  const webview = uiNodes().find((n) => n.cls === 'android.webkit.WebView');
  if (!webview) throw new Error('WebView in der Bedienhilfen-Sicht nicht gefunden');
  return { x: Math.round(webview.left + x * dpr), y: Math.round(webview.top + y * dpr) };
}
/** Punkt am Anfang eines Textstücks (das über mehrere Zeilen laufen kann) */
async function textPoint(locator) {
  const r = await locator.evaluate((el) => {
    const b = el.getClientRects()[0];
    return { x: b.left + Math.min(b.width / 2, 20), y: b.top + b.height / 2, dpr: devicePixelRatio };
  });
  return toScreen(r.x, r.y, r.dpr);
}
/** Das Schnellfenster liegt ganz im sichtbaren Text, seine Schaltflächen ragen nicht heraus */
async function quickCodeFits(page, when) {
  const m = await page.evaluate(() => {
    const round = (r) => ({ top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) });
    const qc = round(document.querySelector('.quick-code').getBoundingClientRect());
    const view = round(document.querySelector('.viewer-scroll').getBoundingClientRect());
    const input = round(document.querySelector('.quick-code input').getBoundingClientRect());
    const foot = Math.round(Math.max(...[...document.querySelectorAll('.qc-foot button')].map((b) => b.getBoundingClientRect().right)));
    return { qc, view, input, foot, width: innerWidth };
  });
  check(
    m.qc.top >= m.view.top - 1 && m.qc.bottom <= m.view.bottom + 1 && m.qc.left >= 0 && m.qc.right <= m.width + 1 && m.input.top >= m.view.top - 1 && m.foot <= m.qc.right + 1,
    `Schnellfenster ${when} vollständig im Bild (Suchfeld, Liste, Fußzeile)`,
    JSON.stringify(m),
  );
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
let failed = 0;
const ok = (text) => console.log(`  ✓ ${text}`);
const note = (text) => console.log(`  · ${text}`);
function check(cond, text, detail = '') {
  if (cond) return ok(text);
  failed++;
  console.log(`  ✗ ${text}${detail ? ` – ${detail}` : ''}`);
}
/** Ein Abschnitt: Schlägt er fehl, laufen die übrigen trotzdem */
/**
 * Träge Emulatoren melden gelegentlich, eine andere App reagiere nicht (meist der Startbildschirm).
 * Die Meldung verdeckt den Bildschirm und hat mit QualiCode nichts zu tun: das hängende Programm schließen
 * und vermerken. „Warten“ genügt nicht – es hängt weiter, und die Meldung kommt mitten im nächsten Schritt
 * wieder. Gilt sie der App selbst, ist das ein Fehler.
 */
function clearSystemDialogs() {
  for (let i = 0; i < 3; i++) {
    const m = /Application (?:Not Responding|Error): ([\w.]+)/.exec(focus());
    if (!m) return;
    const own = m[1] === PKG;
    if (own) check(false, 'die App reagiert (keine Meldung „reagiert nicht“ von Android)');
    else note(`Android meldet „${m[1]} reagiert nicht“ – Programm geschlossen (betrifft den Emulator, nicht die App)`);
    const wait = /^(Wait|Warten)$/i;
    const close = /^(Close app|App schließen)$/i;
    const button = own ? (findNode(wait) ?? findNode(close)) : (findNode(close) ?? findNode(wait));
    if (button) sh(`input tap ${Math.round(button.x)} ${Math.round(button.y)}`);
    else back();
    sh('sleep 2');
  }
}
/**
 * Läuft noch derselbe App-Prozess? Endet er unterwegs, startet Android die App oft unbemerkt neu – das ist ein
 * Fehler, auch wenn danach alles wieder da ist. `appPid` ist leer, solange nichts zu überwachen ist.
 */
let appPid = '';
const pidOf = () => sh(`pidof ${PKG}`);
function checkAlive(title) {
  if (!appPid) return;
  const now = pidOf();
  if (now === appPid) return;
  check(false, `App-Prozess läuft durch („${title}“)`, now ? `beendet und neu gestartet (${appPid} → ${now})` : `beendet (${appPid})`);
  appPid = now;
  whyGone();
}
/** Warum Android die App oder den Anzeigeprozess der WebView beendet hat – fürs Protokoll */
function whyGone() {
  const exits = sh(`dumpsys activity exit-info ${PKG}`).split('\n').filter((l) => /reason=|description=|process=/.test(l));
  for (const l of exits.slice(0, 12)) console.log(`    Ende: ${l.trim().slice(0, 300)}`);
  const re = /Kill '|wm_relaunch|wm_on_create|wm_on_destroy|wm_restart|Killing \d+:|has died|Force stopping|Fatal signal|FATAL|Render process|renderer|WebViewUpdate|SIGTRAP|Abort message|due to/i;
  const about = /webview|sandboxed|chromium|libc|DEBUG|lowmemory|qualicode/i;
  const noise = /viewroot_draw|SystemServerTiming/;
  const lines = sh('logcat -d -b main,system,crash,events -v time').split('\n').filter((l) => re.test(l) && about.test(l) && !noise.test(l));
  for (const l of lines.slice(-50)) console.log(`    Log: ${l.slice(0, 260)}`);
  console.log(`    Speicher: ${sh('grep -E "MemTotal|MemAvailable|SwapFree" /proc/meminfo').replace(/\s+/g, ' ')}`);
}
async function part(title, fn, recover = async () => {}, state = async () => '') {
  try {
    clearSystemDialogs();
    await fn();
    checkAlive(title);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${title}: ${String(e?.message ?? e).split('\n').slice(0, 9).map((l) => l.trim()).join(' | ').slice(0, 900)}`);
    console.log(`    Seite: ${await state()}`);
    console.log(`    Fenster im Vordergrund: ${focus()}`);
    console.log(`    Auf dem Bildschirm: ${visibleTexts()}`);
    shot(`fehler-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`);
    if (pidOf() === appPid) whyGone();
    else checkAlive(title);
    try {
      clearSystemDialogs();
    } catch {
      /* Aufräumen darf nicht selbst scheitern */
    }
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
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const devtoolsOpen = () => {
  const pid = sh(`pidof ${PKG}`);
  return pid !== '' && sh('cat /proc/net/unix').includes(`webview_devtools_remote_${pid}`);
};

// ---------- voller Durchlauf, ferngesteuert ----------
async function remoteFlow(release) {
  const tag = release ? 'release-' : '';
  let device = null;
  // In der Entwicklungsfassung schreibt Capacitor jede abgelehnte Anfrage als Fehler in die Konsole – auch
  // erwartete: die Frage „gibt es die Datei schon?“ (nein) und den abgebrochenen „Teilen“-Dialog. Beim Neuladen
  // setzt es außerdem CSS-Variablen, bevor das Dokument da ist. Nichts davon ist ein Fehler der App.
  const expected = [/OS-PLUG-FILE-0008/, /Share canceled/, /Error injecting safe area CSS/];
  const problems = [];
  const report = (text) => expected.some((re) => re.test(text)) || problems.push(text);
  const attach = async () => {
    // immer frisch verbinden: Playwright merkt sich die Seite je App-Prozess, auch wenn die WebView neu entstand
    if (device) await limit(device.close(), 30_000, 'Verbindung trennen').catch((e) => note(e.message));
    [device] = await android.devices();
    if (!device) throw new Error('kein Gerät über adb erreichbar');
    const webview = await device.webView({ pkg: PKG }, { timeout: 120_000 });
    const page = await limit(webview.page(), 60_000, 'Verbindung zur Seite');
    page.setDefaultTimeout(45_000);
    page.on('pageerror', (e) => report(`Fehler in der Seite: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && report(`Konsole: ${m.text()}`));
    appPid = pidOf();
    return page;
  };
  let page = await attach();

  const chrome = Number(/Chrome\/(\d+)/.exec(await page.evaluate(() => navigator.userAgent))?.[1] ?? 0);
  console.log(`  Android-API ${sh('getprop ro.build.version.sdk')}, System-WebView ${chrome}, Bildschirm ${sh('wm size').replace(/^.*: /, '')}`);

  if (chrome < 107) {
    // zu alte WebView: statt einer leeren Seite muss der Hinweis erscheinen (capacitor.config.ts)
    await part('Hinweis bei veralteter WebView', async () => {
      await page.waitForURL(/webview-update\.html/);
      check(/nicht starten/.test((await page.locator('h1').first().textContent()) ?? ''), 'veraltete WebView: Hinweisseite statt leerer Seite');
      check(((await page.locator('#version').textContent()) ?? '').includes(String(chrome)), 'Hinweis nennt die installierte Fassung');
      shot(`${tag}webview-veraltet`);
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
  /** Zustand der Seite nach einem Fehler: noch verbunden, sichtbar, zeichnet sie noch? */
  const state = async () => {
    if (page.isClosed()) return 'nicht mehr verbunden (WebView beendet oder neu aufgebaut)';
    const probe = page.evaluate(async () => {
      const draws = await Promise.race([new Promise((r) => requestAnimationFrame(() => r(true))), new Promise((r) => setTimeout(() => r(false), 2000))]);
      return `${location.href}, ${document.visibilityState}, zeichnet ${draws ? 'ja' : 'nein'}, ${document.querySelectorAll('.start-card').length} Startkarten`;
    });
    return Promise.race([probe.catch((e) => `Fehler: ${String(e.message).split('\n')[0]}`), sleep(5000).then(() => 'antwortet nicht')]);
  };
  /** Aufräumen nach einem Fehler: Fremdes Fenster und offene Dialoge schließen */
  const recover = async () => {
    for (let i = 0; i < 3 && !inFront(); i++) {
      back();
      await sleep(1000);
    }
    if (!inFront()) sh(`am start -n ${ACTIVITY}`);
    // App oder WebView wurde beendet: neu verbinden, damit die übrigen Abschnitte noch etwas aussagen
    if (page.isClosed()) page = await attach();
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape').catch(() => {});
  };
  /** Wartet auf eine Datei, die es vorher noch nicht gab */
  const newFile = (before, what, ext = '') => until(() => files().find((f) => !before.includes(f) && f.endsWith(ext)), what);
  // Dateien des vorigen Durchlaufs: Für diese Installation sind es fremde Dateien, sie müssen unberührt bleiben
  const foreign = Object.fromEntries(files().map((f) => [f, md5(f)]));
  if (Object.keys(foreign).length) note(`im Ordner liegen ${Object.keys(foreign).length} Dateien einer früheren Installation`);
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
    shot(`${tag}start`);
  }, recover, state);

  await part('Beispielprojekt', async () => {
    await page.locator('.start-card', { hasText: L('Beispielprojekt') }).click();
    await page.locator('.project-name').waitFor();
    projectName = ((await page.locator('.project-name').textContent()) ?? '').trim();
    await page.locator('.para').first().waitFor();
    ok(`Beispielprojekt geöffnet: „${projectName}“`);
    shot(`${tag}projekt`);
    // was die WebView nicht kann, wird gar nicht erst angeboten
    await page.locator('.brand').click();
    await page.locator('.menu-item').first().waitFor();
    const items = await page.locator('.menu-item').allTextContents();
    check(!items.some((i) => i.includes(L('Drucken …')) || i.includes(L('Gemeinsamer Ordner …'))), 'Projektmenü ohne „Drucken“ und „Gemeinsamer Ordner“', items.join(' / '));
    shot(`${tag}projektmenue`);
    await page.keyboard.press('Escape');
    await page.locator('.menu').waitFor({ state: 'detached' });
    if (await page.evaluate(() => matchMedia('(max-width: 700px)').matches)) {
      await page.getByRole('button', { name: L('Dokumente und Codes'), exact: true }).click();
      await page.locator('.sidebar-drawer .doc-row').first().waitFor();
      await page.locator('.sidebar-drawer .code-row').first().waitFor();
      shot(`${tag}schublade`);
      await page.locator('.sidebar-drawer .doc-row').nth(1).click();
      await page.locator('.sidebar-drawer').waitFor({ state: 'detached' });
      ok('Handy-Layout: Dokumente und Codes in der Schublade, Dokumentwechsel schließt sie');
    } else {
      note('breiter Bildschirm: Spalten-Layout wie am Tablet');
    }
  }, recover, state);

  await part('Codieren', async () => {
    const stripes = await page.locator('.stripe').count();
    await page.locator('.para').nth(4).locator('.ptext').click({ clickCount: 3 });
    await page.locator('.quick-code .qc-item').first().waitFor();
    // ist die Bildschirmtastatur eingeschaltet (zweiter Durchlauf), geht sie jetzt auf und die Ansicht wird kleiner
    await sleep(2000);
    shot(`${tag}schnellfenster`);
    await quickCodeFits(page, 'bei markiertem Absatz');
    await page.locator('.quick-code .qc-item').first().click();
    await until(async () => (await page.locator('.stripe').count()) > stripes, 'neue Codierung erscheint');
    ok('Absatz markiert und codiert');
  }, recover, state);

  await part('Markieren mit dem Finger', async () => {
    // echte Berührung: langes Drücken markiert ein Wort, das Schnellfenster erscheint, ein Code wird angetippt
    const stripes = await page.locator('.stripe').count();
    const para = page.locator('.para').nth(6).locator('.ptext');
    await para.scrollIntoViewIfNeeded();
    const at = await screenPoint(para, 0.3, 0.5);
    sh(`input swipe ${at.x} ${at.y} ${at.x} ${at.y} 900`);
    await page.locator('.quick-code .qc-item').first().waitFor({ timeout: 15_000 });
    await sleep(800);
    shot(`${tag}finger-markiert`);
    // was die App markiert hat, steht im Kopf des Schnellfensters
    const snippet = async () => ((await page.locator('.quick-code .qc-snippet').textContent()) ?? '').replace(/^„|“$/g, '').trim();
    const marked = await snippet();
    check(marked.length > 0, `langes Drücken markiert Text („${marked}“), das Schnellfenster erscheint`);
    // Android meldet langes Drücken auch als Rechtsklick – ein zweites Menü darf deshalb nicht aufgehen
    check((await page.locator('.menu').count()) === 0, 'dabei öffnet sich kein zweites Menü über dem Schnellfenster');
    await quickCodeFits(page, 'nach langem Drücken');
    check(await page.evaluate(() => !document.activeElement?.closest('.quick-code')), 'Schnellfenster öffnet die Bildschirmtastatur nicht von selbst');
    // Die Markierung des Systems muss stehen bleiben: Nur dann lässt sie sich an den Anfassern erweitern
    const native = await page.evaluate(() => {
      const sel = getSelection();
      if (!sel || sel.isCollapsed) return null;
      const rects = sel.getRangeAt(0).getClientRects();
      const last = rects[rects.length - 1];
      return { text: String(sel), x: last.right, y: last.bottom, dpr: devicePixelRatio };
    });
    check(native?.text.trim() === marked, 'die Markierung des Systems bleibt dabei stehen (Anfasser zum Erweitern)', JSON.stringify(native));
    if (native) {
      // der rechte Anfasser hängt unter dem Ende der Markierung: ein Stück nach rechts ziehen
      const handle = toScreen(native.x + 8, native.y + 12, native.dpr);
      sh(`input swipe ${handle.x} ${handle.y} ${handle.x + Math.round(70 * native.dpr)} ${handle.y} 800`);
      await sleep(1500);
      await page.locator('.quick-code .qc-item').first().waitFor({ timeout: 15_000 });
      const wider = await snippet();
      // Hinweis statt Prüfung: Wo genau der Anfasser zu greifen ist, legt Android fest, nicht die App
      note(wider.length > marked.length ? `mit dem Anfasser erweitert auf „${wider}“` : `der Anfasser ließ sich im Probelauf nicht greifen (weiterhin „${wider}“)`);
      await sleep(600);
      shot(`${tag}finger-erweitert`);
      await quickCodeFits(page, 'nach dem Ziehen am Anfasser');
    }
    const item = await screenPoint(page.locator('.quick-code .qc-item').first(), 0.3, 0.5);
    sh(`input tap ${item.x} ${item.y}`);
    await until(async () => (await page.locator('.stripe').count()) !== stripes, 'Antippen eines Codes codiert die Stelle', 15_000);
    ok('Code per Fingertipp vergeben');
    await sleep(800);
    shot(`${tag}finger-codiert`);
  }, recover, state);

  await part('Antippen einer codierten Stelle', async () => {
    // Touch kennt keinen Rechtsklick: Antippen zeigt, was an der Stelle codiert ist
    const coded = page.locator('.doc-text .tx[class*=" s-"]').first();
    await coded.scrollIntoViewIfNeeded();
    await sleep(500);
    const at = await textPoint(coded);
    sh(`input tap ${at.x} ${at.y}`);
    await page.locator('.menu .menu-header').waitFor({ timeout: 15_000 });
    await sleep(600);
    shot(`${tag}antippen`);
    const header = await page.locator('.menu .menu-header').textContent();
    check(header === L('Codierungen an dieser Stelle'), 'Antippen einer codierten Stelle zeigt die Codierungen dort', header ?? '');
    const colors = await page.locator('.menu .menu-item.danger').first().evaluate((el) => {
      const c = getComputedStyle(el);
      return { text: c.color, bg: c.backgroundColor, label: el.textContent };
    });
    check(colors.bg !== colors.text && !!colors.label?.trim(), `„${colors.label?.trim()}“ ist lesbar (rote Schrift, keine rote Fläche)`, JSON.stringify(colors));
    check((await page.locator('.quick-code').count()) === 0, 'ein kurzes Antippen markiert nichts');
    back();
    await page.locator('.menu').waitFor({ state: 'detached', timeout: 10_000 });
    check(await inFront(), 'Zurück-Taste schließt das Menü, die App bleibt offen');
  }, recover, state);

  await part('Bildschirmtastatur', async () => {
    sh('settings put secure show_ime_with_hard_keyboard 1');
    await page.getByRole('button', { name: L('Dokumente und Codes'), exact: true }).click();
    const filter = page.locator(`.sidebar-drawer input[placeholder="${L('Codes filtern …')}"]`);
    await filter.waitFor();
    const size = () => page.evaluate(() => Math.min(innerHeight, visualViewport?.height ?? innerHeight));
    const before = await size();
    const at = await screenPoint(filter);
    sh(`input tap ${at.x} ${at.y}`);
    let shown = true;
    try {
      await until(async () => (await size()) < before - 100, 'Bildschirmtastatur erscheint', 15_000);
    } catch {
      shown = false;
    }
    if (!shown) {
      note('Bildschirmtastatur erscheint in diesem Emulator nicht – übersprungen');
      shot(`${tag}tastatur-fehlt`);
      if (await page.locator('.sidebar-drawer').count()) back();
      await page.locator('.sidebar-drawer').waitFor({ state: 'detached' });
      return;
    }
    ok(`Bildschirmtastatur: die Oberfläche weicht aus (Höhe ${before} → ${await size()} px)`);
    sh('input text Arbeit');
    await until(async () => (await filter.inputValue()) === 'Arbeit', 'Eingabe über die Tastatur kommt an');
    check(await filter.evaluate((el) => el.getBoundingClientRect().bottom <= (visualViewport?.height ?? innerHeight)), 'Eingabefeld bleibt über der Tastatur sichtbar');
    await sleep(800);
    shot(`${tag}tastatur`);
    back(); // schließt nur die Tastatur
    await until(async () => (await size()) > before - 100, 'Tastatur schließt sich');
    check((await page.locator('.sidebar-drawer').count()) === 1, 'Zurück-Taste schließt zuerst nur die Tastatur');
    await filter.fill('');
    back(); // jetzt die Schublade
    await page.locator('.sidebar-drawer').waitFor({ state: 'detached', timeout: 10_000 });
    ok('danach schließt die Zurück-Taste die Schublade');
  }, recover, state);

  await part('Speichern', async () => {
    const before = files();
    await menu(L('Als Projektdatei sichern (.qcproj)'));
    const toast = page.locator('.toast', { hasText: 'QualiCode' }).last();
    await toast.waitFor();
    const said = (await toast.textContent()) ?? '';
    exported = await newFile(before, 'Projektdatei in Dokumente/QualiCode', '.qcproj');
    ok(`Projektdatei liegt in „Dokumente/QualiCode“: ${exported}`);
    check(said.includes(exported), 'Meldung nennt Ordner und Dateinamen', said);
    shot(`${tag}gespeichert`);

    // Teilen (die Meldung bleibt nur einige Sekunden stehen): Android zeigt seine Auswahl der Apps
    await toast.locator('button.link').click();
    await until(() => /chooser|resolver/i.test(focus()), '„Teilen“-Auswahl von Android', 20_000);
    await sleep(1000);
    shot(`${tag}teilen`);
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
  }, recover, state);

  await part('Zweite Datei und Binärformat', async () => {
    // gleicher Name: nichts überschreiben, sondern eine weitere Datei
    let before = files();
    const first = md5(exported);
    await menu(L('Als Projektdatei sichern (.qcproj)'));
    const second = await newFile(before, 'zweite Projektdatei', '.qcproj');
    check(md5(exported) === first, `gleichnamige Datei wird nicht überschrieben (neu: ${second})`);
    if (!Object.keys(foreign).length) check(second === exported.replace(/\.qcproj$/, ' (2).qcproj'), 'die zweite Datei heißt „… (2)“', second);
    // Binärdatei (ZIP): prüft das stückweise Schreiben
    before = files();
    await menu(L('REFI-QDA-Export (.qdpx)'));
    const qdpx = await newFile(before, 'REFI-QDA-Datei', '.qdpx');
    await sleep(1500); // letzte Stücke abwarten
    const entries = Object.keys(unzipSync(new Uint8Array(pull(qdpx))));
    check(entries.some((e) => e.endsWith('.qde')), `REFI-QDA-Export ist ein unbeschädigtes ZIP (${entries.length} Einträge)`, entries.join(', '));
  }, recover, state);

  await part('Sicherungsdatei', async () => {
    const before = files();
    await menu(L('Sicherungen & Wiederherstellung …'));
    await page.locator('.modal').waitFor();
    check(((await page.locator('.modal').textContent()) ?? '').includes(L('Projekte liegen im Speicher der App.')), 'Sicherungsdialog erklärt den App-Speicher');
    await page.locator('.modal button', { hasText: L('Einschalten') }).click();
    const backup = await newFile(before, 'Sicherungsdatei wird angelegt');
    await page.locator('.modal button', { hasText: L('Trennen') }).waitFor();
    ok(`Sicherungsdatei eingeschaltet: „${backup}“`);
    await sleep(800);
    shot(`${tag}sicherung`);
    const box = await page.locator('.modal').boundingBox();
    const width = await page.evaluate(() => innerWidth);
    check(!!box && box.x >= 0 && box.x + box.width <= width, 'Sicherungsdialog passt auf den Bildschirm', JSON.stringify(box));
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
  }, recover, state);

  if (Object.keys(foreign).length) {
    const changed = Object.keys(foreign).filter((f) => md5(f) !== foreign[f]);
    check(changed.length === 0, 'Dateien der früheren Installation bleiben unberührt, Speichern klappt trotzdem', changed.join(', '));
  }

  await part('Datei öffnen', async () => {
    // Eine Textdatei speichern und über die Dateiauswahl von Android als Dokument zurückholen
    const before = files();
    await menu(L('Als Gliederung (TXT)'));
    const txt = await newFile(before, 'Textdatei', '.txt');
    await sleep(2500); // Android nimmt die Datei in seine Liste auf
    await page.getByRole('button', { name: L('Dokumente und Codes'), exact: true }).click();
    const docs = await page.locator('.sidebar-drawer .doc-row').count();
    await page.locator(`.sidebar-drawer button[title="${L('Dokumente importieren (DOCX, PDF, RTF, TXT, MD, HTML, VTT/SRT, Audio/Video)')}"]`).click();
    await until(() => /documentsui/i.test(focus()), 'Dateiauswahl von Android', 20_000);
    ok('Dateiauswahl von Android öffnet sich');
    await sleep(2000);
    shot(`${tag}dateiauswahl`);
    const fileRe = new RegExp(`^${escapeRe(txt)}$`);
    let picked = await tapText(fileRe, 4000);
    if (!picked) {
      note(`Datei nicht unter „Zuletzt verwendet“, auf dem Bildschirm: ${visibleTexts()}`);
      // über die Ordner: Gerät → Dokumente → QualiCode (der letzte Treffer ist der Ordner, nicht der Filter darüber)
      const model = sh('getprop ro.product.model');
      const steps = [/^(Show roots|Navigationsleiste anzeigen|Open navigation drawer)$/i, new RegExp(`^${escapeRe(model)}$`), /^(Documents|Dokumente)$/, /^QualiCode$/];
      let reached = true;
      for (const re of steps) {
        reached = await tapText(re, 6000, true);
        if (!reached) break;
        await sleep(2000);
        note(`nach ${re}: ${visibleTexts()}`);
      }
      shot(`${tag}dateiauswahl-ordner`);
      picked = reached && (await tapText(fileRe, 6000));
    }
    if (picked) {
      // bei Mehrfachauswahl verlangt die Dateiauswahl je nach Android noch eine Bestätigung
      await sleep(1500);
      if (!inFront()) await tapText(/^(Select|Open|Auswählen|Öffnen)$/i, 3000);
      await until(inFront, 'zurück in der App');
      await until(async () => (await page.locator('.doc-row').count()) > docs || (await page.locator('.sidebar-drawer').count()) === 0, 'Dokument wird importiert');
      if (!(await page.locator('.sidebar-drawer').count())) await page.getByRole('button', { name: L('Dokumente und Codes'), exact: true }).click();
      await until(async () => (await page.locator('.sidebar-drawer .doc-row').count()) > docs, 'importiertes Dokument steht in der Liste');
      ok('über die Dateiauswahl gewählte Datei wird gelesen und als Dokument importiert');
      await sleep(800);
      shot(`${tag}importiert`);
    } else {
      note('gespeicherte Datei in der Auswahl nicht gefunden – nur das Öffnen der Auswahl geprüft');
      for (let i = 0; i < 5 && !inFront(); i++) {
        back();
        await sleep(1000);
      }
      await until(inFront, 'zurück in der App');
      await sleep(1000);
      check((await page.locator('.toast.error').count()) === 0, 'Abbrechen der Dateiauswahl ist kein Fehler');
    }
    if (await page.locator('.sidebar-drawer').count()) {
      back();
      await page.locator('.sidebar-drawer').waitFor({ state: 'detached' });
    }
  }, recover, state);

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
    appPid = '';
    sh(`am force-stop ${PKG}`);
    await sleep(3000);
    sh(`am start -W -n ${ACTIVITY}`);
    page = await attach();
    await page.locator('.project-name').waitFor();
    check(((await page.locator('.project-name').textContent()) ?? '').trim() === projectName, 'Projekt ist nach einem Neustart der App wieder da');
    await page.locator('.para').first().waitFor();
    await sleep(2500); // im Emulator hinkt das Bild der Seite hinterher
    shot(`${tag}neustart`);
  }, recover, state);

  await part('Android beendet die WebView', async () => {
    // Bei knappem Speicher beendet Android den Anzeigeprozess der WebView. Die App muss das überstehen.
    const cdp = await page.context().newCDPSession(page);
    await Promise.race([cdp.send('Page.crash').catch(() => {}), sleep(3000)]);
    await sleep(4000);
    check(pidOf() === appPid && inFront(), 'App bleibt offen, wenn Android die WebView beendet', `Prozess ${appPid} → ${pidOf() || 'beendet'}, vorn: ${focus()}`);
    if (pidOf() !== appPid) throw new Error('App wurde mit der WebView beendet');
    // Ab hier nur noch über den Bildschirm: Playwright bleibt an der beendeten Seite hängen (ohne Zeitgrenze)
    await until(() => findNode(/Homeoffice/), 'Projekt erscheint wieder', 60_000);
    ok('danach ist das Projekt wieder offen');
    await sleep(2500);
    shot(`${tag}webview-neu`);
    const codebook = new RegExp(`^(${[L('Kodierregeln / Abgrenzung'), L('Ankerbeispiel(e)')].map(escapeRe).join('|')})`);
    if (findNode(codebook)) throw new Error('Codebuch ist schon offen – Antippen lässt sich so nicht prüfen');
    await tapText(new RegExp(`^${escapeRe(L('Codebuch'))}$`));
    await until(() => findNode(codebook), 'Codebuch öffnet sich nach dem Antippen');
    ok('und die App lässt sich weiter bedienen (Codebuch geöffnet)');
    shot(`${tag}webview-neu-codebuch`);
  }, undefined, state);
  appPid = '';

  check(problems.length === 0, 'keine Fehler in der Konsole der App', problems.join(' | '));
  // erst die App beenden, dann trennen: So hält keine Verbindung zur beendeten WebView das Trennen auf
  sh(`am force-stop ${PKG}`);
  await limit(device.close(), 30_000, 'Verbindung trennen').catch((e) => note(e.message));
}

// ---------- ohne Fernsteuerung: starten und über die Bedienhilfen-Sicht ansehen ----------
async function lookFlow() {
  await part('Start der Freigabefassung', async () => {
    const seen = await until(() => findNode(/nicht starten|cannot start/) || findNode(/Beispielprojekt|Sample project/), 'App zeigt ihre Oberfläche', 90_000);
    if (/nicht starten|cannot start/.test(seen.text || seen.desc)) {
      ok('veraltete WebView: Hinweisseite statt leerer Seite');
      shot('release-webview-veraltet');
      return;
    }
    ok('Startseite erscheint');
    shot('release-start');
    await tapText(/Beispielprojekt|Sample project/);
    await until(() => findNode(/Homeoffice/), 'Beispielprojekt öffnet sich', 60_000);
    ok('Beispielprojekt lässt sich öffnen');
    await sleep(1500);
    shot('release-projekt');
  });
}

async function run(apk, release) {
  console.log(`\n== ${release ? 'Freigabefassung' : 'Entwicklungsfassung'}: ${apk}`);
  if (!release) sh(`rm -rf ${DOCS}`);
  const info = install(apk);
  if (release) {
    const flags = /pkgFlags=\[([^\]]*)\]/.exec(info)?.[1] ?? '';
    check(!/DEBUGGABLE/.test(flags), 'Freigabefassung ist nicht debugfähig', flags);
    check(!/ALLOW_BACKUP/.test(flags), 'Android-Datensicherung in die Cloud ist abgeschaltet', flags);
  }
  sh(`am start -W -n ${ACTIVITY}`);
  let remote = true;
  try {
    await until(devtoolsOpen, 'Entwicklerwerkzeuge der WebView', release ? 20_000 : 90_000);
  } catch {
    remote = false;
  }
  if (release) {
    // Auf einem Entwickler-Android (userdebug/eng, so sind die Emulator-Abbilder gebaut) lässt jede WebView die
    // Fernsteuerung zu, die App kann das nicht abschalten. Auf Geräten aus dem Handel („user“) muss sie aus sein.
    const build = sh('getprop ro.build.type');
    if (build === 'user') check(!remote, 'keine Fernsteuerung möglich (WebView-Debugging aus)');
    else note(`Entwickler-Android (${build}): Fernsteuerung der WebView ist dort immer möglich${remote ? ' – die Freigabefassung läuft deshalb ganz durch' : ''}`);
  }
  if (remote) await remoteFlow(release);
  else if (release) await lookFlow();
  else throw new Error('WebView der Entwicklungsfassung ist nicht erreichbar');

  const log = saveLogcat(`logcat-${release ? 'release' : 'debug'}.txt`);
  check(!new RegExp(`FATAL EXCEPTION[\\s\\S]{0,600}${escapeRe(PKG)}`).test(log), 'kein Absturz im Geräteprotokoll');
  check(!new RegExp(`ANR in ${escapeRe(PKG)}`).test(log), 'die App hing nie (kein „ANR“ im Geräteprotokoll)');
  if (release) {
    // Die Freigabefassung darf nichts über Inhalte ins Geräteprotokoll schreiben. Einzige Zeile von Capacitor ist
    // die Startmeldung, die fällt, bevor die Einstellung gelesen ist.
    const lines = log.split('\n').filter((l) => (/\s[VDIWE]\s+Capacitor(\/\S+)?\s*:/.test(l) && !l.includes('Starting BridgeActivity')) || l.includes(':CONSOLE('));
    check(lines.length === 0, 'Freigabefassung schreibt nichts aus der App ins Geräteprotokoll', lines.slice(0, 4).map((l) => l.slice(0, 200)).join(' ‖ '));
  }
}

/**
 * Der Emulator gilt als gestartet, während Android noch hochfährt (Nutzer gesperrt, Startbildschirm lädt).
 * In dieser Zeit hängen Programme, und Eingaben gehen verloren – erst danach sagt der Probelauf etwas aus.
 */
async function waitForBoot() {
  const start = Date.now();
  const cores = Number(sh('nproc')) || 2;
  const load = () => Number(sh('cat /proc/loadavg').split(' ')[0]);
  try {
    await until(() => sh('getprop sys.boot_completed') === '1' && /RUNNING_UNLOCKED/.test(sh('dumpsys user')), 'Android entsperrt', 120_000);
    await until(() => /launcher/i.test(focus()), 'Startbildschirm erscheint', 60_000);
    await until(() => load() < cores * 2, 'Android kommt zur Ruhe', 100_000);
  } catch (e) {
    note(`${e.message} – der Probelauf beginnt trotzdem`);
  }
  note(`Emulator bereit nach ${Math.round((Date.now() - start) / 1000)} s (${cores} Kerne, Last ${load()})`);
}

fs.mkdirSync(OUT, { recursive: true });
// hängt der Lauf trotz aller Zeitgrenzen: mit Belegen abbrechen, statt bis zum Ende des Jobs zu warten
setTimeout(() => {
  console.log(`  ✗ Abbruch: Probelauf hängt seit über 25 Minuten\n    Fenster im Vordergrund: ${focus()}`);
  shot('haengt');
  process.exit(1);
}, 25 * 60_000).unref();
await waitForBoot();
for (const [apk, release] of [[debugApk, false], [releaseApk, true]]) {
  if (!apk) continue;
  try {
    await run(apk, release);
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
