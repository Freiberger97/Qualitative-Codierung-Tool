import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ native: true, saved: [] as string[] }));
vi.mock('../src/native/platform', () => ({ isNativeApp: () => h.native }));
vi.mock('../src/native/saveNotice', () => ({
  saveWithNotice: async (_blob: Blob, filename: string) => {
    h.saved.push(filename);
  },
}));

import { openProject } from '../src/store/store';
import { printCodebook } from '../src/store/exportActions';
import { createSampleProject } from '../src/model/sample';

afterEach(() => {
  vi.restoreAllMocks();
  h.saved.length = 0;
  h.native = true;
});

describe('Android-App: Codierleitfaden drucken', () => {
  it('öffnet kein Fenster (das wäre in der WebView die App selbst), sondern sichert eine HTML-Datei', async () => {
    openProject(createSampleProject());
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    printCodebook();
    await vi.waitFor(() => expect(h.saved).toHaveLength(1));
    expect(h.saved[0]).toMatch(/\.html$/);
    expect(open).not.toHaveBeenCalled();
  });

  it('im Browser bleibt das Druckfenster', () => {
    h.native = false;
    openProject(createSampleProject());
    const write = vi.fn();
    const open = vi.spyOn(window, 'open').mockReturnValue({ document: { write, close: vi.fn() }, print: vi.fn() } as unknown as Window);
    printCodebook();
    expect(open).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledOnce();
    expect(h.saved).toHaveLength(0);
  });
});
