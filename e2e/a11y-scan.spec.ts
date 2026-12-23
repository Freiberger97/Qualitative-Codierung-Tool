import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import path from 'node:path';
import { openSample, collectErrors, newProject } from './helpers';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function violations(page: Page, where: string): Promise<string[]> {
  // Einblendungen abwarten: axe misst sonst halbtransparente Farben (laufende Ladekringel ausgenommen)
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return r.violations.map((v) => `${where}: ${v.impact} ${v.id} – ${v.help} (${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')})`);
}

// Automatische Prüfung nach WCAG 2.1 A/AA (axe-core) in allen Hauptansichten
test('Barrierefreiheit: keine WCAG-Verstöße in den Ansichten', async ({ page }) => {
  test.setTimeout(180_000);
  const found: string[] = [];
  await page.goto('/');
  found.push(...(await violations(page, 'Start')));
  await openSample(page);
  found.push(...(await violations(page, 'Codieren')));
  for (const tab of ['Codebuch', 'Segmente', 'Matrix', 'Zusammenfassen', 'Themen', 'Überschneidungen', 'Landkarte', 'Suche', 'Memos', 'Intercoder']) {
    await page.locator('.view-tab', { hasText: tab }).click();
    await page.waitForTimeout(300);
    found.push(...(await violations(page, tab)));
  }
  await page.locator('.view-tab', { hasText: 'Codieren' }).click();
  await page.locator('.para').nth(1).locator('.ptext').click({ clickCount: 3 });
  found.push(...(await violations(page, 'Schnellcodier-Fenster')));
  await page.keyboard.press('Escape');
  await page.locator('.brand').click();
  found.push(...(await violations(page, 'Projektmenü')));
  await page.locator('.menu-item', { hasText: 'Verschlüsselung' }).click();
  found.push(...(await violations(page, 'Dialog Verschlüsselung')));
  expect(found).toEqual([]);
});

test.describe('dunkles Farbschema', () => {
  test.use({ colorScheme: 'dark' });
  test('Barrierefreiheit: keine WCAG-Verstöße im dunklen Farbschema', async ({ page }) => {
    test.setTimeout(180_000);
    const found: string[] = [];
    await page.goto('/');
    found.push(...(await violations(page, 'Start (dunkel)')));
    await openSample(page);
    found.push(...(await violations(page, 'Codieren (dunkel)')));
    for (const tab of ['Codebuch', 'Segmente', 'Matrix', 'Zusammenfassen', 'Themen', 'Überschneidungen', 'Suche', 'Memos', 'Intercoder']) {
      await page.locator('.view-tab', { hasText: tab }).click();
      await page.waitForTimeout(300);
      found.push(...(await violations(page, `${tab} (dunkel)`)));
    }
    await page.locator('.brand').click();
    await page.locator('.menu-item', { hasText: 'KI-Assistenz' }).click();
    await page.waitForTimeout(500);
    found.push(...(await violations(page, 'KI-Dialog (dunkel)')));
    expect(found).toEqual([]);
  });
});

test('Barrierefreiheit: leeres Projekt und PDF-Ansicht', async ({ page }) => {
  const found: string[] = [];
  await newProject(page);
  found.push(...(await violations(page, 'leeres Projekt')));
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTitle(/^Dokumente importieren/).click()]);
  await chooser.setFiles(path.resolve('tests', 'fixtures', 'interview_f.pdf'));
  await expect(page.locator('.para').first()).toBeVisible();
  await page.getByRole('button', { name: 'PDF', exact: true }).click();
  await expect(page.locator('.pdf-text-layer span').first()).toBeAttached();
  found.push(...(await violations(page, 'PDF-Ansicht')));
  expect(found).toEqual([]);
});

