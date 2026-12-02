// Beim Wechsel des KI-Dienstes (Anthropic → OpenAI-kompatibel, z. B. Hochschul-Dienst) darf der
// gespeicherte Schlüssel nicht als „Authorization: Bearer …“ an den neuen Server gehen.
import 'fake-indexeddb/auto';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { loadAiSettings, saveAiSettings } from '../src/ai/settings';
import { showAiSettings } from '../src/components/ai/AiSettingsDialog';
import { ModalHost } from '../src/components/common/modal';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const flush = () => act(async () => new Promise((r) => setTimeout(r, 20)));

function setInput(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('API-Schlüssel geht nicht an einen anderen Dienst', () => {
  it('Anthropic-Schlüssel wird nach Wechsel auf OpenAI-kompatibel nicht an die neue Adresse gesendet', async () => {
    await loadAiSettings(); // erst den beim Laden des Moduls gestarteten Lesevorgang abwarten
    await new Promise((r) => setTimeout(r, 50));
    await saveAiSettings({ provider: 'anthropic', baseUrl: '', model: 'claude-opus-5-5', apiKey: 'sk-ant-GEHEIM', rememberKey: true });
    const calls: { url: string; auth: string | undefined }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), auth: (init?.headers as Record<string, string> | undefined)?.Authorization });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }), { status: 200 });
    }) as typeof fetch;
    try {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      await act(async () => root.render(createElement(ModalHost)));
      await act(async () => showAiSettings());
      await flush();

      const radios = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="ai-provider"]'));
      await act(async () => radios[0].click()); // OpenAI-kompatibel
      await flush();
      const url = document.querySelector<HTMLInputElement>('#ai-url')!;
      await act(async () => setInput(url, 'https://llm.hochschule.example/v1'));
      await flush();
      const testBtn = Array.from(document.querySelectorAll('button')).find((b) => /Verbindung testen/.test(b.textContent ?? ''))!;
      await act(async () => testBtn.click());
      await flush();

      expect(calls.length).toBe(1);
      expect(calls[0].url).toContain('llm.hochschule.example');
      expect(calls[0].auth ?? '').not.toContain('sk-ant-GEHEIM');
      await act(async () => root.unmount());
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('auch ohne Dialog: Einstellungen mit Schlüssel für Rechner A senden ihn nicht an Rechner B', async () => {
    const { keyForRequest, keyDestination } = await import('../src/ai/settings');
    const a = { provider: 'openai' as const, baseUrl: 'https://a.example/v1', model: 'm', apiKey: 'k', keyFor: 'openai:a.example' };
    expect(keyDestination(a)).toBe('openai:a.example');
    expect(keyForRequest(a)).toBe('k');
    expect(keyForRequest({ ...a, baseUrl: 'https://b.example/v1' })).toBe('');
    expect(keyForRequest({ ...a, provider: 'anthropic' })).toBe('');
    // ältere Einstellungen ohne Angabe: wie bisher
    expect(keyForRequest({ ...a, keyFor: undefined })).toBe('k');
  });
});
