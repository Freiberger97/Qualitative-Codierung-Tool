import { expect, type Page, type BrowserContext } from '@playwright/test';

/** Fehler im Browser sammeln – jeder Test prüft am Ende, dass keine aufgetreten sind. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    // erwartete HTTP-Fehler (z. B. absichtliche 404 im nachgebauten Drive) protokolliert der Browser selbst
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(`console: ${m.text()}`);
  });
  return errors;
}

export async function openSample(page: Page) {
  await page.goto('/');
  await page.locator('.start-card', { hasText: 'Beispielprojekt' }).click();
  await expect(page.locator('.project-name')).toHaveText(/Beispiel/);
}

export async function newProject(page: Page, name = 'Testprojekt') {
  await page.goto('/');
  await page.locator('.start-card.primary').click();
  await page.locator('.modal input').fill(name);
  await page.keyboard.press('Enter');
  await expect(page.locator('.project-name')).toHaveText(name);
}

export const codeTree = (page: Page) =>
  page.locator('.code-row').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-level')}:${e.querySelector('.code-name')?.textContent}`));

/**
 * Schnelleingabe wie in einem Outliner: je Eintrag Name tippen, dann um
 * `indent` Ebenen ein- (positiv, Tab) oder ausrücken (negativ, Umschalt+Tab), Enter.
 */
export async function typeCodes(page: Page, steps: [name: string, indent: number][]) {
  await page.getByRole('button', { name: 'Neuer Code' }).first().click();
  for (const [name, indent] of steps) {
    await page.keyboard.type(name);
    for (let i = 0; i < Math.abs(indent); i++) await page.keyboard.press(indent > 0 ? 'Tab' : 'Shift+Tab');
    await page.keyboard.press('Enter');
  }
  await page.keyboard.press('Enter'); // leere Zeile beendet die Eingabe
}

/** Markiert einen Absatz per Dreifachklick und vergibt im Schnellfenster einen Code. */
export async function codeParagraph(page: Page, index: number, code: string) {
  await page.locator('.para').nth(index).locator('.ptext').click({ clickCount: 3 });
  await expect(page.locator('.quick-code')).toBeVisible();
  await page.keyboard.type(code);
  await page.keyboard.press('Enter');
  await expect(page.locator('.quick-code')).toHaveCount(0);
}

/**
 * Nachgebildeter gemeinsamer Ordner (wie ein von Nextcloud abgeglichener
 * Ordner), der von mehreren Browser-Kontexten („Rechnern“) gemeinsam genutzt wird.
 */
export class SharedFolder {
  files = new Map<string, { content: string; lastModified: number }>();
  private clock = Date.now();
  async attach(ctx: BrowserContext) {
    await ctx.exposeBinding('__fs', async (_src, op: string, name: string, content: string) => {
      if (op === 'list') return [...this.files.keys()];
      if (op === 'read') return this.files.get(name) ?? null;
      if (op === 'write') this.files.set(name, { content, lastModified: ++this.clock });
      if (op === 'remove') this.files.delete(name);
      return true;
    });
    await ctx.addInitScript(() => {
      type Fs = (op: string, name?: string, content?: string) => Promise<unknown>;
      const fs = (window as unknown as { __fs: Fs }).__fs;
      class FakeFile {
        kind = 'file';
        constructor(public name: string) {}
        async getFile() {
          const f = (await fs('read', this.name)) as { content: string; lastModified: number } | null;
          if (!f) throw new DOMException('fehlt', 'NotFoundError');
          return { text: async () => f.content, lastModified: f.lastModified, size: f.content.length };
        }
        async createWritable() {
          let buf = '';
          const name = this.name;
          return {
            async write(d: string | Blob) {
              buf += typeof d === 'string' ? d : await d.text();
            },
            async close() {
              await fs('write', name, buf);
            },
          };
        }
      }
      class FakeDir {
        kind = 'directory';
        name = 'Projekt (Nextcloud)';
        async *entries() {
          for (const n of (await fs('list')) as string[]) yield [n, { kind: 'file' }];
        }
        async getFileHandle(name: string, opts?: { create?: boolean }) {
          if (!(await fs('read', name)) && !opts?.create) throw new DOMException('fehlt', 'NotFoundError');
          return new FakeFile(name);
        }
        async removeEntry(name: string) {
          await fs('remove', name);
        }
        async queryPermission() {
          return 'granted';
        }
        async requestPermission() {
          return 'granted';
        }
      }
      (window as unknown as { showDirectoryPicker: () => Promise<unknown> }).showDirectoryPicker = async () => new FakeDir();
    });
  }
}
