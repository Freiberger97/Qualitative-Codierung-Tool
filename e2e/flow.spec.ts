// Arbeitsfluss: Fokus, Leseposition, Filter und Detailbereich – Stellen, an denen Eingaben ins Leere liefen
import { test, expect, type Page } from '@playwright/test';
import { codeParagraph, collectErrors, openSample } from './helpers';

const tab = (page: Page, name: string) => page.locator('.view-tabs').getByRole('button', { name }).first();
const focusClass = (page: Page) => page.evaluate(() => document.activeElement?.className ?? '');

test('Codieren per Tastatur ohne Unterbrechung: Fokus kehrt in den Text zurück', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.locator('.viewer-scroll').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(page.locator('.quick-code')).toBeVisible();
  await page.keyboard.type('Stress');
  await page.keyboard.press('Enter');
  await expect(page.locator('.quick-code')).toHaveCount(0);
  expect(await focusClass(page)).toContain('viewer-scroll');
  // gleich weiter zum nächsten Absatz
  await page.keyboard.press('Alt+ArrowDown');
  await expect(page.locator('.quick-code')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.quick-code')).toHaveCount(0);
  expect(await focusClass(page)).toContain('viewer-scroll');
  expect(errors).toEqual([]);
});

test('Leseposition und Suche überstehen den Wechsel der Ansicht', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  const scroller = page.locator('.viewer-scroll');
  await scroller.evaluate((el) => (el.scrollTop = 400));
  const before = await scroller.evaluate((el) => el.scrollTop);
  expect(before).toBeGreaterThan(100);
  await tab(page, 'Suche').click();
  await page.locator('.view input[type="text"], .view .search-box input').first().fill('Zeit');
  await page.keyboard.press('Enter');
  const hits = page.locator('.hit');
  await expect(hits.first()).toBeVisible();
  const n = await hits.count();
  await tab(page, 'Codieren').click();
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(before);
  await tab(page, 'Suche').click();
  await expect(hits).toHaveCount(n);
  // ungültiger regulärer Ausdruck: Meldung statt „keine Treffer“
  await page.getByLabel('Regulärer Ausdruck').check();
  await page.locator('.view .search-box input').first().fill('(offen');
  await page.keyboard.press('Enter');
  await expect(page.locator('.view-empty [role="alert"]')).toContainText('kein gültiger regulärer Ausdruck');
  expect(errors).toEqual([]);
});

test('Neuer Code bleibt sichtbar, auch wenn der Codebaum gefiltert ist', async ({ page }) => {
  await openSample(page);
  const filter = page.locator('.panel.codes .search-box input, .code-panel .search-box input').first();
  await filter.fill('Stress');
  await page.getByRole('button', { name: 'Neuer Code' }).first().click();
  await expect(page.locator('.code-row input')).toBeFocused();
  await expect(filter).toHaveValue('');
});

test('Codebuch „Ohne Definition“: die Zeile bleibt beim Schreiben stehen', async ({ page }) => {
  await openSample(page);
  await page.getByRole('button', { name: 'Neuer Code' }).first().click();
  await page.keyboard.type('Ohne alles');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await tab(page, 'Codebuch').click();
  await page.getByRole('button', { name: /Ohne Definition/ }).click();
  const field = page.getByLabel('Definition von Ohne alles');
  await field.click();
  await page.keyboard.type('Eine Definition, ', { delay: 20 });
  await page.waitForTimeout(700); // die verzögerte Übernahme ist durch
  await page.keyboard.type('in Ruhe geschrieben');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Eine Definition, in Ruhe geschrieben');
});

test('Menüs per Tastatur: Fokus im Menü, danach zurück zum Auslöser', async ({ page }) => {
  await openSample(page);
  const button = page.locator('button', { has: page.locator('.project-name') });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.menu-item').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.menu-item').nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.locator('.menu-item').last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu')).toHaveCount(0);
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(page.locator('.menu')).toHaveCount(0);
});

test('Klick im Codebaum codiert nur, solange das Dokument zu sehen ist', async ({ page }) => {
  await openSample(page);
  await page.locator('.para').nth(2).locator('.ptext').click({ clickCount: 3 });
  await expect(page.locator('.apply-banner')).toBeVisible();
  const total = () => page.evaluate(() => document.querySelectorAll('.stripe').length);
  const n = await total();
  await tab(page, 'Codebuch').click();
  await expect(page.locator('.apply-banner')).toHaveCount(0);
  await page.locator('.code-row').first().click();
  await tab(page, 'Codieren').click();
  expect(await total()).toBe(n);
});

test('schmaler Bildschirm: Menüeinträge öffnen den Detailbereich, „Kommentar bearbeiten“ das Feld', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await openSample(page);
  await expect(page.locator('.inspector')).toHaveCount(0);
  await page.locator('.project-name').click();
  await page.locator('.menu-item', { hasText: 'Projektinformationen' }).click();
  await expect(page.locator('.inspector')).toContainText('Projekt');
  await page.getByRole('button', { name: 'Detailbereich schließen' }).click();
  await codeParagraph(page, 1, 'Stress');
  await page.locator('.stripe').first().click({ button: 'right' });
  await page.locator('.menu-item', { hasText: 'Kommentar bearbeiten' }).click();
  await expect(page.getByLabel('Kommentar', { exact: true })).toBeFocused();
});

test('gelöschte Dokumentgruppe sperrt die Themenmatrix nicht', async ({ page }) => {
  await openSample(page);
  await page.locator('.doc-row').first().click({ button: 'right' });
  await page.locator('.menu-item', { hasText: 'Neue Gruppe' }).click();
  await page.locator('.modal input').fill('Welle X');
  await page.keyboard.press('Enter');
  await tab(page, 'Themen').click();
  await page.getByLabel('Fälle', { exact: true }).selectOption({ label: 'Welle X' });
  await expect(page.locator('.view-toolbar')).toContainText('1 Fall ×');
  await page.locator('.group-row', { hasText: 'Welle X' }).last().getByRole('button', { name: 'Gruppenmenü' }).click();
  await page.locator('.menu-item', { hasText: 'Gruppe löschen' }).click();
  await page.locator('.modal', { hasText: 'Nur Gruppe löschen' }).getByText('Nur Gruppe löschen').click();
  const ok = page.locator('.modal-footer button.primary');
  if (await ok.count()) await ok.click();
  await expect(page.locator('.view-toolbar')).toContainText('Fälle ×');
});
