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

test('Sprecher: erkennen, Interviewer-Beiträge ausblenden und Beiträge autocodieren', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  // Textsuche ohne Interviewer-Beiträge
  await page.locator('.view-tab', { hasText: 'Suche' }).click();
  await page.locator('input[aria-label="Suchbegriff"]').fill('Sie');
  await page.keyboard.press('Enter');
  const count = async () => Number((await page.locator('.view-toolbar.sub strong').first().textContent()) ?? 0);
  await expect.poll(count).toBeGreaterThan(0);
  const all = await count();
  await page.locator('label', { hasText: 'ohne Interviewer-Beiträge' }).locator('input').check();
  await expect.poll(count).toBeLessThan(all);

  await page.locator('.brand').click();
  await page.locator('.menu-item', { hasText: 'Sprecher' }).click();
  const rows = page.locator('.speaker-table tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'I:' }).locator('select')).toHaveValue('i');
  await rows.filter({ hasText: 'B:' }).locator('button', { hasText: 'neuer Code' }).click();
  await expect(page.locator('.toast').first()).toContainText('Beiträge von „B“ codiert');
  await page.locator('label', { hasText: 'abblenden' }).locator('input').check();
  await page.keyboard.press('Escape');
  await expect(page.locator('.code-row', { hasText: 'Sprecher B' })).toBeVisible();
  await page.locator('.view-tab', { hasText: 'Codieren' }).click();
  await expect(page.locator('.viewer-content.dim-interviewer .para.interviewer').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('Änderungsverlauf zeigt, wer wann was geändert hat', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.evaluate(() => localStorage.setItem('qualicode:participant', JSON.stringify({ id: 'anna-1234', name: 'Anna' })));
  await page.locator('.code-row', { hasText: 'Isolation' }).click();
  await page.keyboard.press('F2');
  await page.keyboard.type('Einsamkeit');
  await page.keyboard.press('Enter');
  await page.locator('.brand').click();
  await page.locator('.menu-item', { hasText: 'Änderungsverlauf' }).click();
  const item = page.locator('.changelog-item').first();
  await expect(item).toContainText('Anna');
  await expect(item).toContainText('Einsamkeit');
  expect(errors).toEqual([]);
});
