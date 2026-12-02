import { test, expect } from '@playwright/test';
import { collectErrors, openSample, codeTree } from './helpers';

test('Codefilter + Strg+A + Entf löscht nur die gefundenen Codes, nicht ausgeblendete Geschwister', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  const all = await codeTree(page);
  expect(all.some((x) => x.endsWith(':Isolation'))).toBe(true);
  // Codes zu „Bewegung“ suchen: angezeigt werden die beiden Treffer und (als Kontext) ihre Hauptkategorien
  await page.getByPlaceholder('Codes filtern …').fill('Bewegung');
  await expect(page.locator('.code-row')).toHaveCount(4);
  await page.locator('.code-row', { hasText: 'Bewegungsmangel' }).click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const title = await dialog.locator('h2').textContent();
  const message = await dialog.locator('.modal-body').textContent();
  expect(title).toContain('2 Codes löschen?');
  expect(message).toContain('2 Codes');
  await dialog.getByRole('button', { name: 'Löschen' }).click();
  await page.getByPlaceholder('Codes filtern …').fill('');
  // Erwartet: nur die sichtbaren Treffer sind weg; nicht sichtbare Codes wie „Isolation“ oder „Routinen & Rituale“ bleiben
  const after = await codeTree(page);
  expect(after.some((x) => x.endsWith(':Isolation'))).toBe(true);
  expect(after.some((x) => x.endsWith(':Routinen & Rituale'))).toBe(true);
  expect(errors).toEqual([]);
});
