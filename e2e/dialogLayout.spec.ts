import { test, expect } from '@playwright/test';

test('Startseite: alle Einstiege stehen in einer Reihe', async ({ page }) => {
  await page.goto('/');
  await page.locator('.start-card').first().waitFor();
  const tops = await page.locator('.start-card').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
});
