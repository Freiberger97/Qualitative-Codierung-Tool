/**
 * Erzeugt die PNG-Symbole der installierbaren App (PWA) und der Android-App aus public/favicon.svg.
 * Aufruf: node scripts/make-icons.cjs   (nutzt den Chromium von Playwright)
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const svg = fs.readFileSync(path.join(root, 'public', 'favicon.svg'), 'utf8');
const inner = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const glyph = inner.replace(/<rect width="32" height="32" rx="7" fill="#3d5a80"\/>/, '');
// „maskable“: vollflächiger Hintergrund, Motiv in der sicheren Zone (80 %)
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#3d5a80"/><g transform="translate(5.6 5.6) scale(0.65)">${glyph}</g></svg>`;
// Apple: ohne eigene Rundung (iOS rundet selbst), etwas Rand
const apple = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#3d5a80"/><g transform="translate(3.2 3.2) scale(0.8)">${glyph}</g></svg>`;

const icons = path.join(root, 'public', 'icons');
const out = [
  [path.join(icons, 'icon-192.png'), svg, 192],
  [path.join(icons, 'icon-512.png'), svg, 512],
  [path.join(icons, 'maskable-512.png'), maskable, 512],
  [path.join(icons, 'apple-touch-icon.png'), apple, 180],
];

// Android: „adaptives“ Symbol – Motiv (transparent) über einer Farbfläche, die das Gerät zuschneidet.
// Die Fläche ist 108 dp groß, sicher sichtbar ist nur der innere Kreis (66 dp): Motiv auf die Hälfte.
const centered = (scale, content) => `<g transform="translate(${16 - 16 * scale} ${16 - 16 * scale}) scale(${scale})">${content}</g>`;
const box = (content) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${content}</svg>`;
const foreground = box(centered(0.89, glyph));
// einfarbige Fassung für „thematische Symbole“ (Android 13+): nur die Form zählt
const monochrome = box(centered(0.89, glyph.replace(/fill="#[0-9a-f]+"/gi, 'fill="#ffffff"')));
// Android 7 kennt keine adaptiven Symbole: fertige Bilder (abgerundet bzw. rund)
const round = box(`<circle cx="16" cy="16" r="16" fill="#3d5a80"/>${centered(0.78, glyph)}`);
const res = path.join(root, 'android', 'app', 'src', 'main', 'res');
if (fs.existsSync(res)) {
  for (const [density, factor] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
    const dir = path.join(res, `mipmap-${density}`);
    out.push([path.join(dir, 'ic_launcher_foreground.png'), foreground, 108 * factor]);
    out.push([path.join(dir, 'ic_launcher_monochrome.png'), monochrome, 108 * factor]);
    out.push([path.join(dir, 'ic_launcher.png'), svg, 48 * factor]);
    out.push([path.join(dir, 'ic_launcher_round.png'), round, 48 * factor]);
  }
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const [file, source, size] of out) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<html><body style="margin:0;background:transparent">${source.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`,
    );
    await page.screenshot({ path: file, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    console.log('geschrieben:', path.relative(root, file));
  }
  await browser.close();
})();
