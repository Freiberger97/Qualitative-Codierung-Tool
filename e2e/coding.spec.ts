import { test, expect } from '@playwright/test';
import { collectErrors, newProject, codeTree, typeCodes, openSample } from './helpers';

test('Codesystem per Tastatur anlegen, Text einfügen und codieren', async ({ page }) => {
  const errors = collectErrors(page);
  await newProject(page);
  await typeCodes(page, [
    ['Arbeit', 0],
    ['Arbeitszeit', 1],
    ['Arbeitsort', 0],
    ['Homeoffice', 1],
    ['Familie', -2],
  ]);
  await expect.poll(() => codeTree(page)).toEqual(['1:Arbeit', '2:Arbeitszeit', '2:Arbeitsort', '3:Homeoffice', '1:Familie']);

  await page.getByTitle('Dokument aus eingefügtem Text erstellen').click();
  await page.locator('.modal textarea').fill('Erste Zeile über Arbeitszeit.\nZweite Zeile: Ich arbeite gern im Homeoffice.\nDritte Zeile.');
  await page.getByRole('button', { name: 'Erstellen', exact: true }).click();
  await expect(page.locator('.para')).toHaveCount(3);

  // Markieren → Schnellfenster → Code tippen → Enter
  await page.locator('.para').nth(1).locator('.ptext').click({ clickCount: 3 });
  await expect(page.locator('.quick-code')).toBeVisible();
  await page.keyboard.type('Homeo');
  await page.keyboard.press('Enter');
  await expect(page.locator('.stripe')).toHaveCount(1);
  await expect(page.locator('.stripe-label')).toHaveText(/Homeoffice/);

  // Markieren → Code im Baum anklicken
  await page.locator('.para').nth(0).locator('.ptext').click({ clickCount: 3 });
  await page.locator('.code-row', { hasText: 'Arbeitszeit' }).click();
  await expect(page.locator('.stripe')).toHaveCount(2);

  // Rückgängig
  await page.locator('.code-tree').focus();
  await page.keyboard.press('Control+z');
  await expect(page.locator('.stripe')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('Codes per Drag & Drop umsortieren, zusammenführen und löschen', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.getByRole('button', { name: 'Weitere Optionen' }).click();
  await page.locator('.menu-item', { hasText: 'Nur Hauptkategorien' }).click();
  await page.dragAndDrop('.code-row:has-text("Bewertung Homeoffice")', '.code-row:has-text("Arbeitsorganisation")', { targetPosition: { x: 100, y: 3 } });
  await expect.poll(async () => (await codeTree(page))[0]).toBe('1:Bewertung Homeoffice');

  // Zusammenführen über das Kontextmenü
  await page.getByRole('button', { name: 'Weitere Optionen' }).click();
  await page.locator('.menu-item', { hasText: 'Alle aufklappen' }).click();
  await page.locator('.code-row:has-text("negativ")').click({ button: 'right' });
  await page.locator('.menu-item', { hasText: 'Zusammenführen mit' }).click();
  await page.keyboard.type('ambivalent');
  await page.keyboard.press('Enter');
  await expect(page.locator('.code-row .code-name', { hasText: /^negativ$/ })).toHaveCount(0);

  // Löschen mit Rückfrage: Subcodes behalten
  await page.locator('.code-row:has-text("Führung & Vertrauen")').click();
  await page.keyboard.press('Delete');
  await page.locator('.choice', { hasText: 'Nur diesen Code löschen' }).click();
  await expect.poll(async () => (await codeTree(page)).filter((x) => /Vertrauensbasierte|Kontrolle/.test(x))).toEqual([
    '2:Vertrauensbasierte Führung',
    '2:Kontrolle / Misstrauen',
  ]);
  expect(errors).toEqual([]);
});

test('Gliederung einfügen legt eine Hierarchie an', async ({ page }) => {
  await openSample(page);
  await page.locator('.code-row:has-text("Belastungen")').first().click();
  await page.getByRole('button', { name: 'Gliederung einfügen' }).first().click();
  await page.locator('.modal textarea').fill('Psychisch :: Stress, Erschöpfung\n  Stress\n  Erschöpfung\nKörperlich');
  await page.locator('.modal select').selectOption({ index: 1 });
  await page.locator('.modal button.primary').click();
  await expect.poll(async () => (await codeTree(page)).filter((x) => /Psychisch|Stress$|Erschöpfung|Körperlich/.test(x))).toEqual([
    '2:Psychisch',
    '3:Stress',
    '3:Erschöpfung',
    '2:Körperlich',
  ]);
});
