import { test, expect } from '@playwright/test';
import { collectErrors, openSample } from './helpers';

test('alle Ansichten laden ohne Fehler', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  for (const [tab, check] of [
    ['Codebuch', '.codebook-table'],
    ['Matrix', 'table.matrix'],
    ['Überschneidungen', 'table.matrix'],
    ['Landkarte', 'svg.code-map'],
    ['Memos', '.memo-list'],
    ['Intercoder', '.irr-empty'],
  ] as const) {
    await page.locator('.view-tab', { hasText: tab }).click();
    await expect(page.locator(check).first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('Segmentliste und Textsuche mit Autocodierung', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.locator('.view-tab', { hasText: 'Segmente' }).click();
  await page.locator('.check-row', { hasText: 'Belastungen' }).first().locator('input').check();
  await expect(page.locator('.seg-card').first()).toBeVisible();

  await page.locator('.view-tab', { hasText: 'Suche' }).click();
  await page.locator('input[aria-label="Suchbegriff"]').fill('Kolleg* OR Team');
  await page.keyboard.press('Enter');
  await expect(page.locator('.hit').first()).toBeVisible();
  // Treffer öffnet die Stelle markiert zum Codieren
  await page.locator('.hit-body').first().click();
  await expect(page.locator('.quick-code')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Codierleitfaden: Definition bearbeiten erscheint im Detailbereich', async ({ page }) => {
  await openSample(page);
  await page.locator('.view-tab', { hasText: 'Codebuch' }).click();
  const cell = page.locator('.cb-row', { hasText: 'Isolation' }).locator('.cb-cell.description textarea');
  await cell.fill('Neue Definition für Isolation');
  await cell.blur();
  await page.locator('.cb-row', { hasText: 'Isolation' }).locator('.cb-name').click();
  await expect(page.locator('.inspector .field textarea').first()).toHaveValue('Neue Definition für Isolation');
});
