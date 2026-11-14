import { test, expect } from '@playwright/test';
import { collectErrors, openSample } from './helpers';

test('Intercoder-Übung: Kennzahlen, Konsens und unabhängiges Codieren', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.locator('.view-tab', { hasText: 'Intercoder' }).click();
  await page.locator('button', { hasText: 'Beispiel mit zwei Codierenden öffnen' }).click();
  const seg = page.locator('.irr-card').first();
  await expect(seg).toContainText('59 %');
  await expect(seg).toContainText('0,49');
  await expect(page.locator('.irr-card').nth(1)).toContainText('0,80');
  await expect(page.locator('.irr-table tbody tr')).toHaveCount(5);

  // Konsens: eine Abweichung für die andere Person übernehmen → Übereinstimmung steigt
  await page.locator('.irr-table tbody tr', { hasText: 'Arbeitsorganisation' }).click();
  await page.locator('.irr-diffs .seg-card').first().locator('button', { hasText: 'übernehmen' }).click();
  await expect(seg).toContainText('63 %');

  // eigener Name, „Nur meine“: andere Codierungen sind im Dokument ausgeblendet
  await page.getByRole('button', { name: 'Codierende Person und Sichtbarkeit' }).click();
  await page.locator('.menu-item', { hasText: 'Namen eintragen' }).click();
  await page.locator('.modal input').fill('Mia Schulz');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Codierende Person und Sichtbarkeit' }).click();
  await page.locator('.menu-item', { hasText: 'Nur meine' }).click();
  await page.locator('.view-tab', { hasText: 'Codieren' }).click();
  await expect(page.locator('.filter-banner')).toContainText('Mia Schulz');
  await expect(page.locator('.stripe')).toHaveCount(0);
  await page.locator('.filter-banner button').click();
  await expect(page.locator('.stripe-coder').first()).toBeVisible();
  expect(errors).toEqual([]);
});
