import { test, expect, type Browser, type Page } from '@playwright/test';
import { collectErrors, SharedFolder, codeParagraph } from './helpers';

async function computer(browser: Browser, folder: SharedFolder): Promise<{ page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await folder.attach(ctx);
  const page = await ctx.newPage();
  await page.clock.install();
  return { page, errors: collectErrors(page) };
}

const addCode = async (p: Page, name: string) => {
  await p.getByRole('button', { name: 'Neuer Code' }).first().click();
  await p.keyboard.type(name);
  await p.keyboard.press('Enter');
  await p.keyboard.press('Enter');
};
const codes = async (p: Page) => (await p.locator('.code-row .code-name').allTextContents()).filter((c) => c.startsWith('Von') || c.startsWith('Auto'));

test('zwei Rechner arbeiten über einen gemeinsamen Ordner zusammen', async ({ browser }) => {
  const folder = new SharedFolder();
  const anna = await computer(browser, folder);
  const ben = await computer(browser, folder);
  const a = anna.page;
  const b = ben.page;

  // Anna verbindet das Beispielprojekt mit dem Ordner
  await a.goto('/');
  await a.locator('.start-card', { hasText: 'Beispielprojekt' }).click();
  await a.getByRole('button', { name: 'Zusammenarbeiten' }).click();
  await a.locator('.menu-item', { hasText: 'Gemeinsamer Ordner' }).click();
  await a.locator('.folder-name input').fill('Anna Müller');
  await a.locator('.folder-name button', { hasText: 'Speichern' }).click();
  await a.locator('.modal button', { hasText: 'Ordner wählen und verbinden' }).click();
  await expect.poll(() => folder.topLevel()).toEqual([expect.stringMatching(/\.anna-muller-\w{4}\.qcproj$/)]);
  // Interviewtexte liegen einmalig im Unterordner, nicht in der Personendatei
  expect([...folder.files.keys()].filter((k) => k.startsWith('qualicode-texte/'))).toHaveLength(3);
  await a.keyboard.press('Escape');

  // Ben öffnet das Projekt aus dem Ordner
  await b.goto('/');
  await b.locator('.start-card', { hasText: 'Gemeinsamer Ordner' }).click();
  await b.locator('.modal .folder-name input').fill('Ben Becker');
  await b.locator('.modal .folder-name button', { hasText: 'Speichern' }).click();
  await b.locator('.modal .choice', { hasText: 'Ordner auf diesem Rechner' }).click();
  await expect(b.locator('.project-name')).toHaveText(/Homeoffice/);
  await expect.poll(() => folder.topLevel().length).toBe(2);
  expect([...folder.files.keys()].filter((k) => k.startsWith('qualicode-texte/'))).toHaveLength(3); // keine Duplikate

  // parallel: beide legen einen Code an und codieren denselben Absatz
  await addCode(a, 'Von Anna');
  await addCode(b, 'Von Ben');
  await codeParagraph(a, 4, 'Räumliche Trennung');
  await codeParagraph(b, 4, 'Räumliche Trennung');

  // automatischer Abgleich: jede Minute auf beiden Rechnern (jeweils warten, bis die Datei geschrieben ist)
  const fileOf = (who: string) => [...folder.files.entries()].find(([n]) => n.includes(who))?.[1].content ?? '';
  await a.clock.runFor(61_000);
  await expect.poll(() => fileOf('anna-muller').includes('Von Anna')).toBe(true);
  await b.clock.runFor(61_000);
  await expect.poll(() => fileOf('ben-becker').includes('Von Anna') && fileOf('ben-becker').includes('Von Ben')).toBe(true);
  await a.clock.runFor(61_000);
  await expect.poll(() => codes(a)).toEqual(expect.arrayContaining(['Von Anna', 'Von Ben']));
  await expect.poll(() => codes(b)).toEqual(expect.arrayContaining(['Von Anna', 'Von Ben']));
  await expect(a.locator('.toast').first()).toContainText('Ben Becker');

  // Zuordnung: Anna sieht Bens Codierung als „Ben Becker“; Intercoder vergleicht beide
  await a.locator('.view-tab', { hasText: 'Intercoder' }).click();
  await expect(a.locator('.toolbar-group select').first().locator('option')).toContainText(['Anna Müller (1)', 'Ben Becker (1)']);
  await expect(a.locator('.irr-card').first()).toContainText('100 %');

  // Rückgängig nach Abgleich nimmt nur Annas eigenen Schritt zurück
  await a.locator('.view-tab', { hasText: 'Codieren' }).click();
  await a.locator('.code-tree').focus();
  await a.keyboard.press('Control+z');
  await expect.poll(() => codes(a)).toContain('Von Ben');

  expect([...anna.errors, ...ben.errors]).toEqual([]);
});
