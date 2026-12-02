import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useStore, openProject, setRetrieval, setView } from '../src/store/store';
import { createSampleProject } from '../src/model/sample';
import { _setLangForTests } from '../src/i18n';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  _setLangForTests('de');
});

async function mount(el: ReturnType<typeof createElement>): Promise<{ host: HTMLDivElement; root: Root }> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(el));
  return { host, root };
}

const chipTexts = (host: HTMLElement) => Array.from(host.querySelectorAll('.active-filters .chip')).map((c) => c.textContent!.trim());
const buttonByText = (host: HTMLElement, text: string) =>
  Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent!.trim() === text);

/** Segmentliste: Filter jenseits der Codeauswahl sind als Chips sichtbar und einzeln oder gemeinsam aufhebbar. */
describe('Segmentliste: aktive Filter', () => {
  it('zeigt Dokumente, Gewicht, NICHT-Code, Variable und Text als Chips; Entfernen und Zurücksetzen', async () => {
    const p = createSampleProject();
    openProject(p);
    const codes = Object.values(p.codes);
    const main = codes.find((c) => c.name === 'Belastungen')!.id;
    const other = codes.find((c) => c.name !== 'Belastungen' && !c.parentId)!;
    const docs = Object.values(p.documents).sort((a, b) => a.order - b.order);
    setView('retrieval');
    setRetrieval({
      codeIds: [main],
      documentIds: [docs[0].id],
      minWeight: 50,
      excludeCodeIds: [other.id],
      variables: [{ name: p.variableNames[0], op: '=', value: 'x' }],
      text: 'zeit',
    });
    const { RetrievalView } = await import('../src/components/views/RetrievalView');
    const { host, root } = await mount(createElement(RetrievalView));
    expect(chipTexts(host)).toEqual([
      `Dokumente: 1 von ${docs.length}`,
      'Gewicht ≥ 50',
      `ohne ${other.name}`,
      `${p.variableNames[0]} = x`,
      'Text: „zeit“',
    ]);
    // ein einzelner Filter
    const weightChip = host.querySelector<HTMLButtonElement>('[aria-label="Filter „Gewicht ≥ 50“ entfernen"]')!;
    await act(async () => weightChip.click());
    expect(useStore.getState().retrieval.minWeight).toBe(0);
    expect(chipTexts(host)).toHaveLength(4);

    // alle auf einmal – die Codeauswahl bleibt
    await act(async () => buttonByText(host, 'Alle Filter zurücksetzen')!.click());
    const r = useStore.getState().retrieval;
    expect(r).toMatchObject({ codeIds: [main], documentIds: null, minWeight: 0, excludeCodeIds: [], variables: [], text: '', mode: 'any' });
    expect(host.querySelector('.active-filters')).toBeNull();
    expect(host.querySelectorAll('.seg-card').length).toBeGreaterThan(0);
    await act(async () => root.unmount());
    host.remove();
  });

  it('leeres Ergebnis wegen Filtern bietet „Filter zurücksetzen“ an', async () => {
    const p = createSampleProject();
    openProject(p);
    const main = Object.values(p.codes).find((c) => c.name === 'Belastungen')!.id;
    setView('retrieval');
    setRetrieval({ codeIds: [main], text: 'gibt es sicher nirgends 123' });
    const { RetrievalView } = await import('../src/components/views/RetrievalView');
    const { host, root } = await mount(createElement(RetrievalView));
    expect(host.querySelectorAll('.seg-card')).toHaveLength(0);
    await act(async () => buttonByText(host, 'Filter zurücksetzen')!.click());
    expect(useStore.getState().retrieval.text).toBe('');
    expect(host.querySelectorAll('.seg-card').length).toBeGreaterThan(0);
    await act(async () => root.unmount());
    host.remove();
  });
});
