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
  /** Pfad (z. B. „qualicode-texte/abc.txt“) → Inhalt */
  files = new Map<string, { content: string; lastModified: number }>();
  private clock = Date.now();
  /** Dateien direkt im Ordner (ohne Unterordner) */
  topLevel() {
    return [...this.files.keys()].filter((k) => !k.includes('/'));
  }
  async attach(ctx: BrowserContext) {
    await ctx.exposeBinding('__fs', async (_src, op: string, path: string, content: string) => {
      if (op === 'list') {
        const prefix = path ? `${path}/` : '';
        const out = new Map<string, string>();
        for (const k of this.files.keys()) {
          if (!k.startsWith(prefix)) continue;
          const rest = k.slice(prefix.length);
          const [first, ...more] = rest.split('/');
          out.set(first, more.length ? 'directory' : 'file');
        }
        return [...out.entries()];
      }
      if (op === 'read') return this.files.get(path) ?? null;
      if (op === 'write') this.files.set(path, { content, lastModified: ++this.clock });
      if (op === 'remove') this.files.delete(path);
      return true;
    });
    await ctx.addInitScript(() => {
      type Fs = (op: string, path?: string, content?: string) => Promise<unknown>;
      const fs = (window as unknown as { __fs: Fs }).__fs;
      const join = (prefix: string, name: string) => (prefix ? `${prefix}/${name}` : name);
      class FakeFile {
        kind = 'file';
        constructor(
          public name: string,
          private path: string,
        ) {}
        async getFile() {
          const f = (await fs('read', this.path)) as { content: string; lastModified: number } | null;
          if (!f) throw new DOMException('fehlt', 'NotFoundError');
          return { text: async () => f.content, lastModified: f.lastModified, size: f.content.length };
        }
        async createWritable() {
          let buf = '';
          const path = this.path;
          return {
            async write(d: string | Blob) {
              buf += typeof d === 'string' ? d : await d.text();
            },
            async close() {
              await fs('write', path, buf);
            },
          };
        }
      }
      class FakeDir {
        kind = 'directory';
        constructor(
          public name = 'Projekt (Nextcloud)',
          private prefix = '',
        ) {}
        async *entries() {
          for (const [n, kind] of (await fs('list', this.prefix)) as [string, string][]) yield [n, { kind }];
        }
        async getFileHandle(name: string, opts?: { create?: boolean }) {
          const path = join(this.prefix, name);
          if (!(await fs('read', path)) && !opts?.create) throw new DOMException('fehlt', 'NotFoundError');
          return new FakeFile(name, path);
        }
        async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
          const path = join(this.prefix, name);
          const exists = ((await fs('list', this.prefix)) as [string, string][]).some(([n, k]) => n === name && k === 'directory');
          if (!exists && !opts?.create) throw new DOMException('fehlt', 'NotFoundError');
          return new FakeDir(name, path);
        }
        async removeEntry(name: string) {
          await fs('remove', join(this.prefix, name));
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
