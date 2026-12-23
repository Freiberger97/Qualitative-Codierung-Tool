import { test, expect, type Page, type Route } from '@playwright/test';
import { collectErrors, openSample } from './helpers';

/** Simulierter OpenAI-kompatibler Dienst (wie Ollama oder ein Hochschul-Dienst) */
async function fakeLlm(page: Page, log: string[]) {
  await page.route('https://llm.test/v1/chat/completions', async (route: Route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = route.request().postDataJSON() as { model: string; messages: { role: string; content: string }[] };
    const system = body.messages[0].content;
    const user = body.messages[1].content;
    log.push(system.split('.')[0]);
    let content: string;
    if (user.includes('Antworte nur mit dem Wort OK')) content = 'OK';
    else if (system.includes('Ordne Textstellen')) content = '```json\n{"suggestions":[{"code":"Isolation","reason":"Gefühl, allein zu sein"}],"newCode":""}\n```';
    else if (system.includes('Finde Textstellen')) {
      // die ersten beiden Absätze des Pakets vorschlagen, einen davon mit Zitat
      const nums = [...user.matchAll(/^\[(\d+)\] (.*)$/gm)].slice(0, 2);
      const matches = nums.map((m, i) => ({ paragraph: Number(m[1]), quote: i === 0 ? m[2].split(' ').slice(2, 6).join(' ') : '', reason: 'passt zur Definition' }));
      content = JSON.stringify({ matches });
    } else if (system.includes('Kategoriendefinitionen'))
      content = JSON.stringify({
        definition: 'Äußerungen über fehlende soziale Einbindung im Arbeitsalltag.',
        codingRules: 'Nur codieren, wenn die Person sich selbst betroffen zeigt.',
        anchorExample: 'Ich fühle mich oft isoliert.',
      });
    else if (system.includes('fallbezogene thematische Zusammenfassungen'))
      content = JSON.stringify({ summary: 'Leidet unter langem Sitzen und fehlender Bewegung (Abs. 7).' });
    else content = '{}';
    await route.fulfill({
      status: 200,
      headers: { ...cors, 'content-type': 'application/json' },
      body: JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }),
    });
  });
}
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };

