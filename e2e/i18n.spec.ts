import { test, expect } from '@playwright/test';
import { collectErrors } from './helpers';

test('Sprache umschalten: englische Oberfläche und zurück', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await expect(page.locator('.start-card.primary')).toContainText('Neues Projekt');
  await page.locator('.lang-switch').click();
  await expect(page.locator('.start-card.primary')).toContainText('New project');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.locator('.start-card', { hasText: 'Sample project' }).click();
  await expect(page.locator('.view-tab.active')).toContainText('Code');
  await expect(page.locator('.code-panel h2')).toContainText('Code system');
  await expect(page.locator('.doc-head, .viewer').first()).toContainText('paragraphs');
  // Quick-Code auf Englisch
  await page.locator('.para').nth(1).locator('.ptext').click({ clickCount: 3 });
  await expect(page.locator('.quick-code input')).toHaveAttribute('placeholder', /Search or create a code/);
  await page.keyboard.press('Escape');
  // zurück auf Deutsch über das Projektmenü
  await page.locator('.brand').click();
  await page.locator('.menu-item', { hasText: 'Deutsch (Sprache wechseln)' }).click();
  await expect(page.locator('.code-panel h2')).toContainText('Codesystem');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  expect(errors).toEqual([]);
});
