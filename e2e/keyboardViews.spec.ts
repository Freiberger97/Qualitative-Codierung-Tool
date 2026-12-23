import { test, expect } from '@playwright/test';
import { openSample, collectErrors } from './helpers';

// „Alles per Tastatur“ (README) gilt auch für Dokumentliste und Auswertungen – nicht nur für Menüs und Codebaum
test('Dokumente und Auswertungen lassen sich ohne Maus öffnen', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);

  // Dokumentliste: Name ist ansteuerbar, Enter öffnet
  const docB = page.locator('.doc-row', { hasText: 'Interview B' }).getByRole('button', { name: 'Interview B' });
  await docB.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.viewer h2')).toHaveText('Interview B');

  // Gruppe ein- und ausklappen
  const group = page.locator('.group-row').getByRole('button', { name: /^Interviews Welle 1/ });
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await group.focus();
  await page.keyboard.press('Enter');
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Space');
  await expect(page.locator('.doc-row')).toHaveCount(3);

  // Matrix: mit den Pfeiltasten durch die Zellen, Enter zeigt die Segmente
  await page.locator('.view-tab', { hasText: 'Matrix' }).click();
  await page.locator('.matrix tbody .row-head').first().getByRole('button').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.matrix tbody tr').first().locator('td').first().getByRole('button')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.view-tab.active')).toContainText('Segmente');
  await expect(page.locator('.seg-card').first()).toBeVisible();

  // Segmentliste: Karte auswählen
  await page.locator('.seg-card').first().getByRole('button', { name: /Interview A, Abs/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.seg-card').first()).toHaveClass(/selected/);

  // Überschneidungen: Zelle öffnet die Stellen
  await page.locator('.view-tab', { hasText: 'Überschneidungen' }).click();
  await page.locator('.matrix.cooc tbody .row-head').first().getByRole('button').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.locator('.cooc-detail')).toBeVisible();

  // Themen: Zelle öffnet die Fallzusammenfassung
  await page.locator('.view-tab', { hasText: 'Themen' }).click();
  await page.locator('.theme-cell').first().getByRole('button').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.theme-cell.active')).toHaveCount(1);

  // Memos: Karte öffnet das Memo im Detailbereich
  await page.locator('.view-tab', { hasText: 'Memos' }).click();
  await page.getByRole('button', { name: /^Bewertung Homeoffice/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.inspector .name-field')).toHaveValue('Bewertung Homeoffice');
  expect(errors).toEqual([]);
});

test('Ansichten sind auf üblichen Bildschirmbreiten beschriftet', async ({ page }) => {
  await openSample(page);
  for (const width of [1920, 1440, 1280, 1024, 820]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(150);
    const bad = await page.locator('.view-tab').evaluateAll((tabs) =>
      tabs
        .filter((tab) => {
          const label = tab.querySelector('span')!.getBoundingClientRect();
          return label.width < 8 || label.left < 0 || label.right > innerWidth;
        })
        .map((tab) => tab.textContent),
    );
    expect(bad, `Breite ${width}`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `Breite ${width}`).toBeLessThanOrEqual(0);
  }
});
