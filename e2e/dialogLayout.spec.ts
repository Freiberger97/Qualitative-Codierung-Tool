import { test, expect } from '@playwright/test';
import { openSample } from './helpers';

test('Startseite: alle Einstiege stehen in einer Reihe', async ({ page }) => {
  await page.goto('/');
  await page.locator('.start-card').first().waitFor();
  const tops = await page.locator('.start-card').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
});

test('KI-Einstellungen: Auswahlpunkte stehen direkt vor ihrer Beschriftung', async ({ page }) => {
  await openSample(page);
  await page.locator('.brand').click();
  await page.locator('.menu-item', { hasText: 'KI-Assistenz' }).click();
  const widths = await page.locator('.ai-provider input[type=radio]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
  expect(widths).toHaveLength(2);
  for (const w of widths) expect(w).toBeLessThan(30);
});
