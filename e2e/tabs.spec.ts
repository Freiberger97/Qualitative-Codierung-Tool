import { test, expect } from '@playwright/test';
import { collectErrors, openSample } from './helpers';

test('ein Projekt ist nur in einem Tab geöffnet; ein zweiter Tab kann es übernehmen', async ({ context, page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.getByRole('button', { name: 'Neuer Code' }).first().click();
  await page.keyboard.type('Code aus Tab 1');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.locator('.code-row', { hasText: 'Code aus Tab 1' })).toHaveCount(1);

  // zweiter Tab: öffnet das zuletzt bearbeitete Projekt NICHT von selbst ein zweites Mal
  const tab2 = await context.newPage();
  const errors2 = collectErrors(tab2);
  await tab2.goto('/');
  await expect(tab2.locator('.start-list .project-row')).toHaveCount(1);
  await expect(tab2.locator('.project-name')).toHaveCount(0);

  // dort bewusst öffnen → Hinweis; Abbrechen lässt alles, wie es ist
  await tab2.locator('.start-list .project-row').click();
  await expect(tab2.locator('.modal')).toContainText('in einem anderen Tab');
  await tab2.locator('.modal-footer button', { hasText: 'Abbrechen' }).click();
  await expect(tab2.locator('.project-name')).toHaveCount(0);
  await expect(page.locator('.project-name')).toHaveText(/Beispiel/);

  // übernehmen: Tab 1 speichert und schließt, Tab 2 arbeitet mit dem gespeicherten Stand weiter
  await tab2.locator('.start-list .project-row').click();
  await tab2.locator('.modal button.primary', { hasText: 'Hier weiterarbeiten' }).click();
  await expect(tab2.locator('.project-name')).toHaveText(/Beispiel/);
  await expect(tab2.locator('.code-row', { hasText: 'Code aus Tab 1' })).toHaveCount(1);
  await expect(page.locator('.project-name')).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText('in einem anderen Tab');

  // Tab 1 kann es zurückholen – mit dem, was inzwischen in Tab 2 entstanden ist
  await tab2.getByRole('button', { name: 'Neuer Code' }).first().click();
  await tab2.keyboard.type('Code aus Tab 2');
  await tab2.keyboard.press('Enter');
  await tab2.keyboard.press('Enter');
  await expect(tab2.locator('.code-row', { hasText: 'Code aus Tab 2' })).toHaveCount(1);
  await page.locator('.start-list .project-row').click();
  await page.locator('.modal button.primary', { hasText: 'Hier weiterarbeiten' }).click();
  await expect(page.locator('.code-row', { hasText: 'Code aus Tab 2' })).toHaveCount(1);
  await expect(page.locator('.code-row', { hasText: 'Code aus Tab 1' })).toHaveCount(1);
  await expect(tab2.locator('.project-name')).toHaveCount(0);
  expect(errors).toEqual([]);
  expect(errors2).toEqual([]);
});
