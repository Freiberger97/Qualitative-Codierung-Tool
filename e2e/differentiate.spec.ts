import { test, expect } from '@playwright/test';
import { collectErrors, newProject, typeCodes, codeTree } from './helpers';

test('Ausdifferenzieren: Segmente einer Kategorie per Klick und Ziffer auf Subcodes verteilen', async ({ page }) => {
  const errors = collectErrors(page);
  await newProject(page);
  await typeCodes(page, [
    ['Belastungen', 0],
    ['psychisch', 1],
    ['körperlich', 0],
  ]);
  await expect.poll(() => codeTree(page)).toEqual(['1:Belastungen', '2:psychisch', '2:körperlich']);
  await page.getByTitle('Dokument aus eingefügtem Text erstellen').click();
  await page.locator('.modal textarea').fill('Ich fühle mich oft allein.\nMein Rücken tut vom Sitzen weh.\nDie Kolleginnen fehlen mir.');
  await page.getByRole('button', { name: 'Erstellen', exact: true }).click();
  // alle drei Absätze zunächst grob mit der Oberkategorie codieren, den ersten gewichten
  for (let i = 0; i < 3; i++) {
    await page.locator('.para').nth(i).locator('.pnum').click();
    await page.keyboard.type('Belastungen');
    await page.keyboard.press('Enter');
    await expect(page.locator('.stripe')).toHaveCount(i + 1);
  }

  await page.locator('.view-tab', { hasText: 'Segmente' }).click();
  await page.locator('.check-row', { hasText: 'Belastungen' }).first().locator('input').check();
  await expect(page.locator('.seg-card')).toHaveCount(3);
  await page.locator('.seg-card').first().click();
  await page.locator('.inspector-body input[type=number]').fill('80');
  await page.locator('.inspector-body input[type=number]').blur();

  await page.getByRole('button', { name: 'Ausdifferenzieren' }).click();
  const banner = page.locator('.split-banner');
  await expect(banner).toContainText('3 von 3 Segmenten');
  // Ziffernlegende bleibt oberhalb der Liste sichtbar
  await expect(banner.locator('.split-legend')).toContainText('1 psychisch');
  await expect(banner.locator('.split-legend')).toContainText('2 körperlich');

  // Klick auf einen Subcode; das Gewicht bleibt erhalten
  const cards = page.locator('.seg-card');
  await cards.nth(0).locator('.split-chip', { hasText: 'psychisch' }).click();
  await expect(banner).toContainText('2 von 3 Segmenten');
  await expect(cards.nth(0).locator('.split-chip.active')).toContainText('psychisch');
  await expect(cards.nth(0)).toContainText('80');
  // Reihenfolge bleibt stehen (kein Umsortieren nach Code)
  await expect(cards.nth(0)).toContainText('Ich fühle mich oft allein.');

  // Ziffer ordnet das ausgewählte Segment zu und springt zum nächsten offenen
  await cards.nth(1).click();
  await page.keyboard.press('2');
  await expect(cards.nth(1).locator('.split-chip.active')).toContainText('körperlich');
  await expect(cards.nth(2)).toHaveClass(/selected/);

  // neuen Subcode anlegen und gleich zuordnen
  await cards.nth(2).locator('.split-chip.new').click();
  await page.locator('.modal input').fill('sozial');
  await page.keyboard.press('Enter');
  await expect(cards.nth(2).locator('.split-chip.active')).toContainText('sozial');
  // alles verteilt: eigener Hinweis mit Angebot, den Modus zu beenden
  await expect(banner).toContainText('Alle 3 Segmente sind auf Subcodes verteilt.');
  await expect(banner.getByRole('button', { name: 'Ausdifferenzieren beenden' })).toBeVisible();
  await expect.poll(() => codeTree(page)).toEqual(['1:Belastungen', '2:psychisch', '2:körperlich', '2:sozial']);

  // erneuter Klick auf den aktiven Subcode legt das Segment zurück; rückgängig machbar
  await cards.nth(2).locator('.split-chip.active').click();
  await expect(banner).toContainText('1 von 3 Segmenten');
  await page.locator('.split-banner .link', { hasText: 'Beenden' }).click();
  await expect(page.locator('.split-chips')).toHaveCount(0);
  await expect(page.locator('.seg-card')).toHaveCount(3);
  expect(errors).toEqual([]);
});
