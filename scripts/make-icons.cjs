/**
 * Erzeugt die PNG-Symbole der installierbaren App (PWA) aus public/favicon.svg.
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

const out = [
  ['icon-192.png', svg, 192],
  ['icon-512.png', svg, 512],
  ['maskable-512.png', maskable, 512],
  ['apple-touch-icon.png', apple, 180],
];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const [name, source, size] of out) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<html><body style="margin:0;background:transparent">${source.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`,
    );
    await page.screenshot({ path: path.join(root, 'public', 'icons', name), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    console.log('geschrieben:', name);
  }
  await browser.close();
})();
