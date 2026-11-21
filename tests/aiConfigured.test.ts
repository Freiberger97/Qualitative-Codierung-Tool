import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createStore, set } from 'idb-keyval';

describe('KI-Assistenz: Anzeige nach dem Neuladen', () => {
  it('zeigt KI-Funktionen, sobald die gespeicherten Einstellungen geladen sind – ohne weitere Interaktion', async () => {
    // Einstellungen wie nach einem früheren Besuch im Speicher
    await set('settings', { provider: 'openai', baseUrl: 'http://localhost:11434/v1', model: 'm', apiKey: '' }, createStore('qualicode-ai', 'settings'));
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const { useAiConfigured } = await import('../src/components/ai/AiSettingsDialog');
    function Probe() {
      return createElement('span', null, useAiConfigured() ? 'an' : 'aus');
    }
    const el = document.createElement('div');
    const root = createRoot(el);
    await act(async () => root.render(createElement(Probe)));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(el.textContent).toBe('an');
    root.unmount();
  });
});
