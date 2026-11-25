import { test, expect } from '@playwright/test';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { collectErrors, newProject, openSample, codeTree } from './helpers';

const fixture = (f: string) => path.resolve('tests', 'fixtures', f);

test('DOCX und RTF importieren', async ({ page }) => {
  const errors = collectErrors(page);
  await newProject(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTitle(/^Dokumente importieren/).click()]);
  await chooser.setFiles([fixture('interview_d.docx'), fixture('interview_e.rtf')]);
  await expect(page.locator('.doc-row')).toHaveCount(2);
  await page.locator('.doc-row', { hasText: 'interview_e' }).click();
  await expect(page.locator('.para').nth(1)).toContainText('„Gerne“, also überwiegend positiv.');
  await page.locator('.doc-row', { hasText: 'interview_d' }).click();
  await expect(page.locator('.para').nth(2)).toContainText('Größtenteils gut');
  expect(errors).toEqual([]);
});

test('PDF importieren: Absätze, Silbentrennung, Kopf- und Fußzeilen', async ({ page }) => {
  const errors = collectErrors(page);
  await newProject(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTitle(/^Dokumente importieren/).click()]);
  await chooser.setFiles(fixture('interview_f.pdf'));
  await expect(page.locator('.doc-row', { hasText: 'interview_f' })).toBeVisible();
  await expect(page.locator('.para')).toHaveCount(9);
  await expect(page.locator('.para').first()).toContainText('I: Wie hat sich Ihre Arbeit seit dem Umzug ins Homeoffice verändert?');
  await expect(page.locator('.para').nth(1)).toContainText('Arbeitszeitregelung nicht klar war');
  await expect(page.locator('.doc-text')).not.toContainText('Interview F');
  expect(errors).toEqual([]);
});

test('Taguette-Datei importieren und wieder exportieren', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.start-card', { hasText: 'Datei öffnen' }).click()]);
  await chooser.setFiles(fixture('taguette_export.sqlite3'));
  await page.locator('.modal button.primary').click();
  await expect.poll(() => codeTree(page)).toEqual(['1:Arbeit', '2:Zeit', '2:Ort', '1:Belastung', '2:psychisch', '1:Kontakt']);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      await page.locator('.brand').click();
      await page.locator('.menu-item', { hasText: 'Taguette-Projekt exportieren' }).click();
    })(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.sqlite3$/);
  expect(errors).toEqual([]);
});

test('REFI-QDA: exportieren und als neues Projekt oeffnen', async ({ page }, info) => {
  const errors = collectErrors(page);
  await openSample(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      await page.locator('.brand').click();
      await page.locator('.menu-item', { hasText: 'REFI-QDA-Export' }).click();
    })(),
  ]);
  const file = info.outputPath('export.qdpx');
  await download.saveAs(file);
  await page.locator('.brand').click();
  await page.locator('.menu-item', { hasText: 'Projekt schließen' }).click();
  await expect(page.locator('.start-list')).toBeVisible();
  await expect(page.locator('.project-row').first()).toBeVisible(); // Projektliste geladen
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.start-card', { hasText: 'Datei öffnen' }).click()]);
  await chooser.setFiles(file);
  // REFI-Importe erhalten eine eigene Projektkennung → wird direkt als neues Projekt geöffnet
  await expect(page.locator('.project-name')).toHaveText(/Homeoffice/, { timeout: 15_000 });
  await expect(page.locator('.code-row')).toHaveCount(25);
  expect(errors).toEqual([]);
});

test('Dokument mit Codierungen exportieren (HTML und Word)', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  // über das Menü des Dokuments
  await page.locator('.doc-row', { hasText: 'Interview A' }).click({ button: 'right' });
  const [html] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Als HTML (zum Drucken)' }).click()]);
  expect(html.suggestedFilename()).toMatch(/^Interview_A_codiert_\d{4}-\d{2}-\d{2}\.html$/);
  const content = readFileSync((await html.path())!, 'utf8');
  expect(content).toContain('<h1>Interview A</h1>');
  expect(content).toContain('18 Codierungen');
  expect(content).toContain('Flexible Zeiteinteilung');
  expect(content).toMatch(/background-color:#[0-9a-f]{6}">Ich kann mir den Tag so einteilen/);
  await expect(page.locator('.toast').last()).toContainText('mit 18 Codierungen exportiert');

  // über den Schnellzugriff: das gerade geöffnete Dokument als Word-Dokument
  await page.locator('.doc-row', { hasText: 'Interview B' }).click();
  await page.keyboard.press('Control+k');
  await page.locator('.palette input').fill('codierungen exportieren');
  const [doc] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  expect(doc.suggestedFilename()).toMatch(/^Interview_B_codiert_.*\.doc$/);
  expect(readFileSync((await doc.path())!, 'utf8')).toContain('urn:schemas-microsoft-com:office:word');
  expect(errors).toEqual([]);
});
