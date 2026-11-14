import { test, expect } from '@playwright/test';
import { collectErrors, openSample } from './helpers';

test('Anonymisieren: Ersetzungsliste anwenden, Codierungen bleiben an ihrer Stelle', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  const stripesBefore = await page.locator('.stripe').count();
  await page.locator('.brand').click();
  await page.locator('.menu-item', { hasText: 'Anonymisieren' }).click();
  const rows = page.locator('.anon-table tbody tr');
  await rows.nth(0).locator('input[aria-label="Original"]').fill('Projektmanagerin');
  await rows.nth(0).locator('input[aria-label="Pseudonym"]').fill('[Beruf]');
  await page.locator('.anon-tools button', { hasText: 'Zeile' }).click();
  await rows.nth(1).locator('input[aria-label="Original"]').fill('Kinder');
  await expect(page.locator('.modal .form-error')).toContainText('Pseudonym');
  await rows.nth(1).locator('input[aria-label="Pseudonym"]').fill('[Angehörige]');
  await expect(rows.nth(0).locator('td.num')).toHaveText('1');
  await expect(page.locator('.modal-footer')).toContainText('Stellen in');
  await page.locator('.modal-footer button', { hasText: 'Ersetzen' }).click();
  await page.locator('.modal button.danger', { hasText: 'Ersetzen' }).last().click();
  await expect(page.locator('.para').first()).toContainText('[Beruf]');
  await expect(page.locator('.doc-text')).not.toContainText('Kinder');
  await expect(page.locator('.stripe')).toHaveCount(stripesBefore);
  // die Codierung „Familie & Haushalt“ umfasst jetzt das Pseudonym
  await page.locator('.stripe-label', { hasText: 'Familie & Haushalt' }).nth(1).click();
  await expect(page.locator('.inspector .seg-quote')).toContainText('[Angehörige]');
  // rückgängig
  await page.locator('.code-tree').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('.para').first()).toContainText('Projektmanagerin');
  expect(errors).toEqual([]);
});
