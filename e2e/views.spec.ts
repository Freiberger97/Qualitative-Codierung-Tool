import { test, expect } from '@playwright/test';
import { collectErrors, openSample } from './helpers';

test('alle Ansichten laden ohne Fehler', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  for (const [tab, check] of [
    ['Codebuch', '.codebook-table'],
    ['Matrix', 'table.matrix'],
    ['Themen', 'table.theme-grid'],
    ['Überschneidungen', 'table.matrix'],
    ['Landkarte', 'svg.code-map'],
    ['Memos', '.memo-list'],
    ['Intercoder', '.irr-empty'],
  ] as const) {
    await page.locator('.view-tab', { hasText: tab }).click();
    await expect(page.locator(check).first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('Segmentliste und Textsuche mit Autocodierung', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.locator('.view-tab', { hasText: 'Segmente' }).click();
  await page.locator('.check-row', { hasText: 'Belastungen' }).first().locator('input').check();
  await expect(page.locator('.seg-card').first()).toBeVisible();

  await page.locator('.view-tab', { hasText: 'Suche' }).click();
  await page.locator('input[aria-label="Suchbegriff"]').fill('Kolleg* OR Team');
  await page.keyboard.press('Enter');
  await expect(page.locator('.hit').first()).toBeVisible();
  // Treffer öffnet die Stelle markiert zum Codieren
  await page.locator('.hit-body').first().click();
  await expect(page.locator('.quick-code')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Codierleitfaden: Definition bearbeiten erscheint im Detailbereich', async ({ page }) => {
  await openSample(page);
  await page.locator('.view-tab', { hasText: 'Codebuch' }).click();
  const cell = page.locator('.cb-row', { hasText: 'Isolation' }).locator('.cb-cell.description textarea');
  await cell.fill('Neue Definition für Isolation');
  await cell.blur();
  await page.locator('.cb-row', { hasText: 'Isolation' }).locator('.cb-name').click();
  await expect(page.locator('.inspector .field textarea').first()).toHaveValue('Neue Definition für Isolation');
});

test('Themenmatrix: Fallzusammenfassungen schreiben, navigieren und exportieren', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.locator('.view-tab', { hasText: 'Themen' }).click();
  await expect(page.locator('.themes-view .toolbar-title')).toContainText('3 Fälle × 5 Kategorien · 3 Zusammenfassungen');
  const cell = (row: number, col: number) => page.locator('.theme-grid tbody tr').nth(row).locator('td').nth(col);
  await expect(cell(0, 2)).toContainText('Starke Entgrenzung');

  // Interview B × Belastungen: Fundstellen und Schreibfeld
  await cell(1, 2).click();
  await expect(page.locator('.theme-detail-head')).toContainText('Interview B');
  await expect(page.locator('.theme-detail-head')).toContainText('Belastungen');
  await expect(page.locator('.theme-sources .seg-card')).toHaveCount(1);
  await page.locator('.theme-summary textarea').fill('Bewegungsmangel durch langes Sitzen');
  await page.locator('.theme-summary .link', { hasText: 'Fundstellen anhängen' }).click();
  await expect(cell(1, 2)).toContainText(/Bewegungsmangel durch langes Sitzen \(Abs\. \d+\)/);
  await expect(page.locator('.themes-view .toolbar-title')).toContainText('4 Zusammenfassungen');

  // Mit den Pfeiltasten zum nächsten Fall
  await page.locator('.theme-grid-wrap').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.theme-detail-head')).toContainText('Interview C');
  await expect(page.locator('.theme-summary textarea')).toHaveValue(/Ausgeprägte Isolation/);

  // Spalte „Fall gesamt“ zeigt die Zusammenfassungen des Falls im Überblick
  await cell(0, 5).click();
  await expect(page.locator('.case-overview')).toContainText('Starke Entgrenzung');

  // Export als Tabelle
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      await page.locator('.themes-view button', { hasText: 'Export' }).click();
      await page.locator('.menu-item', { hasText: 'CSV' }).click();
    })(),
  ]);
  const csv = await (await download.createReadStream()).toArray().then((c: Buffer[]) => Buffer.concat(c).toString("utf8"));
  expect(csv).toContain('Fall gesamt');
  expect(csv).toContain('Bewegungsmangel durch langes Sitzen');
  expect(csv).toContain('Branche');
  expect(errors).toEqual([]);
});

