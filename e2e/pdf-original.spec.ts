import { test, expect } from '@playwright/test';
import path from 'node:path';
import { collectErrors, newProject } from './helpers';

const fixture = (name: string) => path.resolve('tests', 'fixtures', name);

test('PDF im Originallayout: markieren, codieren, Segment im Text wiederfinden', async ({ page }) => {
  const errors = collectErrors(page);
  await newProject(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTitle(/^Dokumente importieren/).click()]);
  await chooser.setFiles(fixture('interview_f.pdf'));
  await expect(page.locator('.para')).toHaveCount(9);

  // Umschalten auf das Original
  await page.getByRole('button', { name: 'PDF', exact: true }).click();
  await expect(page.locator('.pdf-page').first()).toBeVisible();
  const word = page.locator('.pdf-text-layer span', { hasText: 'Homeoffice' }).first();
  await expect(word).toBeAttached();
  // Kopfzeile ist im PDF sichtbar, gehört aber nicht zum Text
  await expect(page.locator('.pdf-text-layer span', { hasText: 'Interview F' }).first()).toBeAttached();

  // Mit der Maus über eine Zeile ziehen
  const line = page.locator('.pdf-text-layer span', { hasText: /^I: Wie hat sich Ihre Arbeit/ }).first();
  const box = (await line.boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('.quick-code')).toBeVisible();
  await page.keyboard.type('Veränderung');
  await page.keyboard.press('Enter');
  await expect(page.locator('.pdf-hl').first()).toBeVisible();
  await expect(page.locator('.pdf-label')).toHaveText(['Veränderung']);

  // Im Text liegt dasselbe Segment
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await expect(page.locator('.stripe')).toHaveCount(1);
  await expect(page.locator('.para').first().locator('.tx.coded').first()).toContainText('I: Wie hat sich Ihre Arbeit');

  // Im Text codieren → im PDF sichtbar
  await page.locator('.para').nth(1).locator('.pnum').click();
  await page.keyboard.type('Arbeitszeit');
  await page.keyboard.press('Enter');
  await expect(page.locator('.stripe')).toHaveCount(2);
  await page.getByRole('button', { name: 'PDF', exact: true }).click();
  await expect(page.locator('.pdf-label')).toHaveCount(2);
  // Klick auf die Randbeschriftung wählt das Segment
  await page.locator('.pdf-label', { hasText: 'Arbeitszeit' }).click();
  await expect(page.locator('.inspector-kicker')).toContainText('Codiertes Segment');
  await expect(page.locator('.seg-quote')).toContainText('Arbeitszeitregelung nicht klar war');

  // nach dem Neuladen bleibt das Original verfügbar
  await page.reload();
  await expect(page.locator('.pdf-label')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('Anonymisieren entfernt auf Wunsch das Original-PDF, das noch die echten Namen zeigt', async ({ page }) => {
  const errors = collectErrors(page);
  await newProject(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTitle(/^Dokumente importieren/).click()]);
  await chooser.setFiles(fixture('interview_f.pdf'));
  await expect(page.locator('.para')).toHaveCount(9);
  await expect(page.getByRole('button', { name: 'PDF', exact: true })).toBeVisible();
  await page.locator('.brand').click();
  await page.locator('.menu-item', { hasText: 'Anonymisieren' }).click();
  const row = page.locator('.anon-table tbody tr').first();
  await row.locator('input[aria-label="Original"]').fill('Homeoffice');
  await row.locator('input[aria-label="Pseudonym"]').fill('[Ort]');
  const warning = page.locator('.anonymize-linked');
  await expect(warning).toContainText('Verknüpfte Dateien werden nicht anonymisiert');
  await expect(warning.locator('input[type=checkbox]').first()).toBeChecked();
  await page.locator('.modal-footer button', { hasText: 'Ersetzen' }).click();
  await page.locator('.modal button.danger', { hasText: 'Ersetzen' }).last().click();
  await expect(page.locator('.doc-text')).toContainText('[Ort]');
  await expect(page.getByRole('button', { name: 'PDF', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});
