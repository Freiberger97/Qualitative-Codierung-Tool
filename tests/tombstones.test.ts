import 'fake-indexeddb/auto';
import { produce } from 'immer';
import { mergeProjects, restoreKeepingNewer } from '../src/model/merge';
import { carryTombstones, pruneTombstones, tombKey } from '../src/model/tombstones';
import { merge3Text } from '../src/model/textDiff';
import { createSampleProject } from '../src/model/sample';
import { addCode, addDocument, deleteDocument } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import { useStore, openProject, update, undo, redo } from '../src/store/store';

const codeNames = (p: { codes: Record<string, { name: string }> }) => Object.values(p.codes).map((c) => c.name);

describe('Löschmarken', () => {
  it('was verschwindet, erhält eine Marke; was wiederkommt, verliert sie', () => {
    const a = createSampleProject();
    const doc = Object.values(a.documents)[0];
    const b = produce(a, (d) => deleteDocument(d, doc.id));
    const t1 = Date.now() + 1000;
    const marked = carryTombstones(a, b, { now: t1 });
    expect(marked.deleted?.[tombKey('documents', doc.id)]).toBe(t1);
    // die Codierungen des Dokuments ebenfalls
    const seg = Object.values(a.segments).find((s) => s.documentId === doc.id)!;
    expect(marked.deleted?.[tombKey('segments', seg.id)]).toBe(t1);
    // zurück zum alten Stand (Rückgängig): Marken weg, Objekte gelten als frisch geändert
    const back = carryTombstones(marked, a, { now: t1 + 4000, revive: true });
    expect(back.deleted ?? {}).toEqual({});
    expect(Date.parse(back.documents[doc.id].updatedAt)).toBe(t1 + 4000);
    expect(Date.parse(back.segments[seg.id].updatedAt!)).toBe(t1 + 4000);
    expect(a.documents[doc.id].updatedAt).not.toBe(back.documents[doc.id].updatedAt); // Eingabe unverändert
  });

  it('gelöscht wird nach der letzten Änderung – auch wenn deren Zeitstempel in der Zukunft liegt (falsch gehende Uhr)', () => {
    const a = createSampleProject();
    const doc = Object.values(a.documents)[0];
    const future = Date.now() + 3_600_000;
    const ahead = produce(a, (d) => void (d.documents[doc.id].updatedAt = new Date(future).toISOString()));
    const marked = carryTombstones(ahead, produce(ahead, (d) => deleteDocument(d, doc.id)));
    expect(marked.deleted?.[tombKey('documents', doc.id)]).toBe(future + 1);
    // die andere Seite hat das Dokument unverändert: es wird dort gelöscht, nicht „wiederbelebt“
    expect(mergeProjects(ahead, ahead, marked).merged.documents[doc.id]).toBeUndefined();
  });

  it('alte Marken von Codierungen verfallen, die von Dokumenten und Codes bleiben', () => {
    const day = 86_400_000;
    const now = 400 * day;
    const pruned = pruneTombstones({ 's:alt': now - 200 * day, 's:neu': now - day, 'd:alt': now - 300 * day, 'c:alt': 0 }, now);
    expect(Object.keys(pruned).sort()).toEqual(['c:alt', 'd:alt', 's:neu']);
  });

  it('im Programm: Löschen setzt eine Marke, Rückgängig nimmt sie zurück; geänderte Codierungen erhalten einen Zeitpunkt', () => {
    const start = { ...createSampleProject(), id: 'p-tomb' };
    openProject(start);
    const seg = Object.values(start.segments)[0];
    update('Kommentar', (d) => void (d.segments[seg.id].comment = 'neu'));
    expect(useStore.getState().project!.segments[seg.id].updatedAt).toBeDefined();
    // unberührte Codierungen bleiben ohne Zeitpunkt
    const other = Object.values(start.segments)[1];
    expect(useStore.getState().project!.segments[other.id].updatedAt).toBeUndefined();

    update('Codierung entfernt', (d) => void delete d.segments[seg.id]);
    expect(useStore.getState().project!.deleted?.[tombKey('segments', seg.id)]).toBeGreaterThan(0);
    undo();
    const p = useStore.getState().project!;
    expect(p.segments[seg.id]).toBeDefined();
    expect(p.deleted?.[tombKey('segments', seg.id)]).toBeUndefined();
    redo();
    expect(useStore.getState().project!.deleted?.[tombKey('segments', seg.id)]).toBeGreaterThan(0);
  });

  it('Rückgängig eines Löschens setzt sich durch, auch wenn andere das Löschen schon übernommen haben', () => {
    const base = createSampleProject();
    const code = Object.values(base.codes).find((c) => !Object.values(base.codes).some((x) => x.parentId === c.id))!;
    const without = (p: typeof base) =>
      produce(p, (d) => {
        delete d.codes[code.id];
        for (const s of Object.values(d.segments)) if (s.codeId === code.id) delete d.segments[s.id];
      });
    // Anna löscht (Marke), Ben übernimmt das Löschen samt Marke
    const t1 = Date.now() + 1000;
    const annaDeleted = carryTombstones(base, without(base), { now: t1 });
    const ben = mergeProjects(base, base, annaDeleted).merged;
    expect(ben.codes[code.id]).toBeUndefined();
    expect(ben.deleted?.[tombKey('codes', code.id)]).toBe(t1);
    // Anna nimmt das Löschen zurück
    const annaUndone = carryTombstones(annaDeleted, base, { now: t1 + 1000, revive: true });
    // Anna liest Bens Datei (Ausgangsstand: Bens Stand von vor dem Löschen)
    const anna = mergeProjects(base, annaUndone, ben).merged;
    expect(anna.codes[code.id]).toBeDefined();
    expect(anna.deleted?.[tombKey('codes', code.id)]).toBeUndefined();
    // Ben liest Annas Datei (Ausgangsstand: Annas Stand nach dem Löschen)
    const ben2 = mergeProjects(annaDeleted, ben, anna).merged;
    expect(ben2.codes[code.id]).toBeDefined();
    expect(Object.values(ben2.segments).filter((s) => s.codeId === code.id).length).toBe(Object.values(base.segments).filter((s) => s.codeId === code.id).length);
  });

  it('eigene Stände: Löschmarken werden auf Wunsch nicht angewandt (Rückgängig-Verlauf)', () => {
    const base = createSampleProject();
    const doc = Object.values(base.documents)[0];
    const deleted = carryTombstones(base, produce(base, (d) => deleteDocument(d, doc.id)), { now: Date.now() + 1000 });
    // älterer eigener Stand (mit Dokument) gegen den aktuellen (ohne): das Dokument bleibt im älteren Stand
    const rebased = mergeProjects(deleted, base, deleted, { tombstones: false }).merged;
    expect(rebased.documents[doc.id]).toBeDefined();
    // gegenüber einer ANDEREN Person ohne gemeinsamen Ausgangsstand gilt die Marke
    const joined = mergeProjects(null, deleted, base).merged;
    expect(joined.documents[doc.id]).toBeUndefined();
  });
});

