import { test, expect } from '@playwright/test';
import { collectErrors, newProject, codeTree, typeCodes, openSample } from './helpers';

test('Codesystem per Tastatur anlegen, Text einfügen und codieren', async ({ page }) => {
  const errors = collectErrors(page);
  await newProject(page);
  await typeCodes(page, [
    ['Arbeit', 0],
    ['Arbeitszeit', 1],
    ['Arbeitsort', 0],
    ['Homeoffice', 1],
    ['Familie', -2],
  ]);
  await expect.poll(() => codeTree(page)).toEqual(['1:Arbeit', '2:Arbeitszeit', '2:Arbeitsort', '3:Homeoffice', '1:Familie']);

  await page.getByTitle('Dokument aus eingefügtem Text erstellen').click();
  await page.locator('.modal textarea').fill('Erste Zeile über Arbeitszeit.\nZweite Zeile: Ich arbeite gern im Homeoffice.\nDritte Zeile.');
  await page.getByRole('button', { name: 'Erstellen', exact: true }).click();
  await expect(page.locator('.para')).toHaveCount(3);

  // Markieren → Schnellfenster → Code tippen → Enter
  await page.locator('.para').nth(1).locator('.ptext').click({ clickCount: 3 });
  await expect(page.locator('.quick-code')).toBeVisible();
  await page.keyboard.type('Homeo');
  await page.keyboard.press('Enter');
  await expect(page.locator('.stripe')).toHaveCount(1);
  await expect(page.locator('.stripe-label')).toHaveText(/Homeoffice/);

  // Markieren → Code im Baum anklicken
  await page.locator('.para').nth(0).locator('.ptext').click({ clickCount: 3 });
  await page.locator('.code-row', { hasText: 'Arbeitszeit' }).click();
  await expect(page.locator('.stripe')).toHaveCount(2);

  // Rückgängig
  await page.locator('.code-tree').focus();
  await page.keyboard.press('Control+z');
  await expect(page.locator('.stripe')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('Codes per Drag & Drop umsortieren, zusammenführen und löschen', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.getByRole('button', { name: 'Weitere Optionen' }).click();
  await page.locator('.menu-item', { hasText: 'Nur Hauptkategorien' }).click();
  await page.dragAndDrop('.code-row:has-text("Bewertung Homeoffice")', '.code-row:has-text("Arbeitsorganisation")', { targetPosition: { x: 100, y: 3 } });
  await expect.poll(async () => (await codeTree(page))[0]).toBe('1:Bewertung Homeoffice');

  // Zusammenführen über das Kontextmenü
  await page.getByRole('button', { name: 'Weitere Optionen' }).click();
  await page.locator('.menu-item', { hasText: 'Alle aufklappen' }).click();
  await page.locator('.code-row:has-text("negativ")').click({ button: 'right' });
  await page.locator('.menu-item', { hasText: 'Zusammenführen mit' }).click();
  await page.keyboard.type('ambivalent');
  await page.keyboard.press('Enter');
  await expect(page.locator('.code-row .code-name', { hasText: /^negativ$/ })).toHaveCount(0);

  // Löschen mit Rückfrage: Subcodes behalten
  await page.locator('.code-row:has-text("Führung & Vertrauen")').click();
  await page.keyboard.press('Delete');
  await page.locator('.choice', { hasText: 'Nur diesen Code löschen' }).click();
  await expect.poll(async () => (await codeTree(page)).filter((x) => /Vertrauensbasierte|Kontrolle/.test(x))).toEqual([
    '2:Vertrauensbasierte Führung',
    '2:Kontrolle / Misstrauen',
  ]);
  expect(errors).toEqual([]);
});

test('Gliederung einfügen legt eine Hierarchie an', async ({ page }) => {
  await openSample(page);
  await page.locator('.code-row:has-text("Belastungen")').first().click();
  await page.getByRole('button', { name: 'Gliederung einfügen' }).first().click();
  await page.locator('.modal textarea').fill('Psychisch :: Stress, Erschöpfung\n  Stress\n  Erschöpfung\nKörperlich');
  await page.locator('.modal select').selectOption({ index: 1 });
  await page.locator('.modal button.primary').click();
  await expect.poll(async () => (await codeTree(page)).filter((x) => /Psychisch|Stress$|Erschöpfung|Körperlich/.test(x))).toEqual([
    '2:Psychisch',
    '3:Stress',
    '3:Erschöpfung',
    '2:Körperlich',
  ]);
});

test('Mehrfachauswahl: mehrere Codes ziehen, zusammenführen und löschen', async ({ page }) => {
  const errors = collectErrors(page);
  // genug Höhe, damit der ganze Codebaum ohne Scrollen sichtbar ist (Ziehen am Rand scrollt die Liste)
  await page.setViewportSize({ width: 1280, height: 1100 });
  await openSample(page);
  const row = (name: string) => page.locator('.code-row', { has: page.locator('.code-name', { hasText: new RegExp(`^${name}$`) }) });

  // Strg/⌘-Klick: zwei Codes auswählen und gemeinsam in eine andere Kategorie ziehen
  await row('Isolation').click();
  await row('Bewegungsmangel').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.multi-banner')).toContainText('2 Codes ausgewählt');
  await expect(page.locator('.inspector')).toContainText('2 Codes ausgewählt');
  await page.dragAndDrop('.code-row:has-text("Isolation")', '.code-row:has-text("Ressourcen & Bewältigung")');
  await expect
    .poll(async () => {
      const t = await codeTree(page);
      const i = t.indexOf('1:Ressourcen & Bewältigung');
      return t.slice(i, i + 6);
    })
    .toEqual([
      '1:Ressourcen & Bewältigung',
      '2:Routinen & Rituale',
      '2:Selbstorganisation',
      '2:Pausen & Bewegung',
      '2:Isolation',
      '2:Bewegungsmangel',
    ]);

  // Umschalt-Klick: Bereich wählen, mit Strg+M in einen der ausgewählten Codes zusammenführen
  await row('positiv').click();
  await row('ambivalent').click({ modifiers: ['Shift'] });
  await expect(page.locator('.multi-banner')).toContainText('3 Codes ausgewählt');
  await page.keyboard.press('ControlOrMeta+m');
  await page.keyboard.type('positiv');
  await page.keyboard.press('Enter');
  await expect(row('negativ')).toHaveCount(0);
  await expect(row('ambivalent')).toHaveCount(0);
  await expect(row('positiv')).toHaveCount(1);
  await expect(page.locator('.multi-banner')).toHaveCount(0);

  // Mehrere löschen mit Rückfrage, dann rückgängig
  await row('Isolation').click();
  await row('Bewegungsmangel').click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('Delete');
  await expect(page.locator('.modal')).toContainText('2 Codes löschen?');
  await page.locator('.modal button.danger').click();
  await expect(row('Isolation')).toHaveCount(0);
  await expect(row('Bewegungsmangel')).toHaveCount(0);
  await page.locator('.code-tree').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(row('Isolation')).toHaveCount(1);
  await expect(row('Bewegungsmangel')).toHaveCount(1);

  // Esc hebt die Auswahl auf
  await row('Isolation').click();
  await row('Routinen & Rituale').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.multi-banner')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.multi-banner')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Kategoriensystem sperren: andere codieren weiter, ändern aber keine Codes', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  await page.getByRole('button', { name: 'Weitere Optionen' }).click();
  await page.locator('.menu-item', { hasText: 'Kategoriensystem sperren' }).click();
  await page.locator('.modal input').fill('Prof. Leitung');
  await page.keyboard.press('Enter');
  await page.locator('.modal button.primary', { hasText: 'Sperren' }).click();
  await expect(page.locator('.code-panel .codebook-lock')).toBeVisible();
  await expect(page.locator('.code-panel .codebook-lock')).not.toHaveClass(/foreign/);

  // eine andere Person (anderer Browser) öffnet dasselbe Projekt
  await page.evaluate(() => localStorage.setItem('qualicode:participant', JSON.stringify({ id: 'andere-person', name: 'Ben' })));
  await page.reload();
  await expect(page.locator('.code-panel .codebook-lock.foreign')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Neuer Code' }).first()).toBeDisabled();
  await page.locator('.code-row', { hasText: 'Isolation' }).click();
  await page.keyboard.press('F2');
  await page.keyboard.type('Umbenannt');
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast', { hasText: 'gesperrt' })).toBeVisible();
  await expect(page.locator('.code-row .code-name', { hasText: /^Isolation$/ })).toBeVisible();
  // codieren funktioniert
  const before = await page.locator('.stripe').count();
  await page.locator('.para').nth(1).locator('.ptext').click({ clickCount: 3 });
  await expect(page.locator('.quick-code')).toBeVisible();
  await page.keyboard.type('Isolation');
  await expect(page.locator('.quick-code')).not.toContainText('als neuen Code');
  await page.keyboard.press('Enter');
  await expect(page.locator('.stripe')).toHaveCount(before + 1);
  // Logbuch vermerkt die Sperre
  await page.locator('.view-tab', { hasText: 'Memos' }).click();
  await page.locator('.segmented button', { hasText: 'Logbuch' }).click();
  await expect(page.locator('.log-entry textarea').first()).toHaveValue(/Kategoriensystem gesperrt \(Prof\. Leitung\)/);
  expect(errors).toEqual([]);
});
