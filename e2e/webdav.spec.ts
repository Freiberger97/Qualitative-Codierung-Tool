import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { collectErrors } from './helpers';
import { FakeDav } from '../tests/fakeDav';

const URL_ = 'https://cloud.example.org/remote.php/dav/files/anna/Projekt/';

/** Nachgebaute Nextcloud mit CORS-Freigabe (wie in der README beschrieben) */
async function attachNextcloud(ctx: BrowserContext, dav: FakeDav) {
  await ctx.route('https://cloud.example.org/**', async (route) => {
    const req = route.request();
    const cors = {
      'Access-Control-Allow-Origin': 'http://localhost:5173',
      'Access-Control-Allow-Methods': 'GET, PUT, DELETE, PROPFIND, MKCOL, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Depth, Content-Type',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    const res = await dav.fetch(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() ?? undefined });
    await route.fulfill({ status: res.status, headers: { ...cors, 'Content-Type': 'application/xml; charset=utf-8' }, body: await res.text() });
  });
}

async function computer(browser: Browser, dav: FakeDav): Promise<{ page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await attachNextcloud(ctx, dav);
  const page = await ctx.newPage();
  // erwartete 401/404-Antworten protokolliert der Browser selbst
  return { page, errors: collectErrors(page) };
}

async function fillWebDav(p: Page, password: string) {
  await p.locator('#dav-url').fill(URL_);
  await p.locator('#dav-user').fill('anna');
  await p.locator('#dav-pass').fill(password);
}

test('Nextcloud direkt per WebDAV: zwei Personen ohne Desktop-Client', async ({ browser }) => {
  const dav = new FakeDav();
  const anna = await computer(browser, dav);
  const ben = await computer(browser, dav);
  const a = anna.page;
  const b = ben.page;

  await a.goto('/');
  await a.locator('.start-card', { hasText: 'Beispielprojekt' }).click();
  await a.getByRole('button', { name: 'Zusammenarbeiten' }).click();
  await a.locator('.menu-item', { hasText: 'Gemeinsamer Ordner' }).click();
  await a.locator('.folder-name input').fill('Anna Müller');
  await a.locator('.folder-name button', { hasText: 'Speichern' }).click();
  await a.locator('.modal button', { hasText: 'Nextcloud direkt (WebDAV)' }).click();
  await fillWebDav(a, 'falsch');
  await a.locator('.modal button[type="submit"]', { hasText: 'Verbinden' }).click();
  await expect(a.locator('.webdav-form .form-error')).toContainText('Anmeldung fehlgeschlagen');
  await a.locator('#dav-pass').fill('app-pass');
  await a.locator('.modal button[type="submit"]', { hasText: 'Verbinden' }).click();
  await expect.poll(() => [...dav.files.keys()].filter((k) => k.endsWith('.qcproj')).length).toBe(1);
  expect([...dav.files.keys()].filter((k) => k.includes('/qualicode-texte/'))).toHaveLength(3);
  await expect(a.locator('.modal')).toContainText('Ordner „Projekt“');
  await a.keyboard.press('Escape');

  await b.goto('/');
  await b.locator('.start-card', { hasText: 'Gemeinsamer Ordner' }).click();
  await b.locator('.modal .folder-name input').fill('Ben Becker');
  await b.locator('.modal .folder-name button', { hasText: 'Speichern' }).click();
  await b.locator('.modal .choice', { hasText: 'Nextcloud direkt' }).click();
  await fillWebDav(b, 'app-pass');
  await b.locator('.modal button[type="submit"]', { hasText: 'Verbinden und Projekte suchen' }).click();
  await expect(b.locator('.project-name')).toHaveText(/Homeoffice/);
  await expect.poll(() => [...dav.files.keys()].filter((k) => k.endsWith('.qcproj')).length).toBe(2);
  const filtered = (e: string[]) => e.filter((x) => !/401|404/.test(x));
  expect([...filtered(anna.errors), ...filtered(ben.errors)]).toEqual([]);
});
