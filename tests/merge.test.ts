import { produce } from 'immer';
import { mergeProjects, sameContent } from '../src/model/merge';
import { createSampleProject } from '../src/model/sample';
import { addCode, deleteCode, addDocument } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import { getChildren } from '../src/model/codeTree';
import type { Project } from '../src/model/types';

const byName = (p: Project, name: string) => Object.values(p.codes).find((c) => c.name === name)!;
const segTexts = (p: Project) =>
  Object.values(p.segments)
    .map((s) => `${p.codes[s.codeId]?.name}|${p.documents[s.documentId].text.slice(s.start, s.end)}`)
    .sort();
const later = (iso: string, ms: number) => new Date(new Date(iso).getTime() + ms).toISOString();

describe('Drei-Wege-Zusammenführung', () => {
  const base = createSampleProject();

  it('übernimmt unabhängige Änderungen beider Seiten', () => {
    const local = produce(base, (d) => {
      addCode(d, { name: 'Lokal neu' });
      const doc = Object.values(d.documents).find((x) => x.name === 'Interview A')!;
      addSegment(d.segments, doc.id, byName(d, 'Isolation').id, 0, 11);
    });
    const remote = produce(base, (d) => {
      addCode(d, { name: 'Entfernt neu' });
      byName(d, 'Kontakt zum Team').description = 'Neue Definition von entfernt';
      const doc = Object.values(d.documents).find((x) => x.name === 'Interview C')!;
      addSegment(d.segments, doc.id, byName(d, 'positiv').id, 0, 11);
    });
    const { merged, conflicts } = mergeProjects(base, local, remote);
    expect(conflicts).toEqual([]);
    expect(byName(merged, 'Lokal neu')).toBeDefined();
    expect(byName(merged, 'Entfernt neu')).toBeDefined();
    expect(byName(merged, 'Kontakt zum Team').description).toBe('Neue Definition von entfernt');
    expect(Object.keys(merged.segments).length).toBe(Object.keys(base.segments).length + 2);
    // Reihenfolge eindeutig
    const orders = getChildren(merged.codes, null).map((c) => c.order);
    expect(orders).toEqual(orders.map((_, i) => i));
  });

  it('führt verschiedene Felder desselben Codes zusammen, meldet echte Konflikte', () => {
    const id = byName(base, 'Isolation').id;
    const local = produce(base, (d) => {
      d.codes[id].memo = 'lokales Memo';
      d.codes[id].description = 'lokale Definition';
      d.codes[id].updatedAt = later(base.updatedAt, 1000);
    });
    const remote = produce(base, (d) => {
      d.codes[id].color = '#123456';
      d.codes[id].description = 'entfernte Definition';
      d.codes[id].updatedAt = later(base.updatedAt, 5000); // neuer
    });
    const { merged, conflicts } = mergeProjects(base, local, remote);
    expect(merged.codes[id].memo).toBe('lokales Memo');
    expect(merged.codes[id].color).toBe('#123456');
    expect(merged.codes[id].description).toBe('entfernte Definition');
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].message).toContain('Definition');
  });

  it('gelöscht vs. geändert: Änderung bleibt erhalten', () => {
    const id = byName(base, 'Bewegungsmangel').id;
    const local = produce(base, (d) => {
      deleteCode(d, id);
    });
    const remote = produce(base, (d) => {
      d.codes[id].description = 'wichtig';
    });
    const { merged, conflicts } = mergeProjects(base, local, remote);
    expect(merged.codes[id].description).toBe('wichtig');
    expect(conflicts.length).toBeGreaterThan(0);
  });

  it('stellt gelöschte Codes wieder her, wenn die Gegenseite damit codiert', () => {
    const id = byName(base, 'Isolation').id;
    const local = produce(base, (d) => {
      deleteCode(d, id);
    });
    const remote = produce(base, (d) => {
      const doc = Object.values(d.documents)[0];
      addSegment(d.segments, doc.id, id, 0, 5);
    });
    const { merged, conflicts } = mergeProjects(base, local, remote);
    expect(merged.codes[id]).toBeDefined();
    expect(Object.values(merged.segments).some((s) => s.codeId === id && s.start === 0 && s.end === 5)).toBe(true);
    expect(conflicts.some((c) => c.message.includes('verwendet'))).toBe(true);
  });

  it('verschiebt lokale Segmente, wenn entfernt der Dokumenttext bearbeitet wurde', () => {
    const doc = Object.values(base.documents).find((x) => x.name === 'Interview B')!;
    const phrase = 'Ich arbeite konzentrierter.';
    const start = doc.text.indexOf(phrase);
    const local = produce(base, (d) => {
      addSegment(d.segments, doc.id, byName(d, 'Isolation').id, start, start + phrase.length);
    });
    const remote = produce(base, (d) => {
      d.documents[doc.id].text = 'EINGEFÜGTER VORSPANN\n' + d.documents[doc.id].text;
    });
    const { merged } = mergeProjects(base, local, remote);
    const s = Object.values(merged.segments).find((x) => x.codeId === byName(merged, 'Isolation').id && x.documentId === doc.id)!;
    expect(merged.documents[doc.id].text.slice(s.start, s.end)).toBe(phrase);
    // auch bereits vorhandene Segmente stimmen weiterhin
    expect(segTexts(merged).filter((t) => t.includes('|')).every((t) => !t.endsWith('|'))).toBe(true);
  });

  it('identische Änderungen erzeugen keine Konflikte; sameContent erkennt Gleichheit', () => {
    const edit = (p: Project) =>
      produce(p, (d) => {
        d.memo = 'gleich';
      });
    const { merged, conflicts } = mergeProjects(base, edit(base), edit(base));
    expect(conflicts).toEqual([]);
    expect(merged.memo).toBe('gleich');
    expect(sameContent(merged, edit(base))).toBe(true);
    expect(sameContent(base, edit(base))).toBe(false);
  });

  it('ohne gemeinsame Basis werden beide Stände vereinigt', () => {
    const other = produce(base, (d) => {
      addDocument(d, 'Nur entfernt', 'Text');
    });
    const local = produce(base, (d) => {
      addCode(d, { name: 'Nur lokal' });
    });
    const { merged } = mergeProjects(null, local, other);
    expect(Object.values(merged.documents).some((x) => x.name === 'Nur entfernt')).toBe(true);
    expect(byName(merged, 'Nur lokal')).toBeDefined();
  });
});

