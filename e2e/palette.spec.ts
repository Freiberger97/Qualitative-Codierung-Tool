import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { collectErrors, openSample } from './helpers';

test('Schnellzugriff: Dokumente, Codes, Ansichten und Befehle per Tastatur', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  const palette = page.getByRole('dialog', { name: 'Schnellzugriff' });
  const input = palette.getByRole('combobox');

  // Code suchen (ohne Umlaut-/Großschreibung) und auswählen
  await page.keyboard.press('Control+k');
  await expect(input).toBeFocused();
  await input.fill('isol');
  await expect(palette.getByRole('option').first()).toContainText('Isolation');
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(page.locator('.code-row.selected')).toContainText('Isolation');
  await expect(page.locator('.inspector-body')).toContainText('Gefühle von Einsamkeit');

  // Dokument öffnen
  await page.keyboard.press('Control+k');
  await input.fill('interview b');
  await page.keyboard.press('Enter');
  await expect(page.locator('.viewer h2')).toHaveText(/Interview B/);

  // Ansicht wechseln (Pfeiltasten wählen aus)
  await page.keyboard.press('Control+k');
  await input.fill('uberschn');
  await expect(palette.getByRole('option').first()).toContainText('Überschneidungen');
  await page.keyboard.press('Enter');
  await expect(page.locator('.view-tab.active')).toContainText('Überschneidungen');

  // Umschalt+Enter auf einem Code zeigt dessen Segmente
  await page.keyboard.press('Control+k');
  await input.fill('isolation');
  await page.keyboard.press('Shift+Enter');
  await expect(page.locator('.view-tab.active')).toContainText('Segmente');
  await expect(page.locator('.seg-card').first()).toBeVisible();

  // Befehl aus dem Projektmenü; öffnet auch über den Knopf in der Kopfleiste
  await page.getByRole('button', { name: 'Schnellzugriff' }).click();
  await input.fill('tastenk');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Tastenkürzel' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Esc schließt ohne Wirkung
  await page.keyboard.press('Control+k');
  await input.fill('gibtesnicht');
  await expect(palette).toContainText('Nichts gefunden.');
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  expect(errors).toEqual([]);
});
