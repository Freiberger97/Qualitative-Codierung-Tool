import { test, expect, type Page } from '@playwright/test';
import { collectErrors, newProject } from './helpers';

/** Kurze WAV-Datei (leiser Sinuston) als Testaufnahme */
function wav(seconds: number): Buffer {
  const rate = 8000;
  const n = rate * seconds;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 220) * 800), 44 + i * 2);
  return buf;
}

const VTT = `WEBVTT

00:00:01.000 --> 00:00:04.000
<v Interviewerin>Wie erleben Sie das Homeoffice?</v>

00:00:07.300 --> 00:00:12.000
<v Befragte>Ruhiger, aber manchmal einsam.</v>

00:00:12.500 --> 00:00:18.000
<v Interviewerin>Und die Erreichbarkeit?</v>
`;

const audioTime = (page: Page) => page.locator('.viewer audio').evaluate((a: HTMLAudioElement) => a.currentTime);

test('Aufnahme mit Transkript: Zeitmarken, Segmente abspielen, Transkribieren', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await newProject(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTitle(/^Dokumente importieren/).click()]);
  await chooser.setFiles([
    { name: 'Interview 1.wav', mimeType: 'audio/wav', buffer: wav(20) },
    { name: 'Interview 1.vtt', mimeType: 'text/vtt', buffer: Buffer.from(VTT) },
  ]);
  // Aufnahme und gleichnamiges Transkript ergeben ein Dokument
  await expect(page.locator('.doc-row')).toHaveCount(1);
  await expect(page.locator('.viewer h2')).toHaveText('Interview 1');
  await expect(page.locator('.para')).toHaveCount(3);
  await expect(page.locator('.para').nth(1)).toContainText('Befragte: Ruhiger, aber manchmal einsam. #00:00:12-5#');
  const audio = page.locator('.viewer audio');
  await expect(audio).toBeVisible();
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.readyState)).toBeGreaterThan(0);

  // Zeitmarke anklicken → Aufnahme springt dorthin
  await page.locator('.para').nth(0).locator('.tx.ts').last().click();
  await expect.poll(() => audioTime(page)).toBeGreaterThanOrEqual(7.2);
  await audio.evaluate((a: HTMLAudioElement) => a.pause());
  // der Absatz nach der Marke wird als aktueller hervorgehoben
  await expect(page.locator('.para.playing')).toContainText('Befragte');

  // Antwort codieren; in der Segmentliste steht die Zeit, Klick spielt genau diese Stelle
  await page.locator('.para').nth(1).locator('.pnum').click();
  await expect(page.locator('.quick-code')).toBeVisible();
  await page.keyboard.type('Einsamkeit');
  await page.keyboard.press('Enter');
  await expect(page.locator('.stripe')).toHaveCount(1);
  await audio.evaluate((a: HTMLAudioElement) => (a.currentTime = 0));
  await page.locator('.stripe').first().click();
  await expect(page.locator('.seg-time')).toContainText('0:07–0:12');
  await page.locator('.view-tab', { hasText: 'Segmente' }).click();
  await page.locator('.check-row', { hasText: 'Einsamkeit' }).first().locator('input').check();
  const badge = page.locator('.seg-time-badge');
  await expect(badge).toHaveText('▶ 0:07–0:12');
  await badge.click();
  await expect(page.locator('.viewer audio')).toBeVisible();
  await expect.poll(() => audioTime(page)).toBeGreaterThanOrEqual(7.2);
  await page.locator('.viewer audio').evaluate((a: HTMLAudioElement) => a.pause());

  // Transkribieren: Enter setzt eine Zeitmarke ans Absatzende
  await page.getByRole('button', { name: 'Audio und Video' }).click();
  await page.locator('.menu-item', { hasText: 'Transkribieren …' }).click();
  const area = page.locator('.transcribe-text');
  await expect(area).toBeFocused();
  await page.locator('.modal audio').evaluate((a: HTMLAudioElement) => (a.currentTime = 19));
  await area.press('Control+End');
  await area.press('Enter');
  await page.keyboard.type('Befragte: Gut, meistens.');
  await area.press('Enter');
  await expect(area).toHaveValue(/Befragte: Gut, meistens\. #00:00:19-0#\n$/);
  // Esc mit ungesicherten Änderungen fragt nach
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Änderungen verwerfen?' })).toBeVisible();
  await page.getByRole('button', { name: 'Abbrechen' }).last().click();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.locator('.para')).toHaveCount(4);
  await expect(page.locator('.stripe')).toHaveCount(1); // Codierung bleibt erhalten

  // nach dem Neuladen ist die Aufnahme noch da (IndexedDB)
  await page.reload();
  await expect(page.locator('.viewer audio')).toBeVisible();

  // auf einem anderen Gerät fehlt die Datei → verknüpfen
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const req = indexedDB.open('qualicode-media');
        req.onsuccess = () => {
          const tx = req.result.transaction('files', 'readwrite');
          tx.objectStore('files').clear();
          tx.oncomplete = () => resolve();
        };
      }),
  );
  await page.reload();
  await expect(page.locator('.media-bar.missing')).toContainText('Interview 1.wav');
  const [chooser2] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.media-bar.missing button').click()]);
  await chooser2.setFiles({ name: 'Interview 1.wav', mimeType: 'audio/wav', buffer: wav(20) });
  await expect(page.locator('.viewer audio')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Transkribieren: ungesicherter Text übersteht das Neuladen als Entwurf', async ({ page }) => {
  const errors = collectErrors(page);
  page.on('dialog', (d) => void d.accept()); // Rückfrage beim Verlassen bestätigen
  await newProject(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTitle(/^Dokumente importieren/).click()]);
  await chooser.setFiles([{ name: 'Gespräch.wav', mimeType: 'audio/wav', buffer: wav(5) }]);
  await expect(page.locator('.viewer audio')).toBeVisible();
  await page.getByRole('button', { name: 'Audio und Video' }).click();
  await page.locator('.menu-item', { hasText: 'Transkribieren …' }).click();
  await page.locator('.transcribe-text').fill('I: Erste Frage, noch nicht gespeichert.');
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(page.locator('.viewer audio')).toBeVisible();
  await page.getByRole('button', { name: 'Audio und Video' }).click();
  await page.locator('.menu-item', { hasText: 'Transkribieren …' }).click();
  await expect(page.locator('.transcribe-draft')).toContainText('Ungesicherter Entwurf');
  await page.locator('.transcribe-draft').getByRole('button', { name: 'Wiederherstellen' }).click();
  await expect(page.locator('.transcribe-text')).toHaveValue('I: Erste Frage, noch nicht gespeichert.');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.locator('.para')).toContainText(['I: Erste Frage, noch nicht gespeichert.']);
  // nach dem Speichern gibt es keinen Entwurf mehr
  await page.getByRole('button', { name: 'Audio und Video' }).click();
  await page.locator('.menu-item', { hasText: 'Transkribieren …' }).click();
  await expect(page.locator('.transcribe-text')).toHaveValue('I: Erste Frage, noch nicht gespeichert.');
  await expect(page.locator('.transcribe-draft')).toHaveCount(0);
  expect(errors).toEqual([]);
});
