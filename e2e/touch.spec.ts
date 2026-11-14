import { test, expect } from '@playwright/test';
import { collectErrors, openSample } from './helpers';

test.use({ hasTouch: true, viewport: { width: 1180, height: 820 } });

test('Tablet: per Touch markieren und codieren, langes Drücken, Auswahlmodus', async ({ page }) => {
  const errors = collectErrors(page);
  await openSample(page);
  const stripes = await page.locator('.stripe').count();

  // Markieren per Finger: kein mouseup, nur selectionchange
  const para = page.locator('.para').nth(4).locator('.ptext');
  await para.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true });
  await page.evaluate(() => {
    const el = document.querySelectorAll('.para')[4].querySelector('.ptext')!;
    const r = document.createRange();
    r.selectNodeContents(el);
    const s = getSelection()!;
    s.removeAllRanges();
    s.addRange(r);
  });
  await expect(page.locator('.quick-code')).toBeVisible();
  // keine Bildschirmtastatur: das Suchfeld ist nicht fokussiert
  expect(await page.evaluate(() => document.activeElement?.tagName === 'INPUT' && !!document.activeElement.closest('.quick-code'))).toBe(false);
  await page.locator('.quick-code .qc-item').first().tap();
  await expect(page.locator('.stripe')).toHaveCount(stripes + 1);

  // langes Drücken auf einen Code öffnet sein Menü
  const row = page.locator('.code-row', { hasText: 'Isolation' });
  const box = (await row.boundingBox())!;
  await row.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: box.x + 40, clientY: box.y + 10, isPrimary: true });
  await expect(page.locator('.menu')).toBeVisible({ timeout: 2000 });
  await page.locator('.menu-item', { hasText: 'Mehrere auswählen' }).tap();
  await expect(page.locator('.multi-banner')).toContainText('Auswahlmodus: 1 Code ausgewählt');
  await page.locator('.code-row', { hasText: 'Bewegungsmangel' }).tap();
  await expect(page.locator('.multi-banner')).toContainText('2 Codes ausgewählt');
  await expect(page.locator('.inspector')).toContainText('2 Codes ausgewählt');
  await page.locator('.code-row', { hasText: 'Isolation' }).tap();
  await expect(page.locator('.multi-banner')).toContainText('1 Code ausgewählt');
  await page.locator('.multi-banner button', { hasText: 'Fertig' }).tap();
  await expect(page.locator('.multi-banner')).toHaveCount(0);
  expect(errors).toEqual([]);
});
