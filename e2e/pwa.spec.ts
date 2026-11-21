import { test, expect } from '@playwright/test';
import path from 'node:path';
import { collectErrors } from './helpers';

const PREVIEW = 'http://localhost:4173/';

test('Produktionsversion ist installierbar und funktioniert offline', async ({ context, page }) => {
  const errors = collectErrors(page);
  await page.goto(PREVIEW);

  // Manifest mit Symbolen und Dateizuordnung
  const manifest = await page.evaluate(async () => {
    const href = document.querySelector('link[rel="manifest"]')!.getAttribute('href')!;
    return (await fetch(href)).json();
  });
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
  expect(manifest.file_handlers[0].accept['application/x-qualicode-project']).toEqual(['.qcproj']);
  for (const icon of manifest.icons) expect((await page.request.get(new URL(icon.src, PREVIEW).href)).ok()).toBe(true);

  // Das Claude-SDK (nur mit Netz nutzbar) wird nicht vorgehalten
  const sw = await (await page.request.get(new URL('sw.js', PREVIEW).href)).text();
  expect(sw).not.toContain('anthropic-sdk');
  expect(sw).toContain('pdf.worker');

  // Service Worker speichert alles vorab und meldet die Offline-Bereitschaft
  await expect(page.locator('.toast')).toContainText('ohne Internetverbindung', { timeout: 30_000 });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  // Ohne Netz: App startet, Beispielprojekt öffnen, nachgeladene Ansichten funktionieren
  await context.setOffline(true);
  await page.reload();
  await page.locator('.start-card', { hasText: 'Beispielprojekt' }).click();
  await expect(page.locator('.project-name')).toHaveText(/Beispiel/);
  await page.locator('.view-tab', { hasText: 'Intercoder' }).click();
  await expect(page.locator('.irr-empty, .irr-card').first()).toBeVisible();
  await page.locator('.view-tab', { hasText: 'Codebuch' }).click();
  await expect(page.locator('.cb-row').first()).toBeVisible();

  // Die SQLite-Laufzeit (Taguette) liegt ebenfalls im Zwischenspeicher
  const wasmCached = await page.evaluate(async () => {
    for (const name of await caches.keys()) {
      const keys = await (await caches.open(name)).keys();
      if (keys.some((r) => r.url.endsWith('.wasm'))) return true;
    }
    return false;
  });
  expect(wasmCached).toBe(true);

  // PDF-Import (pdf.js samt Worker) funktioniert ebenfalls ohne Netz
  await page.locator('.view-tab', { hasText: 'Codieren' }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTitle(/^Dokumente importieren/).click()]);
  await chooser.setFiles(path.resolve('tests', 'fixtures', 'interview_f.pdf'));
  await expect(page.locator('.doc-row', { hasText: 'interview_f' })).toBeVisible();
  await expect(page.locator('.para')).toHaveCount(9);
  await context.setOffline(false);
  expect(errors).toEqual([]);
});
