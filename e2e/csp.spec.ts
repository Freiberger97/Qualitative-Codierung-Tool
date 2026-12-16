import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { collectErrors, codeTree } from './helpers';

// Die ausgelieferte App (Produktionsversion) hat eine Content-Security-Policy. Die Importe und
// Ansichten, die Skripte nachladen oder WebAssembly bzw. Worker verwenden, müssen damit laufen.
const PREVIEW = 'http://localhost:4173/';
const fixture = (f: string) => path.resolve('tests', 'fixtures', f);

async function watchViolations(page: Page) {
  const violations: string[] = [];
  await page.exposeFunction('__cspViolation', (v: string) => violations.push(v));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { __cspViolation: (v: string) => void }).__cspViolation(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  return violations;
}

test('Content-Security-Policy: Importe, PDF-Ansicht und Ansichten funktionieren', async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await page.goto(PREVIEW);
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval';");
  expect(csp).toContain("connect-src 'self' blob: data:;");
  expect(csp).toContain("object-src 'none'");

  // Taguette (sql.js, WebAssembly)
  const [tg] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.start-card', { hasText: 'Datei öffnen' }).click()]);
  await tg.setFiles(fixture('taguette_export.sqlite3'));
  await page.locator('.modal button.primary').click();
  await expect.poll(() => codeTree(page)).toEqual(['1:Arbeit', '2:Zeit', '2:Ort', '1:Belastung', '2:psychisch', '1:Kontakt']);

  // DOCX (mammoth), RTF und PDF (pdf.js mit Worker)
  const [docs] = await Promise.all([page.waitForEvent('filechooser'), page.getByTitle(/^Dokumente importieren/).click()]);
  await docs.setFiles([fixture('interview_d.docx'), fixture('interview_e.rtf'), fixture('interview_f.pdf')]);
  await expect(page.locator('.doc-row', { hasText: 'interview_d' })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.doc-row', { hasText: 'interview_f' })).toBeVisible();
  await page.locator('.doc-row', { hasText: 'interview_d' }).click();
  await expect(page.locator('.para').nth(2)).toContainText('Größtenteils gut');
  // PDF im Originallayout (Seiten werden mit pdf.js gezeichnet)
  await page.locator('.doc-row', { hasText: 'interview_f' }).click();
  await page.getByRole('button', { name: 'PDF', exact: true }).click();
  await expect(page.locator('.pdf-page canvas').first()).toBeVisible({ timeout: 20_000 });

  // nachgeladene Ansichten
  for (const tab of ['Codebuch', 'Segmente', 'Matrix', 'Landkarte', 'Intercoder']) await page.locator('.view-tab', { hasText: tab }).click();
  await expect(page.locator('.view').first()).toBeVisible();

  expect(violations).toEqual([]);
  expect(errors).toEqual([]);
});

test('rein lokal: Verbindungen zu anderen Rechnern sperrt die Content-Security-Policy', async ({ page }) => {
  const violations = await watchViolations(page);
  await page.goto(PREVIEW);
  const blocked = await page.evaluate(async () => {
    try {
      await fetch('https://example.org/');
      return false;
    } catch {
      return true;
    }
  });
  expect(blocked).toBe(true);
  await expect.poll(() => violations).toContainEqual(expect.stringMatching(/^connect-src https:\/\/example\.org/));
});
