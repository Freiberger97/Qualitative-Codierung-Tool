import { test, expect, type Browser, type Page } from '@playwright/test';
import path from 'node:path';
import { collectErrors, SharedFolder } from './helpers';

const PASSWORT = 'Sommer im Homeoffice 2026';
const isEncrypted = (s: string) => s.startsWith('{"format":"qualicode-encrypted"');

async function computer(browser: Browser, folder?: SharedFolder): Promise<{ page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  if (folder) await folder.attach(ctx);
  const page = await ctx.newPage();
  return { page, errors: collectErrors(page) };
}

async function enableEncryption(p: Page) {
  await p.locator('.brand').click();
  await p.locator('.menu-item', { hasText: 'Verschlüsselung' }).click();
  await p.locator('#enc-pw').fill('kurz');
  await expect(p.locator('.enc-form')).toContainText('zu kurz');
  await p.locator('#enc-pw').fill(PASSWORT);
  await p.locator('#enc-pw2').fill(PASSWORT);
  await p.locator('.modal button', { hasText: 'Verschlüsselung einschalten' }).click();
  await expect(p.locator('.enc-status.on')).toBeVisible({ timeout: 15_000 });
  await p.keyboard.press('Escape');
  await expect(p.locator('.project-lock')).toBeVisible();
}

test('Verschlüsselung im gemeinsamen Ordner: nur mit Passwort lesbar', async ({ browser }) => {
  const folder = new SharedFolder();
  const anna = await computer(browser, folder);
  const ben = await computer(browser, folder);
  const a = anna.page;
  const b = ben.page;

  await a.goto('/');
  await a.locator('.start-card', { hasText: 'Beispielprojekt' }).click();
  await a.getByRole('button', { name: 'Zusammenarbeiten' }).click();
  await a.locator('.menu-item', { hasText: 'Gemeinsamer Ordner' }).click();
  await a.locator('.folder-name input').fill('Anna Müller');
  await a.locator('.folder-name button', { hasText: 'Speichern' }).click();
  await a.locator('.modal button', { hasText: 'Ordner wählen und verbinden' }).click();
  await expect.poll(() => folder.topLevel().length).toBe(1);
  await a.keyboard.press('Escape');
  const own = () => folder.files.get(folder.topLevel()[0])!.content;
  expect(isEncrypted(own())).toBe(false);

  // Verschlüsselung einschalten → Dateien werden sofort neu (verschlüsselt) geschrieben
  await enableEncryption(a);
  await expect.poll(() => isEncrypted(own())).toBe(true);
  const texts = () => [...folder.files.keys()].filter((k) => k.startsWith('qualicode-texte/'));
  await expect.poll(() => texts().filter((k) => k.endsWith('.enc')).length).toBe(3);
  // die unverschlüsselten Texte werden entfernt, sobald die verschlüsselte Projektdatei geschrieben ist
  await expect.poll(() => texts().filter((k) => k.endsWith('.txt'))).toEqual([]);
  expect(own()).not.toContain('Interview A');
  for (const k of texts()) expect(isEncrypted(folder.files.get(k)!.content)).toBe(true);

  // Ben öffnet das Projekt aus dem Ordner: Passwortabfrage, zuerst falsch
  await b.goto('/');
  await b.locator('.start-card', { hasText: 'Gemeinsamer Ordner' }).click();
  await b.locator('.modal .folder-name input').fill('Ben Becker');
  await b.locator('.modal .folder-name button', { hasText: 'Speichern' }).click();
  await b.locator('.modal .choice', { hasText: 'Ordner auf diesem Rechner' }).click();
  await expect(b.locator('#unlock-pw')).toBeVisible();
  await b.locator('#unlock-pw').fill('falsches Passwort');
  await b.locator('.modal button', { hasText: 'Entsperren' }).click();
  await expect(b.locator('.form-error')).toContainText('passt nicht');
  await b.locator('#unlock-pw').fill(PASSWORT);
  await b.locator('.modal button', { hasText: 'Entsperren' }).click();
  await expect(b.locator('.project-name')).toHaveText(/Homeoffice/);
  await expect(b.locator('.project-lock')).toBeVisible();
  await expect(b.locator('.doc-row', { hasText: 'Interview A' })).toBeVisible();

  // Bens Datei ist ebenfalls verschlüsselt
  await expect.poll(() => folder.topLevel().length).toBe(2);
  for (const f of folder.topLevel()) await expect.poll(() => isEncrypted(folder.files.get(f)!.content)).toBe(true);
  expect([...anna.errors, ...ben.errors]).toEqual([]);
});

test('verschlüsselte Projektdatei exportieren und auf einem anderen Rechner öffnen', async ({ browser }) => {
  const anna = await computer(browser);
  const a = anna.page;
  await a.goto('/');
  await a.locator('.start-card', { hasText: 'Beispielprojekt' }).click();
  await enableEncryption(a);
  const [download] = await Promise.all([
    a.waitForEvent('download'),
    (async () => {
      await a.locator('.brand').click();
      await a.locator('.menu-item', { hasText: 'Als Projektdatei sichern' }).click();
    })(),
  ]);
  // Pfad ohne Umlaute (Playwright reicht Dateien aus Umlaut-Pfaden nicht an den Datei-Dialog weiter)
  const file = path.resolve('test-results', `export-verschluesselt-${Date.now()}.qcproj`);
  await download.saveAs(file);
  const content = (await (await download.createReadStream()).toArray().then((c: Buffer[]) => Buffer.concat(c))).toString('utf8');
  expect(isEncrypted(content)).toBe(true);
  expect(content).not.toContain('Arbeitsorganisation');

  const other = await computer(browser);
  const b = other.page;
  await b.goto('/');
  const [chooser] = await Promise.all([b.waitForEvent('filechooser'), b.locator('.start-card', { hasText: 'Datei öffnen' }).click()]);
  await chooser.setFiles(file);
  await expect(b.locator('#unlock-pw')).toBeVisible();
  await b.locator('#unlock-pw').fill(PASSWORT);
  await b.locator('.modal button', { hasText: 'Entsperren' }).click();
  await expect(b.locator('.project-name')).toHaveText(/Homeoffice/);
  await expect(b.locator('.code-row', { hasText: 'Arbeitsorganisation' })).toBeVisible();
  expect([...anna.errors, ...other.errors]).toEqual([]);
});
