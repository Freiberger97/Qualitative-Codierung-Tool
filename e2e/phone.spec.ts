import { test, expect } from '@playwright/test';
import { collectErrors, openSample } from './helpers';

test.use({ hasTouch: true, viewport: { width: 390, height: 800 } });

test('Handy: Seitenleiste als Schublade, Text in voller Breite', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);

  // Dokumente und Codes sind zunächst ausgeblendet, der Text füllt die Breite
  await expect(page.locator('.sidebar-drawer')).toHaveCount(0);
  await expect(page.locator('.para').first()).toBeVisible();
  const width = await page.locator('.para').first().evaluate((el) => el.getBoundingClientRect().width);
  expect(width).toBeGreaterThan(330);
  // nichts ragt seitlich über den Bildschirm hinaus
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // Schublade öffnen: Dokumentliste und Codesystem sind erreichbar
  const toggle = page.getByRole('button', { name: 'Dokumente und Codes' });
  await toggle.tap();
  const drawer = page.getByRole('dialog', { name: 'Dokumente und Codes' });
  await expect(drawer).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(drawer.locator('.code-row').first()).toBeVisible();
  const docs = drawer.locator('.doc-row');
  expect(await docs.count()).toBeGreaterThan(1);

  // ein Dokument wählen schließt die Schublade und zeigt den Text
  const second = (await docs.nth(1).locator('.doc-name').textContent())!;
  await docs.nth(1).tap();
  await expect(page.locator('.sidebar-drawer')).toHaveCount(0);
  await expect(page.locator('.doc-row.active')).toHaveCount(0); // Liste ist wieder ausgeblendet
  await expect(page.locator('.viewer')).toContainText(second.slice(0, 12));

  // Tippen neben die Schublade schließt sie ebenfalls
  await toggle.tap();
  await expect(drawer).toBeVisible();
  await page.locator('.drawer-backdrop').tap({ position: { x: 380, y: 400 } });
  await expect(page.locator('.sidebar-drawer')).toHaveCount(0);

  // Ansichtswechsel bleibt bedienbar: alle Reiter passen in die Breite oder lassen sich schieben
  await page.locator('.view-tab').nth(1).tap();
  await expect(page.locator('.view-tab').nth(1)).toHaveClass(/active/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  expect(errors).toEqual([]);
});

test('Handy: Dialoge bleiben auch bei langen Dateinamen im Bildschirm', async ({ page }) => {
  const errors = collectErrors(page);
  // Sicherungsdatei ohne Dateidialog: eine echte Datei im privaten Speicher des Browsers
  await page.addInitScript(() => {
    (window as unknown as { showSaveFilePicker: () => Promise<FileSystemFileHandle> }).showSaveFilePicker = async () =>
      (await navigator.storage.getDirectory()).getFileHandle('Beispiel__Erleben_von_Homeoffice_Langer_Dateiname.qcproj', { create: true });
  });
  await openSample(page);
  await page.locator('.brand').tap();
  await page.locator('.menu-item', { hasText: 'Sicherungen & Wiederherstellung' }).tap();
  await page.locator('.modal button', { hasText: 'Datei wählen' }).tap();
  await expect(page.locator('.modal')).toContainText('Beispiel__Erleben_von_Homeoffice_Langer_Dateiname.qcproj');

  // der Dateiname hat keine Trennstelle – der Dialog darf deshalb nicht breiter als der Bildschirm werden
  const box = (await page.locator('.modal').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  const body = page.locator('.modal-body');
  expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await expect(page.locator('.modal button', { hasText: 'Trennen' })).toBeInViewport();
  await page.locator('.modal-header button').tap();
  await expect(page.locator('.modal')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Handy: Schnellcodier-Fenster bleibt im Bild, Antippen zeigt die Codierungen einer Stelle', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  const view = (await page.locator('.viewer-scroll').boundingBox())!;

  // Absatz über seine Nummer markieren: Auf dem kleinen Bildschirm passt das Fenster weder über noch
  // unter jede Markierung – Suchfeld, Liste und Fußzeile müssen trotzdem sichtbar und bedienbar sein
  for (const index of [0, 4, 7]) {
    const pnum = page.locator('.para').nth(index).locator('.pnum');
    await pnum.scrollIntoViewIfNeeded();
    await pnum.tap();
    const qc = page.locator('.quick-code');
    await expect(qc.locator('.qc-item').first()).toBeVisible();
    await page.waitForTimeout(200); // Einblend-Animation
    const box = (await qc.boundingBox())!;
    expect(box.y, `Absatz ${index + 1}: oberer Rand`).toBeGreaterThanOrEqual(view.y - 1);
    expect(box.y + box.height, `Absatz ${index + 1}: unterer Rand`).toBeLessThanOrEqual(view.y + view.height + 1);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    // die Schaltflächen der Fußzeile ragen nicht seitlich aus dem Fenster
    for (const b of await qc.locator('.qc-foot button').all()) {
      const r = (await b.boundingBox())!;
      expect(r.x + r.width, `Absatz ${index + 1}: Fußzeile`).toBeLessThanOrEqual(box.x + box.width + 0.5);
    }
    // auf dem Handy öffnet sich die Bildschirmtastatur nicht von selbst
    expect(await page.evaluate(() => !!document.activeElement?.closest('.quick-code'))).toBe(false);
    await qc.getByRole('button', { name: 'Schließen' }).tap();
    await expect(qc).toHaveCount(0);
  }

  // Antippen einer codierten Stelle ersetzt den Rechtsklick: Menü mit den Codierungen dort
  const coded = page.locator('.doc-text .tx[class*=" s-"]').first();
  await coded.scrollIntoViewIfNeeded();
  await coded.tap();
  const menu = page.locator('.menu');
  await expect(menu.locator('.menu-header')).toHaveText('Codierungen an dieser Stelle');
  // „entfernen“ ist lesbar: rote Schrift, keine rote Fläche
  const remove = menu.locator('.menu-item.danger').first();
  await expect(remove).toContainText('entfernen');
  const colors = await remove.evaluate((el) => {
    const c = getComputedStyle(el);
    return { text: c.color, bg: c.backgroundColor };
  });
  expect(colors.bg).not.toBe(colors.text);

  // Tippen neben das Menü schließt es – auch wenn dort wieder codierter Text liegt
  const other = page.locator('.doc-text .tx[class*=" s-"]').nth(3);
  await other.tap({ position: { x: 3, y: 3 } });
  await expect(menu).toHaveCount(0);

  // Langes Drücken meldet Android zusätzlich als Rechtsklick: Dann erscheint kein zweites Menü,
  // und die Markierung des Systems (für das Schnellcodier-Fenster) wird nicht unterdrückt
  const prevented = await coded.evaluate((el) => !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 400 })));
  expect(prevented).toBe(false);
  await expect(menu).toHaveCount(0);

  expect(errors).toEqual([]);
});