describe('Text an verschiedenen Stellen geändert', () => {
  const base = 'Erster Absatz.\nZweiter Absatz mit Tipfehler.\nDritter Absatz.';
  it('beide Änderungen gelten, unabhängig von der Reihenfolge', () => {
    const a = base.replace('Tipfehler', 'Tippfehler');
    const b = `${base}\nVierter Absatz.`;
    const m = 'Erster Absatz.\nZweiter Absatz mit Tippfehler.\nDritter Absatz.\nVierter Absatz.';
    expect(merge3Text(base, a, b)).toBe(m);
    expect(merge3Text(base, b, a)).toBe(m);
  });
  it('dieselbe Korrektur auf beiden Seiten zählt einmal', () => {
    const a = base.replace('Tipfehler', 'Tippfehler');
    expect(merge3Text(base, a, a.replace('Erster', 'Allererster'))).toBe(a.replace('Erster', 'Allererster'));
    expect(merge3Text(base, a, a)).toBe(a);
  });
  it('dieselbe Stelle unterschiedlich geändert: keine automatische Vereinigung', () => {
    expect(merge3Text(base, base.replace('Tipfehler', 'Tippfehler'), base.replace('Tipfehler', 'Schreibfehler'))).toBeNull();
  });
});

describe('Sicherung im geteilten Projekt wiederherstellen', () => {
  it('Stand der Sicherung, aber seither Hinzugekommenes bleibt; Gelöschtes kommt wieder', () => {
    const backup = createSampleProject();
    const doc = Object.values(backup.documents)[0];
    const doc2 = Object.values(backup.documents)[1];
    const code = Object.values(backup.codes)[0];
    let newSeg = '';
    const current = produce(backup, (d) => {
      addCode(d, { name: 'Neu von Ben' }); // hinzugekommen
      addDocument(d, 'Neues Interview', 'Text des neuen Interviews.');
      d.codes[code.id].name = 'Umbenannt'; // geändert
      d.documents[doc.id].text = `Vorspann. ${d.documents[doc.id].text}`; // Text geändert …
      for (const s of Object.values(d.segments)) if (s.documentId === doc.id) (s.start += 10), (s.end += 10);
      newSeg = addSegment(d.segments, doc.id, code.id, 10, 30)!; // … und danach neu codiert
      deleteDocument(d, doc2.id); // gelöscht
      d.variableNames.push('Neue Variable');
    });
    const restored = restoreKeepingNewer(current, backup);
    expect(codeNames(restored)).toContain('Neu von Ben');
    expect(Object.values(restored.documents).map((x) => x.name)).toContain('Neues Interview');
    expect(restored.codes[code.id].name).toBe(code.name); // alte Fassung
    expect(restored.documents[doc.id].text).toBe(doc.text);
    expect(restored.documents[doc2.id]).toBeDefined(); // wieder da
    expect(restored.variableNames).toContain('Neue Variable');
    // bestehende Codierungen wie in der Sicherung, die neue an derselben Textstelle (um den Vorspann verschoben)
    for (const s of Object.values(backup.segments)) expect(restored.segments[s.id]).toMatchObject({ start: s.start, end: s.end });
    expect(restored.segments[newSeg]).toMatchObject({ start: 0, end: 20 });
  });

  it('die Verschlüsselung des Projekts bleibt, wie sie heute ist', () => {
    const backup = createSampleProject();
    const enc = { kdf: { name: 'PBKDF2' as const, hash: 'SHA-256' as const, iterations: 1000, salt: 'c2FsdA==' }, keyId: 'k1', since: '2030-01-01T00:00:00.000Z' };
    const current = { ...backup, encryption: enc };
    expect(restoreKeepingNewer(current, backup).encryption).toEqual(enc);
  });
});
