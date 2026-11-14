import { test, expect, type Page } from '@playwright/test';
import { collectErrors } from './helpers';
import { FakeDrive } from './fakeDrive';

const codes = async (p: Page) => (await p.locator('.code-row .code-name').allTextContents()).filter((c) => c.startsWith('Von'));
const addCode = async (p: Page, name: string) => {
  await p.getByRole('button', { name: 'Neuer Code' }).first().click();
  await p.keyboard.type(name);
  await p.keyboard.press('Enter');
  await p.keyboard.press('Enter');
};

test('Google Drive: speichern, teilen, per Link öffnen, gemeinsam bearbeiten', async ({ browser }) => {
  const drive = new FakeDrive();
  const ctxA = await browser.newContext();
  await drive.attach(ctxA, 'anna', 'Anna A');
  const a = await ctxA.newPage();
  const errA = collectErrors(a);
  await a.clock.install();
  await a.goto('/');
  await a.locator('.start-card', { hasText: 'Beispielprojekt' }).click();
  await a.getByRole('button', { name: 'Zusammenarbeiten' }).click();
  await a.locator('.menu-item', { hasText: 'Google Drive' }).click();
  await a.locator('.modal button', { hasText: 'In Google Drive speichern' }).click();
  await expect.poll(() => drive.files.size).toBe(1);
  const fileId = [...drive.files.keys()][0];
  drive.pickerRequired.add(fileId); // wie mit dem Bereich drive.file: Ben braucht die Dateiauswahl

  await a.locator('.share-form input[type=email]').fill('ben@example.org');
  await a.locator('.share-form button', { hasText: 'Einladen' }).click();
  await expect.poll(() => drive.permissions.get(fileId)!.map((p) => p.emailAddress)).toContain('ben@example.org');
  expect(drive.log.join('\n')).toContain(`#drive=${fileId}`);
  await a.keyboard.press('Escape');

  // Ben öffnet den Projektlink; QualiCode fordert die Bestätigung in der Dateiauswahl an
  const ctxB = await browser.newContext();
  await drive.attach(ctxB, 'ben', 'Ben B', { picker: true });
  const b = await ctxB.newPage();
  const errB = collectErrors(b);
  await b.clock.install();
  await b.goto(`/#drive=${fileId}`);
  await b.locator('.modal button.primary').click();
  await expect(b.locator('.project-name')).toHaveText(/Homeoffice/);

  // gleichzeitig bearbeiten, dann automatische Synchronisation (jede Minute)
  await addCode(a, 'Von Anna');
  await addCode(b, 'Von Ben');
  const content = () => drive.files.get(fileId)!.content;
  await a.clock.runFor(61_000);
  await expect.poll(() => content().includes('Von Anna')).toBe(true);
  await b.clock.runFor(61_000);
  await expect.poll(() => content().includes('Von Ben')).toBe(true);
  await a.clock.runFor(61_000);
  await expect.poll(() => codes(a)).toEqual(expect.arrayContaining(['Von Anna', 'Von Ben']));
  await expect.poll(() => codes(b)).toEqual(expect.arrayContaining(['Von Anna', 'Von Ben']));
  expect([...errA, ...errB]).toEqual([]);
});
