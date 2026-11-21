import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import { createStore, get } from 'idb-keyval';

const raw = () => get<Record<string, unknown>>('settings', createStore('qualicode-ai', 'settings'));

describe('KI-Einstellungen: Schlüssel nur für diese Sitzung', () => {
  it('legt den Schlüssel nicht dauerhaft ab und fragt in einer neuen Sitzung erneut', async () => {
    let mod = await import('../src/ai/settings');
    await mod.saveAiSettings({ provider: 'anthropic', baseUrl: '', model: 'claude-opus-5-5', apiKey: 'sk-geheim', rememberKey: false });
    expect(await raw()).toMatchObject({ apiKey: '', hasKey: true, rememberKey: false });
    expect(sessionStorage.getItem('qualicode:aiKey')).toBe('sk-geheim');
    // Neuladen im selben Tab: Schlüssel noch da
    vi.resetModules();
    mod = await import('../src/ai/settings');
    expect((await mod.loadAiSettings())?.apiKey).toBe('sk-geheim');
    // neuer Tab (sessionStorage leer): Schlüssel fehlt
    sessionStorage.clear();
    vi.resetModules();
    mod = await import('../src/ai/settings');
    const s = (await mod.loadAiSettings())!;
    expect(s.apiKey).toBe('');
    expect(mod.keyMissing(s)).toBe(true);
  });

  it('speichert den Schlüssel dauerhaft, wenn gewünscht', async () => {
    const mod = await import('../src/ai/settings');
    await mod.saveAiSettings({ provider: 'anthropic', baseUrl: '', model: 'claude-opus-5-5', apiKey: 'sk-dauer', rememberKey: true });
    expect(await raw()).toMatchObject({ apiKey: 'sk-dauer', hasKey: true });
    expect(sessionStorage.getItem('qualicode:aiKey')).toBeNull();
  });
});
