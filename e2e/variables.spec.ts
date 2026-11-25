import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { collectErrors, openSample } from './helpers';

test('Dokumentvariablen als Tabelle: bearbeiten, aus Excel einfügen, CSV importieren', async ({ page, context }) => {
  const errors = collectErrors(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openSample(page);
  await page.locator('.brand').click();
  await page.locator('.menu-item', { hasText: 'Dokumentvariablen (Tabelle)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dokumentvariablen' });
  const table = dialog.locator('.variables-table');
  await expect(table.locator('tbody tr')).toHaveCount(3);
  const before = await table.locator('thead th').count();

  // neue Variable anlegen und Werte tippen: Enter springt in die nächste Zeile
  await dialog.getByRole('button', { name: 'Variable', exact: true }).click();
  await page.locator('.modal input').last().fill('Wohnort');
  await page.keyboard.press('Enter');
  await expect(table.locator('thead th')).toHaveCount(before + 1);
  const col = before - 1; // Spaltenindex der neuen Variable (ohne Dokumentspalte)
  const cell = (row: number) => table.locator(`input[data-row="${row}"][data-col="${col}"]`);
  await cell(0).fill('Leipzig');
  await cell(0).press('Enter');
  await expect(cell(1)).toBeFocused();

  // eine aus Excel kopierte Spalte einfügen (zwei Zeilen ab der aktuellen Zelle)
  await page.evaluate(() => navigator.clipboard.writeText('Halle\nDresden\n'));
  await page.keyboard.press('Control+v');
  await expect(cell(1)).toHaveValue('Halle');
  await expect(cell(2)).toHaveValue('Dresden');
  await expect(page.locator('.toast', { hasText: '2 Werte eingefügt' })).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([]);

  // CSV importieren: Zuordnung am Dokumentnamen, neue Variable, unbekannter Name wird gemeldet
  const csv = 'Dokument;Wohnort;Haushalt\ninterview a;Berlin;allein\nInterview C.docx;;Familie\nInterview Z;Köln;WG\n';
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), dialog.getByRole('button', { name: 'CSV importieren …' }).click()]);
  await chooser.setFiles({ name: 'merkmale.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  const confirm = page.getByRole('dialog', { name: 'Variablen importieren?' });
  await expect(confirm).toContainText('2 Dokumente zugeordnet');
  await expect(confirm).toContainText('3 Werte werden gesetzt oder geändert.');
  await expect(confirm).toContainText('Neue Variablen: Haushalt');
  await expect(confirm).toContainText('Nicht gefunden (1): Interview Z');
  await confirm.getByRole('button', { name: 'Importieren' }).click();
  await expect(cell(0)).toHaveValue('Berlin');
  await expect(cell(2)).toHaveValue('Dresden'); // leere Zelle der Datei ändert nichts
  await expect(table.locator(`input[data-row="2"][data-col="${col + 1}"]`)).toHaveValue('Familie');

  // Variable umbenennen
  await table.locator('thead .var-head', { hasText: 'Wohnort' }).click();
  await page.locator('.menu-item', { hasText: 'Umbenennen' }).click();
  await page.locator('.modal input').last().fill('Ort');
  await page.keyboard.press('Enter');
  await expect(table.locator('thead .var-head', { hasText: /^Ort$/ })).toBeVisible();
  await expect(cell(0)).toHaveValue('Berlin');
  await dialog.getByRole('button', { name: 'Fertig' }).click();

  // die Werte stehen im Detailbereich des Dokuments und für Auswertungen bereit
  await page.locator('.doc-row', { hasText: 'Interview A' }).click();
  await expect(page.locator('.var-table')).toContainText('Ort');
  await expect(page.locator('.var-table input').last()).toHaveValue('allein');
  await page.keyboard.press('Control+z');
  expect(errors).toEqual([]);
});
