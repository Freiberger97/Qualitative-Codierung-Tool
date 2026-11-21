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

test('PDF-Ansicht: Hervorhebungsmodus, Schnellcodier-Schalter, Sprung zur Fundstelle, Textcache', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 700 });
  await newProject(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTitle(/^Dokumente importieren/).click()]);
  await chooser.setFiles(fixture('interview_f.pdf'));
  await expect(page.locator('.para')).toHaveCount(9);
  // im Text den letzten Absatz codieren (liegt im PDF weiter unten)
  await page.locator('.para').last().locator('.pnum').click();
  await page.keyboard.type('Ende');
  await page.keyboard.press('Enter');
  await expect(page.locator('.stripe')).toHaveCount(1);
  await page.locator('.stripe').click();
  const lastPara = (await page.locator('.seg-quote').textContent())!.trim().slice(0, 12);
  await page.getByRole('button', { name: 'PDF', exact: true }).click();
  await expect(page.locator('.pdf-page').first()).toBeVisible();

  // „Im Dokument zeigen“ holt die Stelle ins Bild (Seiten weiter unten werden erst dann gezeichnet)
  await page.locator('.pdf-scroll').evaluate((el) => el.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Im Dokument zeigen' }).click();
  await expect(page.locator('.pdf-text-layer span', { hasText: lastPara }).first()).toBeInViewport();
  await expect(page.locator('.pdf-label')).toHaveText(['Ende']);

  // Hervorhebung „keine“: nur noch Randbeschriftung (und das ausgewählte Segment)
  await page.locator('.pdf-scroll').click({ position: { x: 5, y: 5 } });
  await page.getByTitle('Keine Hervorhebung (nur Codierstreifen)').click();
  await expect(page.locator('.pdf-hl:not(.selected):not(.pending)')).toHaveCount(0);
  await expect(page.locator('.pdf-label')).toHaveCount(1);
  await page.getByTitle('Alle Codierungen farbig hinterlegen').click();
  await expect(page.locator('.pdf-hl').first()).toBeAttached();

  // Schnellcodier-Fenster abgeschaltet: Markieren öffnet es nicht
  await page.getByTitle('Schnellcodier-Fenster beim Markieren öffnen').click();
  await page.locator('.pdf-scroll').evaluate((el) => el.scrollTo(0, 0));
  const line = page.locator('.pdf-text-layer span', { hasText: /^I: Wie hat sich Ihre Arbeit/ }).first();
  await expect(line).toBeAttached();
  await line.evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
  });
  await page.locator('.pdf-content').dispatchEvent('mouseup', { button: 0 });
  await page.waitForTimeout(300);
  await expect(page.locator('.quick-code')).toHaveCount(0);
  await expect(page.locator('.pdf-hl.pending').first()).toBeAttached();
  await page.getByTitle('Schnellcodier-Fenster beim Markieren öffnen').click();

  // ausgelesener Text ist zwischengespeichert
  const cached = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const req = indexedDB.open('qualicode-media');
        req.onsuccess = () => {
          const keys = req.result.transaction('files').objectStore('files').getAllKeys();
          keys.onsuccess = () => resolve(keys.result.some((k) => String(k).startsWith('origText:')));
        };
      }),
  );
  expect(cached).toBe(true);
  expect(errors).toEqual([]);
});
