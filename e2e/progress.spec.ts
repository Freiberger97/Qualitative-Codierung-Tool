import { test, expect } from '@playwright/test';
import { collectErrors, newProject } from './helpers';

const TEXT = ['I: Wie war der Anfang?', 'B: Schwierig, ehrlich gesagt.', 'I: Und heute?', 'B: Viel besser.', 'B: Ich habe Routinen.'].join('\n');

test('Codierfortschritt: nächste uncodierte Stelle, Abdeckung und „fertig codiert“', async ({ page }) => {
  const errors = collectErrors(page);
  await newProject(page);
  await page.getByTitle('Dokument aus eingefügtem Text erstellen').click();
  await page.locator('.modal textarea').fill(TEXT);
  await page.getByRole('button', { name: 'Erstellen', exact: true }).click();
  await expect(page.locator('.para')).toHaveCount(5);
  await expect(page.locator('.doc-coverage')).toContainText('0 % codiert');

  // Alt+N markiert die erste Antwort – ohne „B:“ – und überspringt Interviewer-Fragen
  await page.keyboard.press('Alt+n');
  await expect(page.locator('.quick-code .qc-snippet')).toHaveText('„Schwierig, ehrlich gesagt.“');
  await page.keyboard.type('Erleben');
  await page.keyboard.press('Enter');
  await expect(page.locator('.stripe')).toHaveCount(1);
  await expect(page.locator('.doc-coverage')).toContainText('33 % codiert');

  // direkt weiter: nächste Antwort, per Knopf die übernächste
  await page.keyboard.press('Alt+n');
  await expect(page.locator('.quick-code .qc-snippet')).toHaveText('„Viel besser.“');
  await page.keyboard.press('Enter'); // zuletzt verwendeter Code steht oben
  await expect(page.locator('.stripe')).toHaveCount(2);
  await page.getByRole('button', { name: 'Nächste uncodierte Stelle' }).click();
  await expect(page.locator('.quick-code .qc-snippet')).toHaveText('„Ich habe Routinen.“');
  await page.keyboard.press('Enter');
  await expect(page.locator('.doc-coverage')).toContainText('100 % codiert');
  await page.keyboard.press('Alt+n');
  await expect(page.locator('.toast', { hasText: 'Alle Absätze dieses Dokuments sind codiert.' })).toBeVisible();

  // als fertig markieren: Haken in der Dokumentliste, Zähler, Detailbereich; rückgängig machbar
  await page.getByRole('button', { name: 'Fertig codiert', exact: true }).click();
  await expect(page.locator('.doc-row .doc-done.mine')).toBeVisible();
  await expect(page.locator('.done-count')).toHaveText('✓ 1/1');
  await page.locator('.doc-row').click();
  await expect(page.getByLabel('Von mir fertig codiert')).toBeChecked();
  await page.getByLabel('Von mir fertig codiert').uncheck();
  await expect(page.locator('.doc-row .doc-done')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.doc-coverage')).toContainText('100 % codiert');
  expect(errors).toEqual([]);
});