test('KI-Assistenz mit eigenem Dienst: einrichten, Codes vorschlagen, Stellen prüfen, Definition entwerfen', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  const calls: string[] = [];
  await fakeLlm(page, calls);
  await openSample(page);

  // ohne Einrichtung gibt es keine KI-Knöpfe
  await page.locator('.para').nth(1).locator('.ptext').click({ clickCount: 3 });
  await expect(page.locator('.quick-code')).toBeVisible();
  await expect(page.locator('.quick-code').getByRole('button', { name: 'KI', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // einrichten
  await page.locator('.brand').click();
  await page.locator('.menu-item', { hasText: 'KI-Assistenz' }).click();
  await page.getByLabel('Adresse (bis einschließlich /v1)').fill('https://llm.test/v1');
  await page.getByLabel('Modell').fill('test-modell');
  await page.getByRole('button', { name: 'Verbindung testen' }).click();
  await expect(page.locator('.modal .ok-text')).toContainText('Verbindung steht');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);

  // Codes für eine Markierung vorschlagen – erst nach Freigabe für das Projekt
  const stripes = await page.locator('.stripe').count();
  await page.locator('.para').nth(1).locator('.ptext').click({ clickCount: 3 });
  await page.locator('.quick-code').getByRole('button', { name: 'KI', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Texte an den KI-Dienst senden?' })).toContainText('llm.test (test-modell)');
  await page.getByRole('button', { name: 'Für dieses Projekt erlauben' }).click();
  const suggestion = page.locator('.qc-ai-item', { hasText: 'Isolation' });
  await expect(suggestion).toBeVisible();
  await expect(suggestion).toContainText('Gefühl, allein zu sein');
  await suggestion.click();
  await expect(page.locator('.stripe')).toHaveCount(stripes + 1);

  // Stellen finden: Vorschläge prüfen, einen abwählen, Rest übernehmen
  await page.locator('.code-row', { hasText: 'Isolation' }).first().click({ button: 'right' });
  await page.locator('.menu-item', { hasText: 'Mit KI Stellen finden' }).click();
  await expect(page.locator('.modal')).toContainText(/Geschätzt ≈ [\d.]+ Token Eingabe/);
  await expect(page.locator('.modal')).toContainText('lokale Modelle (z. B. Ollama) kosten nichts');
  await page.getByRole('button', { name: 'Stellen suchen' }).click();
  const items = page.locator('.autocode-list li');
  await expect(items.first()).toBeVisible();
  const total = await items.count();
  expect(total).toBeGreaterThan(0);
  // Esc verwirft ungeprüfte Vorschläge nicht ohne Rückfrage
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Vorschläge verwerfen?' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(items.first()).toBeVisible();
  await items.first().locator('input[type=checkbox]').uncheck();
  const before = await page.locator('.stripe').count();
  await page.getByRole('button', { name: /Stellen? codieren/ }).click();
  await expect(page.locator('.toast', { hasText: /codiert/ })).toBeVisible();
  // „Rückgängig“ nimmt die Codierungen zurück, nicht nur den Logbuch-Eintrag dazu
  await expect.poll(() => page.locator('.stripe').count()).toBeGreaterThan(before);
  await page.locator('.toast', { hasText: /codiert/ }).getByRole('button', { name: 'Rückgängig' }).click();
  await expect(page.locator('.stripe')).toHaveCount(before);
  await page.keyboard.press('Control+y');
  await expect.poll(() => page.locator('.stripe').count()).toBeGreaterThan(before);

  // Definition entwerfen und übernehmen
  await page.locator('.code-row', { hasText: 'Isolation' }).first().click({ button: 'right' });
  await page.locator('.menu-item', { hasText: 'Definition mit KI entwerfen' }).click();
  await expect(page.locator('.ai-draft textarea').first()).toHaveValue(/fehlende soziale Einbindung/);
  await page.getByRole('button', { name: 'Übernehmen' }).click();
  await page.locator('.code-row', { hasText: 'Isolation' }).first().click();
  await expect(page.locator('.inspector-body')).toContainText('fehlende soziale Einbindung');

  // Themenmatrix: Zusammenfassung entwerfen (leere Zelle → direkt eingefügt)
  await page.locator('.view-tab', { hasText: 'Themen' }).click();
  await page.locator('.theme-grid tbody tr').nth(1).locator('td').nth(2).click();
  await expect(page.locator('.theme-summary textarea')).toHaveValue('');
  await page.locator('.theme-summary .link', { hasText: 'KI-Entwurf' }).click();
  // der Entwurf wird erst gezeigt, dann eingefügt – auch in eine leere Zelle
  await expect(page.locator('.modal .ai-draft-preview')).toContainText('fehlender Bewegung');
  await page.locator('.modal button', { hasText: 'Einfügen' }).click();
  await expect(page.locator('.theme-summary textarea')).toHaveValue(/fehlender Bewegung \(Abs\. 7\)/);

  // Logbuch dokumentiert Freigabe und Vorcodierung
  await page.locator('.view-tab', { hasText: 'Memos' }).click();
  await page.locator('.segmented button', { hasText: 'Logbuch' }).click();
  const log = page.locator('.log-entry textarea');
  await expect(log.first()).toBeVisible();
  const values = await log.evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value).join('\n'));
  expect(values).toContain('KI-Assistenz für dieses Projekt freigegeben: llm.test (test-modell)');
  expect(values).toMatch(new RegExp(`KI-Vorcodierung .*: ${total - 1} von ${total} Vorschlägen`));
  expect(values).toContain('Definition von „Isolation“ mit KI-Entwurf überarbeitet');
  expect(calls.length).toBeGreaterThanOrEqual(4);
  expect(errors).toEqual([]);
});

test('KI-Definitionsentwurf ist bei fremder Sperre des Kategoriensystems gesperrt', async ({ page }) => {
  const errors = collectErrors(page);
  const calls: string[] = [];
  await fakeLlm(page, calls);
  await openSample(page);
  await page.locator('.brand').click();
  await page.locator('.menu-item', { hasText: 'KI-Assistenz' }).click();
  await page.getByLabel('Adresse (bis einschließlich /v1)').fill('https://llm.test/v1');
  await page.getByLabel('Modell').fill('test-modell');
  await page.getByRole('button', { name: 'Speichern' }).click();
  // Sperre setzen, dann als andere Person öffnen
  await page.getByRole('button', { name: 'Weitere Optionen' }).click();
  await page.locator('.menu-item', { hasText: 'Kategoriensystem sperren' }).click();
  await page.locator('.modal input').fill('Leitung');
  await page.keyboard.press('Enter');
  await page.locator('.modal button.primary', { hasText: 'Sperren' }).click();
  await page.evaluate(() => localStorage.setItem('qualicode:participant', JSON.stringify({ id: 'andere-person', name: 'Ben' })));
  await page.reload();
  await expect(page.locator('.code-panel .codebook-lock.foreign')).toBeVisible();
  await page.locator('.code-row', { hasText: 'Isolation' }).first().click({ button: 'right' });
  await expect(page.locator('.menu-item', { hasText: 'Definition mit KI entwerfen' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.locator('.code-row', { hasText: 'Isolation' }).first().click();
  await expect(page.locator('.inspector-body button', { hasText: 'Definition entwerfen' })).toBeDisabled();
  expect(calls).toEqual([]);
  expect(errors).toEqual([]);
});
