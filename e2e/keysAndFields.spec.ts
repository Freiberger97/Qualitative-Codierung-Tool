import { test, expect } from '@playwright/test';
import { codeTree, collectErrors, newProject, openSample, typeCodes } from './helpers';

test('Esc im Namensfeld des Detailbereichs verwirft die Änderung', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.locator('.code-row', { hasText: 'Arbeitsorganisation' }).first().click();
  const name = page.locator('.inspector .name-field');
  await expect(name).toHaveValue('Arbeitsorganisation');
  await name.click();
  await name.fill('Vertippt');
  await name.press('Escape');
  await expect(page.locator('.code-row .code-name', { hasText: /^Arbeitsorganisation$/ })).toHaveCount(1);
  await expect(page.locator('.code-row .code-name', { hasText: /^Vertippt$/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Alt+N beim Schreiben eines Memos stiehlt nicht den Fokus', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  // Dokument auswählen → Detailbereich zeigt das Dokument-Memo, Ansicht bleibt „Dokument“
  await page.locator('.doc-row', { hasText: 'Interview B' }).click();
  const memo = page.locator('.inspector textarea').first();
  await memo.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Notiz');
  // auf macOS ist ⌥N die Tottaste für ~ / ñ / ã – hier dieselbe Tastenkombination
  await page.keyboard.press('Alt+KeyN');
  await page.keyboard.type('x');
  await expect(page.locator('.quick-code')).toHaveCount(0);
  await expect(memo).toBeFocused();
  expect(errors).toEqual([]);
});

test('Variablentabelle – getippter Wert bleibt beim Schließen per Klick daneben erhalten', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.locator('.brand').click();
  await page.locator('.menu-item', { hasText: 'Dokumentvariablen (Tabelle)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dokumentvariablen' });
  const cell = dialog.locator('input[data-row="0"][data-col="0"]');
  await cell.fill('99');
  // Klick auf den abgedunkelten Hintergrund schließt den Dialog
  await page.mouse.click(8, 450);
  await expect(dialog).toHaveCount(0);
  // wieder öffnen: der Wert muss gespeichert sein
  await page.locator('.brand').click();
  await page.locator('.menu-item', { hasText: 'Dokumentvariablen (Tabelle)' }).click();
  await expect(page.getByRole('dialog', { name: 'Dokumentvariablen' }).locator('input[data-row="0"][data-col="0"]')).toHaveValue('99');
  expect(errors).toEqual([]);
});

test('Schnellcodier-Fenster – Codename, der mit einer Ziffer beginnt, lässt sich suchen', async ({ page }) => {
  const errors = collectErrors(page);
  await newProject(page);
  await typeCodes(page, [
    ['Arbeit', 0],
    ['Familie', 0],
    ['2020 Pandemie', 0],
  ]);
  await page.getByTitle('Dokument aus eingefügtem Text erstellen').click();
  await page.locator('.modal textarea').fill('Seit Corona arbeite ich nur noch zu Hause.\nZweite Zeile.');
  await page.getByRole('button', { name: 'Erstellen', exact: true }).click();
  await page.locator('.para').nth(0).locator('.pnum').click();
  await expect(page.locator('.quick-code')).toBeVisible();
  await page.keyboard.type('2020');
  await page.keyboard.press('Enter');
  // Erwartet: codiert mit „2020 Pandemie“, nicht mit dem zweiten Vorschlag
  await expect(page.locator('.stripe-label')).toHaveCount(1);
  await expect(page.locator('.stripe-label')).toHaveText(/2020 Pandemie/);
  expect(errors).toEqual([]);
});

test('Absatznummer markiert ohne Sprecherkennung; Entf entfernt die ausgewählte Codierung', async ({ page }) => {
  const errors = collectErrors(page);
  await newProject(page);
  await page.getByTitle('Dokument aus eingefügtem Text erstellen').click();
  await page.locator('.modal textarea').fill('I: Wie geht es?\nB: Gut, danke. #00:00:05-0#\nB: Wirklich.');
  await page.getByRole('button', { name: 'Erstellen', exact: true }).click();
  await expect(page.locator('.para')).toHaveCount(3);

  await page.locator('.para').nth(1).locator('.pnum').click();
  await expect(page.locator('.quick-code')).toBeVisible();
  await page.keyboard.type('Befinden');
  await page.keyboard.press('Enter');
  await expect(page.locator('.stripe')).toHaveCount(1);
  // codiert ist der Beitrag selbst – nicht „B:“ und nicht die Zeitmarke
  await expect(page.locator('.para .tx.coded')).toHaveText(['Gut, danke.']);

  // Codierstreifen anklicken, Entf drücken → Codierung weg, Rückgängig nennt den Schritt
  await page.locator('.stripe').first().click();
  await page.keyboard.press('Delete');
  await expect(page.locator('.stripe')).toHaveCount(0);
  const undoBtn = page.locator('.toast button.link', { hasText: 'Rückgängig' });
  await expect(undoBtn).toHaveAttribute('title', 'Rückgängig machen: Codierung „Befinden“ entfernt');
  await undoBtn.click();
  await expect(page.locator('.stripe')).toHaveCount(1);

  // im Codebaum gilt Entf weiterhin dem Code (mit Rückfrage), nicht der ausgewählten Codierung
  await page.locator('.stripe').first().click();
  await page.locator('.code-row', { hasText: 'Befinden' }).click();
  await page.keyboard.press('Delete');
  await expect(page.locator('.modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.stripe')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('Entf entfernt keine Codierung, die in der aktuellen Ansicht nicht zu sehen ist', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  const stripes = page.locator('.stripe');
  await expect(stripes.first()).toBeVisible();
  const before = await stripes.count();
  await stripes.first().click();

  // in der Matrix ist die ausgewählte Codierung nicht zu sehen: Entf bewirkt nichts
  await page.locator('.view-tab', { hasText: 'Matrix' }).click();
  await expect(page.locator('table.matrix')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(page.locator('.toast', { hasText: 'Codierung entfernt' })).toHaveCount(0);

  // zurück im Dokument wirkt Entf wieder
  await page.locator('.view-tab', { hasText: 'Codieren' }).click();
  await expect(stripes).toHaveCount(before);
  await stripes.first().click();
  await page.keyboard.press('Delete');
  await expect(stripes).toHaveCount(before - 1);
  await expect(page.locator('.toast', { hasText: 'Codierung entfernt' })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('Alt+→ / Alt+← rückt Codes im Baum ein und aus (ohne Umschalt, das unter Windows die Belegung wechselt)', async ({ page }) => {
  const errors = collectErrors(page);
  await newProject(page);
  await typeCodes(page, [
    ['Arbeit', 0],
    ['Familie', 0],
  ]);
  await expect.poll(() => codeTree(page)).toEqual(['1:Arbeit', '1:Familie']);
  await page.locator('.code-row', { hasText: 'Familie' }).click();
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(() => codeTree(page)).toEqual(['1:Arbeit', '2:Familie']);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(() => codeTree(page)).toEqual(['1:Arbeit', '1:Familie']);
  // die bisherige Belegung geht weiterhin
  await page.keyboard.press('Alt+Shift+ArrowRight');
  await expect.poll(() => codeTree(page)).toEqual(['1:Arbeit', '2:Familie']);
  // Menü und Tastenübersicht nennen die neue Taste
  await page.locator('.code-row', { hasText: 'Familie' }).click({ button: 'right' });
  await expect(page.locator('.menu-item', { hasText: 'Ausrücken' })).toContainText('Alt+←');
  expect(errors).toEqual([]);
});
