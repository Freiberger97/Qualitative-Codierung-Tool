import { test, expect } from '@playwright/test';
import { collectErrors, openSample } from './helpers';

test('Kontextmenü im Text unterscheidet gleiche Codes verschiedener Personen', async ({ page }) => {
  const errors = collectErrors(page);
  // Intercoder-Übung: zwei Personen haben dieselben Interviews codiert
  await openSample(page);
  await page.locator('.view-tab', { hasText: 'Intercoder' }).click();
  await page.locator('button', { hasText: 'Beispiel mit zwei Codierenden öffnen' }).click();
  await expect(page.locator('.irr-card').first()).toBeVisible();
  await page.locator('.view-tab', { hasText: 'Codieren' }).click();
  await page.locator('.doc-row', { hasText: 'Interview A' }).click();
  // eine Stelle, die beide mit demselben Code codiert haben
  const spans = page.locator('.doc-text .tx.coded');
  const n = await spans.count();
  let found = false;
  for (let i = 0; i < n && !found; i++) {
    await spans.nth(i).click({ button: 'right' });
    const removes = (await page.locator('.menu .menu-item').allTextContents()).filter((l) => l.includes('entfernen'));
    const codes = removes.map((l) => l.replace(/\s*\([^)]*\)/, ''));
    if (new Set(codes).size < codes.length) {
      found = true;
      // gleicher Code zweimal: die Einträge nennen die Person und sind damit unterscheidbar
      expect(new Set(removes).size).toBe(removes.length);
      expect(removes.every((l) => /\(.+\)/.test(l))).toBe(true);
    }
    await page.keyboard.press('Escape');
  }
  expect(found).toBe(true);
  expect(errors).toEqual([]);
});
