import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { collectErrors } from './helpers';

/** Langes Transkript (3000 Absätze, ~120 000 Wörter, 2000 Codierungen) als Projektdatei */
function bigProject(file: string) {
  const words = 'Arbeit Homeoffice Team Familie Zeit Kollegen Struktur Pause Bildschirm Termin Abend Morgen Kontakt Vertrauen Führung Ruhe Stress Freiheit Laptop Küche'.split(' ');
  let seed = 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const paras: string[] = [];
  for (let i = 0; i < 3000; i++) {
    const w: string[] = [];
    for (let j = 0, n = 25 + Math.floor(rnd() * 30); j < n; j++) w.push(words[Math.floor(rnd() * words.length)].toLowerCase());
    paras.push(`${i % 2 ? 'B' : 'I'}: ${w.join(' ')}.`);
  }
  const text = paras.join('\n');
  const starts: number[] = [];
  let pos = 0;
  for (const p of paras) {
    starts.push(pos);
    pos += p.length + 1;
  }
  const now = new Date().toISOString();
  const codes: Record<string, unknown> = {};
  for (let i = 0; i < 30; i++)
    codes[`c${i}`] = { id: `c${i}`, name: `Code ${i}`, parentId: i < 6 ? null : `c${i % 6}`, order: i, color: '#457b9d', description: '', anchorExamples: '', codingRules: '', memo: '', createdAt: now, updatedAt: now };
  const segments: Record<string, unknown> = {};
  for (let i = 0; i < 2000; i++) {
    const pi = Math.floor(rnd() * 3000);
    const s = starts[pi] + 3;
    segments[`s${i}`] = { id: `s${i}`, documentId: 'd1', codeId: `c${Math.floor(rnd() * 30)}`, start: s, end: Math.min(starts[pi] + paras[pi].length, s + 20 + Math.floor(rnd() * 120)), comment: '', createdAt: now };
  }
  const project = { schemaVersion: 2, id: 'perf', name: 'Leistungstest', memo: '', author: '', createdAt: now, updatedAt: now, codes, documents: { d1: { id: 'd1', name: 'Langes Transkript', text, groupId: null, order: 0, memo: '', variables: {}, createdAt: now, updatedAt: now } }, documentGroups: {}, segments, variableNames: [], coders: {}, summaries: {}, logbook: {}, changelog: {} };
  fs.writeFileSync(file, JSON.stringify({ format: 'qualicode-project', version: 1, exportedAt: now, project }));
}

test('Langes Dokument: Öffnen und Codieren bleiben schnell', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const file = path.resolve('test-results', 'langes-transkript.qcproj');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  bigProject(file);
  await page.goto('/');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.start-card', { hasText: 'Datei öffnen' }).click()]);
  let t = Date.now();
  await chooser.setFiles(file);
  await page.locator('.para').nth(2999).waitFor({ state: 'attached', timeout: 60_000 });
  await page.locator('.stripe').first().waitFor({ timeout: 60_000 });
  const openMs = Date.now() - t;
  // vorher (quadratischer Aufwand): ~20 s im Entwicklungsserver; jetzt ~4 s
  expect(openMs).toBeLessThan(12_000);
  await page.waitForTimeout(1000);
  await page.locator('.para').nth(10).locator('.pnum').click();
  const before = await page.locator('.stripe').count();
  t = Date.now();
  await page.locator('.code-row', { hasText: 'Code 1' }).first().click();
  await expect(page.locator('.stripe')).toHaveCount(before + 1);
  const codeMs = Date.now() - t;
  // vorher ~5,5 s je Codierung; jetzt ~0,5 s (Entwicklungsserver)
  expect(codeMs).toBeLessThan(2500);
  console.log(`Langes Dokument: Öffnen ${openMs} ms, Codieren ${codeMs} ms`);
  expect(errors).toEqual([]);
});
