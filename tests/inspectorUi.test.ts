import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useStore, openProject, select, setCoderFilter, setView } from '../src/store/store';
import { createSampleProject, SAMPLE_CODER_A, SAMPLE_CODER_B } from '../src/model/sample';
import { overlaps } from '../src/model/segments';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom kennt ResizeObserver nicht
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});

async function mount(el: ReturnType<typeof createElement>): Promise<{ host: HTMLDivElement; root: Root }> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(el));
  return { host, root };
}

/** Wert in ein kontrolliertes React-Feld tippen */
function typeInto(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Esc im Namensfeld bricht ab (statt zu speichern)', () => {
  it('Detailbereich: Code-Name ändern, dann Esc → Name bleibt unverändert', async () => {
    const p = createSampleProject();
    openProject(p);
    const code = Object.values(p.codes)[0];
    select({ kind: 'code', id: code.id });
    const { Inspector } = await import('../src/components/inspector/Inspector');
    const { host, root } = await mount(createElement(Inspector));
    const input = host.querySelector<HTMLTextAreaElement>('.name-field')!;
    expect(input.value).toBe(code.name);
    await act(async () => {
      input.focus();
    });
    await act(async () => typeInto(input, 'Vertippt'));
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(useStore.getState().project!.codes[code.id].name).toBe(code.name);
    await act(async () => root.unmount());
    host.remove();
  });

  it('Codebuch-Tabelle: Kategoriename ändern, dann Esc → Name bleibt unverändert', async () => {
    const p = createSampleProject();
    openProject(p);
    setView('codebook');
    const { CodebookView } = await import('../src/components/views/CodebookView');
    const { host, root } = await mount(createElement(CodebookView));
    const ta = host.querySelector<HTMLTextAreaElement>('textarea.cb-name-input')!;
    const original = ta.value;
    const id = Object.values(p.codes).find((c) => c.name === original)!.id;
    await act(async () => {
      ta.focus();
    });
    await act(async () => typeInto(ta, 'Vertippt'));
    await act(async () => {
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(useStore.getState().project!.codes[id].name).toBe(original);
    await act(async () => root.unmount());
    host.remove();
  });
});

describe('gesperrtes Kategoriensystem – Detailbereich', () => {
  it('abgelehnte Änderung an der Definition bleibt nicht als vermeintlich gespeicherter Text im Feld stehen', async () => {
    const { updateSetting } = await import('../src/store/store');
    const p = createSampleProject();
    openProject(p);
    updateSetting((d) => {
      d.codebookLock = { by: 'projektleitung', byName: 'Projektleitung', since: '2026-01-01T00:00:00Z' };
    });
    const code = Object.values(p.codes)[0];
    select({ kind: 'code', id: code.id });
    const { Inspector } = await import('../src/components/inspector/Inspector');
    const { host, root } = await mount(createElement(Inspector));
    const ta = host.querySelector<HTMLTextAreaElement>('.inspector-body textarea:not(.name-field)')!; // Definition
    expect(ta.value).toBe(code.description);
    await act(async () => {
      ta.focus();
    });
    await act(async () => typeInto(ta, `${code.description} – ergänzt`));
    await act(async () => {
      ta.blur();
    });
    expect(useStore.getState().project!.codes[code.id].description).toBe(code.description); // Sperre greift
    // Erwartet: Feld gesperrt (readOnly) oder zeigt wieder den gespeicherten Text
    expect(ta.readOnly || ta.value === code.description).toBe(true);
    await act(async () => root.unmount());
    host.remove();
  });
});

describe('Filter „Codierende“ – Detailbereich verrät ausgeblendete Codierungen', () => {
  it('„Weitere Codes an dieser Stelle“ zeigt bei „Nur Lena“ keine Codierungen von Jonas', async () => {
    const p = createSampleProject({ secondCoder: true });
    openProject(p);
    const segs = Object.values(p.segments);
    // Lena-Segment, das sich mit einem Jonas-Segment überschneidet
    const lena = segs.find(
      (s) => s.coderId === SAMPLE_CODER_A.id && segs.some((o) => o.coderId === SAMPLE_CODER_B.id && o.documentId === s.documentId && overlaps(o, s)),
    )!;
    expect(lena).toBeTruthy();
    const visibleOthers = segs.filter((o) => o.id !== lena.id && o.coderId === SAMPLE_CODER_A.id && o.documentId === lena.documentId && overlaps(o, lena));
    setCoderFilter([SAMPLE_CODER_A.id]);
    select({ kind: 'segment', id: lena.id });
    const { Inspector } = await import('../src/components/inspector/Inspector');
    const { host, root } = await mount(createElement(Inspector));
    const field = Array.from(host.querySelectorAll('.field')).find((f) => f.textContent?.includes('Weitere Codes an dieser Stelle'));
    const shown = field ? field.querySelectorAll('.mini-item').length : 0;
    expect(shown).toBe(visibleOthers.length);
    await act(async () => root.unmount());
    host.remove();
    setCoderFilter(null);
  });

  it('Dokumentliste: Zahl der Codierungen je Dokument folgt dem Filter', async () => {
    const p = createSampleProject({ secondCoder: true });
    openProject(p);
    setCoderFilter([SAMPLE_CODER_A.id]);
    const { DocumentPanel } = await import('../src/components/documents/DocumentPanel');
    const { host, root } = await mount(createElement(DocumentPanel));
    const docA = Object.values(p.documents).find((d) => d.name === 'Interview A')!;
    const mineInA = Object.values(p.segments).filter((s) => s.documentId === docA.id && s.coderId === SAMPLE_CODER_A.id).length;
    const row = Array.from(host.querySelectorAll('.doc-row')).find((r) => r.textContent?.includes('Interview A'))!;
    expect(row.querySelector('.badge')?.textContent).toBe(String(mineInA));
    await act(async () => root.unmount());
    host.remove();
    setCoderFilter(null);
  });
});

describe('Codieren bei ausgeblendeten eigenen Codierungen', () => {
  it('weist darauf hin und bietet „Mich einblenden“ an', async () => {
    const A = await import('../src/store/actions');
    const { getCoderIdentity } = await import('../src/io/participant');
    const p = createSampleProject();
    openProject(p);
    setCoderFilter([SAMPLE_CODER_A.id]);
    const doc = Object.values(p.documents)[0];
    const code = Object.values(p.codes)[0];
    expect(A.applyCode(code.id, { documentId: doc.id, start: 0, end: 10 })).toBeTruthy();
    const hint = useStore.getState().toasts.find((x) => x.action);
    expect(hint?.text).toContain('ausgeblendet');
    hint!.action!.run();
    expect(useStore.getState().coderFilter).toContain(getCoderIdentity().id);
  });
});