test('Barrierefreiheit: Dialoge für Google Drive, Nextcloud und KI', async ({ page }) => {
  const found: string[] = [];
  await openSample(page);
  const openMenu = async (item: string) => {
    await page.locator('.brand').click();
    await page.locator('.menu-item', { hasText: item }).click();
    await expect(page.locator('.modal')).toBeVisible();
  };
  await openMenu('Google Drive');
  await page.waitForTimeout(300);
  found.push(...(await violations(page, 'Google Drive')));
  await page.keyboard.press('Escape');
  await openMenu('KI-Assistenz');
  await page.waitForTimeout(300);
  found.push(...(await violations(page, 'KI-Assistenz')));
  await page.keyboard.press('Escape');
  await openMenu('Gemeinsamer Ordner');
  await page.waitForTimeout(300);
  found.push(...(await violations(page, 'Gemeinsamer Ordner')));
  expect(found).toEqual([]);
});

test('Barrierefreiheit: Dialoge halten den Fokus und sind benannt', async ({ page }) => {
  await openSample(page);
  await page.locator('.brand').click();
  await page.locator('.menu-item', { hasText: 'Verschlüsselung' }).click();
  const dialog = page.getByRole('dialog', { name: 'Verschlüsselung' });
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('.modal'))).toBe(true);
  }
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => !!document.activeElement?.closest('.modal'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('Barrierefreiheit: Codieren nur mit der Tastatur', async ({ page }) => {
  const errors = collectErrors(page);
  await newProject(page);
  await page.getByTitle('Dokument aus eingefügtem Text erstellen').click();
  await page.locator('.modal textarea').fill('Erster Absatz.\nZweiter Absatz über Arbeit.\nDritter Absatz.');
  await page.getByRole('button', { name: 'Erstellen', exact: true }).click();
  await expect(page.locator('.para')).toHaveCount(3);

  const viewer = page.locator('.viewer-scroll');
  await viewer.focus();
  await page.keyboard.press('Alt+ArrowDown'); // 1. Absatz
  await expect(page.locator('.quick-code')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.quick-code')).toHaveCount(0);
  await viewer.focus();
  await page.keyboard.press('Alt+ArrowDown'); // 2. Absatz
  await expect(page.locator('.quick-code')).toBeVisible();
  await page.keyboard.type('Arbeit');
  await page.keyboard.press('Enter'); // neuer Code wird angelegt und vergeben
  await expect(page.locator('.stripe')).toHaveCount(1);
  await expect(page.locator('.stripe-label')).toHaveText(/Arbeit/);
  await expect(page.locator('.para .tx.coded')).toHaveText(['Zweiter Absatz über Arbeit.']);
  expect(errors).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`Barrierefreiheit: Dialoge des Projektmenüs (${scheme === 'light' ? 'hell' : 'dunkel'})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: scheme });
    await openSample(page);
    const found: string[] = [];
    for (const entry of ['Umbenennen', 'Sicherungen', 'Änderungsverlauf', 'Anonymisieren', 'Sprecher', 'Dokumentvariablen', 'Gemeinsamer Ordner', 'Tastenkürzel']) {
      await page.locator('.brand').click();
      await page.locator('.menu-item', { hasText: entry }).first().click();
      const dialog = page.getByRole('dialog').last();
      await expect(dialog, entry).toBeVisible();
      found.push(...(await violations(page, entry)));
      // nichts ragt aus dem Dialog heraus
      const outside = await page.locator('.modal').evaluate((m) => {
        const right = m.getBoundingClientRect().right;
        return [...m.querySelectorAll('*')].filter((el) => !el.closest('.table-scroll, .variables-scroll') && el.getBoundingClientRect().right > right + 1).map((el) => el.className || el.tagName);
      });
      expect(outside, entry).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(page.locator('.modal'), entry).toHaveCount(0);
    }
    await page.keyboard.press('Control+k');
    await expect(page.locator('.palette')).toBeVisible();
    found.push(...(await violations(page, 'Schnellzugriff')));
    expect(found).toEqual([]);
  });
}