describe('Projektlogbuch beim Zusammenführen', () => {
  it('Einträge beider Seiten bleiben erhalten; Bearbeitungen werden übernommen', async () => {
    const { createSampleProject } = await import('../src/model/sample');
    const { mergeProjects: merge } = await import('../src/model/merge');
    const { produce: prod } = await import('immer');
    const base = prod(createSampleProject(), (d) => {
      d.logbook.e0 = { id: 'e0', date: '2026-01-01', category: 'Methode', text: 'Start', createdAt: 'x', updatedAt: 'x' };
    });
    const local = prod(base, (d) => {
      d.logbook.e1 = { id: 'e1', date: '2026-02-01', category: 'Kategoriensystem', text: 'Kategorie geteilt', createdAt: 'a', updatedAt: 'a' };
    });
    const remote = prod(base, (d) => {
      d.logbook.e2 = { id: 'e2', date: '2026-02-02', category: 'Team & Absprachen', text: 'Kodierregel ergänzt', createdAt: 'b', updatedAt: 'b' };
      d.logbook.e0.text = 'Start der Analyse';
    });
    const { merged } = merge(base, local, remote);
    expect(Object.keys(merged.logbook).sort()).toEqual(['e0', 'e1', 'e2']);
    expect(merged.logbook.e0.text).toBe('Start der Analyse');
  });
});
