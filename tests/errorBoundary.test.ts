import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from '../src/components/common/ErrorBoundary';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Darstellungsfehler', () => {
  it('ein Fehler leert nicht die ganze Oberfläche; „Erneut versuchen“ zeigt den Inhalt wieder', async () => {
    let broken = true;
    function Fragile() {
      if (broken) throw new Error('kaputt');
      return createElement('p', { className: 'ok' }, 'wieder da');
    }
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await act(async () => root.render(createElement('div', null, createElement('span', { className: 'rest' }, 'Rest'), createElement(ErrorBoundary, { area: 'Test', children: createElement(Fragile) }))));
    expect(host.querySelector('.rest')).not.toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('kaputt');
    broken = false;
    const retry = Array.from(host.querySelectorAll('button')).find((b) => /Erneut versuchen/.test(b.textContent ?? ''))!;
    await act(async () => retry.click());
    expect(host.querySelector('.ok')?.textContent).toBe('wieder da');
    spy.mockRestore();
    await act(async () => root.unmount());
  });
});