test('Gewichtung: Segmente gewichten und nach Gewicht filtern', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.locator('.view-tab', { hasText: 'Segmente' }).click();
  await page.locator('.filter-pane .link', { hasText: 'alle' }).first().click();
  await page.locator('select[aria-label="Mindestgewicht"]').selectOption('75');
  await expect(page.locator('.seg-card')).toHaveCount(3);
  await page.locator('.segmented button', { hasText: 'nach Gewicht' }).click();
  await expect(page.locator('.seg-group').first()).toHaveText('Gewicht 100');

  // weiteres Segment gewichten
  await page.locator('select[aria-label="Mindestgewicht"]').selectOption('0');
  await page.locator('.seg-card', { hasText: 'Puh, ehrlich gesagt anstrengend' }).click();
  await page.locator('.inspector input[aria-label="Gewicht (Zahl)"]').fill('75');
  await page.locator('select[aria-label="Mindestgewicht"]').selectOption('75');
  await expect(page.locator('.seg-card')).toHaveCount(4);
  await expect(page.locator('.seg-card', { hasText: 'Puh' }).locator('.weight-badge')).toHaveCount(0); // in der Gewichtsansicht als Gruppe
  await expect(page.locator('.seg-group', { hasText: 'Gewicht 75' })).toBeVisible();
  // Gewichtung entfernen → fällt aus dem Filter
  await page.locator('.inspector button[aria-label="Gewichtung entfernen"]').click();
  await expect(page.locator('.seg-card')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('Kombinierte Abfrage: UND im selben Absatz, NICHT und Fallauswahl', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.locator('.view-tab', { hasText: 'Segmente' }).click();
  const check = (name: string) => page.locator('.check-row', { has: page.locator('.check-label', { hasText: new RegExp(`^${name}$`) }) }).locator('input');
  await check('Familie & Haushalt').check();
  await check('Flexible Zeiteinteilung').check();
  const count = () => page.locator('.seg-card').count();
  await expect.poll(count).toBeGreaterThan(4);
  const any = await count();
  await page.locator('select[aria-label="Verknüpfung"]').selectOption('paragraph');
  await expect(page.locator('.toolbar-title h2')).toHaveText('Familie & Haushalt UND Flexible Zeiteinteilung');
  await expect.poll(count).toBeLessThan(any);
  const and = await count();
  expect(and).toBeGreaterThan(0);
  // Fallauswahl: nur Branche = IT (Interview A)
  await page.locator('.filter-section button', { hasText: 'Bedingung' }).click();
  await page.locator('select[aria-label="Variable"]').selectOption('Branche');
  await page.locator('input[aria-label="Wert"]').fill('IT');
  await expect(page.locator('.seg-card .seg-meta').first()).toContainText('Interview A');
  await expect(page.locator('.toolbar-title')).toContainText('Branche = IT');
  // NICHT: alles mit „ambivalent“ ausschließen
  await page.locator('.filter-section button', { hasText: 'Code ausschließen' }).click();
  await page.keyboard.type('ambivalent');
  await page.keyboard.press('Enter');
  await expect(page.locator('.filter-pane .chip', { hasText: 'ambivalent' })).toBeVisible();
  // über der Liste als aktiver Filter
  await expect(page.locator('.active-filters .chip', { hasText: 'ohne ambivalent' })).toBeVisible();
  await expect(page.locator('.toolbar-title')).toContainText('ohne ambivalent');
  expect(errors).toEqual([]);
});

test('Zusammenfassende Inhaltsanalyse: Paraphrase, Generalisierung, Reduktion → Kategorien', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.locator('.view-tab', { hasText: 'Zusammenfassen' }).click();
  await page.locator('select[aria-label="Material (Code)"]').selectOption({ label: 'Belastungen' });
  const rows = page.locator('.mayring-table tbody tr:not(.case-row)');
  await expect(rows.first()).toBeVisible();
  await page.locator('textarea[aria-label="Abstraktionsniveau"]').fill('Allgemeine Belastungen im Homeoffice');
  await rows.nth(0).locator('textarea[aria-label="Paraphrase"]').fill('fühlt sich allein');
  await rows.nth(0).locator('button', { hasText: 'Paraphrase übernehmen' }).click();
  await expect(rows.nth(0).locator('textarea[aria-label="Generalisierung"]')).toHaveValue('fühlt sich allein');
  await rows.nth(0).locator('input[aria-label="Reduktion"]').fill('Soziale Isolation');
  await rows.nth(1).locator('input[aria-label="Reduktion"]').fill('Entgrenzung');
  await rows.nth(2).locator('input[aria-label="Reduktion"]').fill('Soziale Isolation');
  await expect(page.locator('.mayring-cats li')).toHaveCount(2);
  await expect(page.locator('.mayring-cats li').first()).toContainText('Soziale Isolation');
  await page.locator('button', { hasText: 'Kategorien anlegen' }).click();
  await page.locator('.modal button.primary', { hasText: 'Anlegen und codieren' }).click();
  await expect(page.locator('.code-row', { hasText: 'Soziale Isolation' })).toBeVisible();
  await expect(page.locator('.code-row', { hasText: 'Entgrenzung' }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('Wortliste und Stichwort im Kontext', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.locator('.view-tab', { hasText: 'Suche' }).click();
  await page.locator('.mode-bar button', { hasText: 'Wortliste' }).click();
  const rows = page.locator('.words-table tbody tr');
  await expect(rows.first()).toBeVisible();
  // Stoppwörter sind ausgeblendet
  await expect(page.locator('.words-table button.link', { hasText: /^und$/ })).toHaveCount(0);
  const first = (await rows.first().locator('button.link').textContent())!.trim();
  await page.locator('.words-panel .segmented button[title="Wortwolke"]').click();
  await expect(page.locator('.word-cloud .cloud-word').first()).toBeVisible();
  await page.locator('.word-cloud .cloud-word', { hasText: new RegExp(`^${first}$`) }).click();
  // zurück in der Textsuche, als KWIC
  await expect(page.locator('input[aria-label="Suchbegriff"]')).toHaveValue(first);
  await expect(page.locator('.kwic').first()).toBeVisible();
  const marks = await page.locator('.kwic mark').allTextContents();
  expect(marks.length).toBeGreaterThan(1);
  for (const m of marks) expect(m.toLowerCase()).toBe(first);
  expect(errors).toEqual([]);
});

test('Projektlogbuch: Eintrag anlegen, bearbeiten, exportieren', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.locator('.view-tab', { hasText: 'Memos' }).click();
  await page.locator('.segmented button', { hasText: 'Logbuch' }).click();
  await expect(page.locator('.view-empty')).toContainText('Projektlogbuch');
  await page.locator('button', { hasText: 'Neuer Eintrag' }).click();
  await page.locator('.log-entry textarea').fill('Kategorie „Belastungen“ in psychische und körperliche geteilt.');
  await page.locator('.log-entry select[aria-label="Kategorie"]').selectOption('Kategoriensystem');
  await page.locator('.log-entry input[type="date"]').fill('2026-03-15');
  await expect(page.locator('.segmented button', { hasText: 'Logbuch (1)' })).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('button', { hasText: 'Markdown' }).click()]);
  const md = (await (await download.createReadStream()).toArray().then((c: Buffer[]) => Buffer.concat(c))).toString('utf8');
  expect(md).toContain('## 15.03.2026 · Kategoriensystem');
  expect(md).toContain('psychische und körperliche');
  expect(errors).toEqual([]);
});
