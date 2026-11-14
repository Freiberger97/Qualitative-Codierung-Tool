import { test, expect } from '@playwright/test';
import { collectErrors, openSample } from './helpers';

test('automatische Sicherung nach einer Minute und Wiederherstellen', async ({ page }) => {
  const errors = collectErrors(page);
  await page.clock.install();
  await openSample(page);
  await page.getByRole('button', { name: 'Neuer Code' }).first().click();
  await page.keyboard.type('Code vor der Sicherung');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.locator('.code-row', { hasText: 'Code vor der Sicherung' })).toHaveCount(1);

  await page.clock.runFor(61_000); // eine Minute vergeht
  await page.locator('button.save-state').click();
  await expect(page.locator('.backup-item')).toHaveCount(1);
  await expect(page.locator('.backup-item')).toContainText('automatisch');
  await page.keyboard.press('Escape');

  // Code löschen, dann die Sicherung wiederherstellen
  await page.locator('.code-row', { hasText: 'Code vor der Sicherung' }).click();
  await page.keyboard.press('Delete');
  await expect(page.locator('.code-row', { hasText: 'Code vor der Sicherung' })).toHaveCount(0);
  await page.locator('button.save-state').click();
  await page.locator('.backup-item').last().getByTitle('Diesen Stand wiederherstellen (rückgängig machbar)').click();
  await page.locator('.modal button.primary', { hasText: 'Wiederherstellen' }).click();
  await expect(page.locator('.code-row', { hasText: 'Code vor der Sicherung' })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('Sicherungsdialog zeigt, ob der Browserspeicher dauerhaft geschützt ist', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.locator('button.save-state').click();
  const state = page.locator('.modal .persist-state');
  await expect(state).toBeVisible();
  if (await state.evaluate((el) => el.classList.contains('warn'))) {
    await state.locator('button', { hasText: 'Dauerhaften Speicher anfordern' }).click();
    await expect(page.locator('.modal .persist-state')).toBeVisible();
  } else {
    await expect(state).toContainText('dauerhaft geschützt');
  }
  expect(errors).toEqual([]);
});
