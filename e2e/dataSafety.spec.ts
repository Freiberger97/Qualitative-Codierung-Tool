import { test, expect, type Page } from '@playwright/test';
import { collectErrors, newProject, openSample } from './helpers';

/** Wartet, bis der Stand im Browser gespeichert ist */
const saved = (page: Page) => expect(page.locator('.save-state.ok')).toHaveCount(1);

/** Lädt neu und bestätigt eine etwaige Nachfrage des Browsers */
async function reload(page: Page) {
  page.once('dialog', (d) => void d.accept());
  await page.reload();
}

/** IndexedDB: ab jetzt schlägt jedes Schreiben in den Projektspeicher fehl (Speicher voll) */
const breakStorage = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { put?: IDBObjectStore['put'] };
    w.put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () {
      throw new DOMException('Speicher voll', 'QuotaExceededError');
    };
  });
const repairStorage = (page: Page) =>
  page.evaluate(() => {
    IDBObjectStore.prototype.put = (window as unknown as { put: IDBObjectStore['put'] }).put;
  });

test('Neuladen direkt nach dem Tippen verliert nichts', async ({ page }) => {
  await newProject(page);
  await page.getByRole('button', { name: 'Neuer Code' }).first().click();
  await page.keyboard.type('Belastung');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await saved(page);
  await page.locator('.code-row', { hasText: 'Belastung' }).click();
  // Memo-Feld (verzögerte Übernahme): sofort neu laden
  await page.locator('.inspector-body textarea:not(.name-field)').first().fill('gerade getippt');
  await reload(page);
  await page.locator('.code-row', { hasText: 'Belastung' }).click();
  await expect(page.locator('.inspector-body textarea:not(.name-field)').first()).toHaveValue('gerade getippt');
  // Name (Übernahme erst beim Verlassen des Feldes)
  await page.locator('.inspector-body .name-field').fill('Belastungen im Alltag');
  await reload(page);
  await expect(page.locator('.code-row', { hasText: 'Belastungen im Alltag' })).toHaveCount(1);
});

test('voller Speicher: deutliche Meldung, kein Neuladen beim Sprachwechsel, danach alles wieder gespeichert', async ({ page }) => {
  await newProject(page);
  await saved(page);
  await breakStorage(page);
  await page.getByRole('button', { name: 'Neuer Code' }).first().click();
  await page.keyboard.type('Wichtig');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.locator('.save-state.error')).toHaveText(/Nicht gespeichert/);
  await expect(page.locator('.toast.error')).toContainText('konnten nicht gespeichert werden');
  // Sicherung als Datei geht auch jetzt
  const download = page.waitForEvent('download');
  await page.locator('.toast.error button', { hasText: 'Als Datei sichern' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.qcproj$/);
  // „Jetzt sichern“ behauptet nicht, es habe geklappt
  await page.locator('.save-state').click();
  await page.locator('.modal button', { hasText: 'Jetzt sichern' }).click();
  await expect(page.locator('.toast.error', { hasText: 'Sicherungspunkt konnte nicht' })).toHaveCount(1);
  await expect(page.locator('.modal .warn-text', { hasText: 'Letzter Versuch fehlgeschlagen' })).toHaveCount(1);
  await page.keyboard.press('Escape');
  // Schließen fragt nach
  await page.locator('.project-name').click();
  await page.getByRole('menuitem', { name: /schließen/i }).click();
  await expect(page.locator('.modal')).toContainText('Speichern fehlgeschlagen');
  await page.locator('.modal-footer button', { hasText: 'Abbrechen' }).click();
  await expect(page.locator('.code-row', { hasText: 'Wichtig' })).toHaveCount(1);
  await repairStorage(page);
  await expect(page.locator('.save-state.ok')).toHaveCount(1, { timeout: 20_000 });
  await page.reload();
  await expect(page.locator('.code-row', { hasText: 'Wichtig' })).toHaveCount(1);
});

test('ein nicht lesbares Projekt lässt sich aus einem Sicherungspunkt öffnen', async ({ page }) => {
  await openSample(page);
  await page.locator('.save-state').click();
  await page.locator('.modal button', { hasText: 'Jetzt sichern' }).click();
  await expect(page.locator('.toast.success')).toContainText('Sicherungspunkt angelegt');
  await page.keyboard.press('Escape');
  await saved(page);
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key: IDBValidKey) {
      if (typeof key === 'string' && key.startsWith('project:') && !(window as { ok?: boolean }).ok) throw new DOMException('defekt', 'DataError');
      return original.call(this, key);
    };
  });
  await page.reload();
  await expect(page.locator('.modal')).toContainText('lässt sich nicht öffnen');
  await page.keyboard.press('Escape');
  await page.locator('.start-list .project-row').click();
  await page.locator('.modal .choice', { hasText: 'Sicherungspunkt vom' }).first().click();
  await expect(page.locator('.project-name')).toHaveText(/Sicherung/);
  await expect(page.locator('.code-row').first()).toBeVisible();
});

test('blockierter Browserspeicher: Startseite sagt es, statt „Noch keine Projekte“ zu behaupten', async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('blockiert', 'SecurityError');
    };
  });
  await page.goto('/');
  await expect(page.locator('.start-list [role="alert"]')).toContainText('Browserspeicher ist nicht verfügbar');
  await page.locator('.start-card', { hasText: 'Beispielprojekt' }).click();
  await expect(page.locator('.toast.error')).toContainText('konnte nicht gespeichert werden');
});

test('Texteditor: Esc verwirft nicht ohne Rückfrage; ein anderer Tab bekommt das Projekt erst danach', async ({ context, page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await saved(page);
  await page.locator('.doc-row').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Text bearbeiten/ }).click();
  const editor = page.locator('.modal textarea');
  await editor.press('End');
  await page.keyboard.type(' Ergänzung');
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal h2').last()).toHaveText('Änderungen verwerfen?');
  await page.locator('.modal').last().locator('.modal-footer button', { hasText: 'Abbrechen' }).click();
  await expect(editor).toHaveValue(/Ergänzung/);

  const tab2 = await context.newPage();
  await tab2.goto('/');
  await tab2.locator('.start-list .project-row').click();
  await tab2.locator('.modal button.primary', { hasText: 'Hier weiterarbeiten' }).click();
  await expect(page.locator('.toast', { hasText: 'Ein anderer Tab möchte' })).toHaveCount(1);
  await expect(editor).toHaveValue(/Ergänzung/);
  await page.locator('.modal-footer button.primary').click();
  await expect(page.locator('.project-name')).toHaveText(/Beispiel/);
  expect(errors).toEqual([]);
});

test('mehrere fehlerhafte Dateien werden alle genannt, die gute wird importiert', async ({ page }) => {
  await newProject(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('button', { hasText: 'importieren' }).first().click();
  await (await chooser).setFiles([
    { name: 'leer.txt', mimeType: 'text/plain', buffer: Buffer.from('  ') },
    { name: 'gut.txt', mimeType: 'text/plain', buffer: Buffer.from('I: Hallo\nB: Tag') },
    { name: 'kaputt.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('kein docx') },
  ]);
  await expect(page.locator('.toast.error')).toContainText('leer.txt');
  await expect(page.locator('.toast.error')).toContainText('kaputt.docx');
  await expect(page.locator('.doc-row')).toHaveCount(1);
});
