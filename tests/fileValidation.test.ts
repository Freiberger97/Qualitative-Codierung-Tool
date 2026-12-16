import { describe, it, expect } from 'vitest';
import { parseProjectFile, serializeProject } from '../src/io/projectFile';
import { createSampleProject } from '../src/model/sample';
import { sanitizeProject } from '../src/model/projectOps';
import { emptyFolderState, folderSyncOnce, type Participant } from '../src/io/folderSync';
import { MemBases, MemDir } from './memFolder';
import type { Project } from '../src/model/types';

const fileWith = (mutate: (raw: Record<string, any>) => void) => {
  const raw = JSON.parse(serializeProject(createSampleProject()));
  mutate(raw.project);
  return JSON.stringify(raw);
};

/** Eingelesene Projektdateien: was sich nur durch Datenverlust reparieren ließe, macht die Datei ungültig. */
describe('Prüfung eingelesener Projektdateien', () => {
  it('weist Dokumente ohne Text und Sammlungen falschen Typs ab', () => {
    const firstDoc = (p: Record<string, any>) => p.documents[Object.keys(p.documents)[0]];
    expect(() => parseProjectFile(fileWith((p) => delete firstDoc(p).text))).toThrow(/beschädigt.*ohne Text/);
    expect(() => parseProjectFile(fileWith((p) => (firstDoc(p).text = 42)))).toThrow(/beschädigt/);
    expect(() => parseProjectFile(fileWith((p) => (p.segments = [])))).toThrow(/beschädigt.*segments/);
    expect(() => parseProjectFile(fileWith((p) => (p.codes.x = 'kaputt')))).toThrow(/beschädigt/);
  });

  it('weist leere (null) oder fehlende Grundsammlungen ab; später hinzugekommene dürfen fehlen', () => {
    for (const k of ['codes', 'documents', 'segments', 'coders', 'summaries', 'progress', 'deleted'])
      expect(() => parseProjectFile(fileWith((p) => (p[k] = null))), k).toThrow(new RegExp(`beschädigt.*${k}`));
    expect(() => parseProjectFile(fileWith((p) => delete p.segments))).toThrow(/beschädigt.*segments/);
    const old = parseProjectFile(fileWith((p) => (delete p.progress, delete p.changelog, delete p.summaries)));
    expect(old.progress).toEqual({});
    expect(Object.keys(old.segments).length).toBeGreaterThan(0);
  });

  it('repariert Typfehler, die keine Daten kosten', () => {
    const p = parseProjectFile(
      fileWith((raw) => {
        const [codeId] = Object.keys(raw.codes);
        raw.codes[codeId].name = 7;
        raw.codes[codeId].description = null;
        raw.codes[codeId].order = 'x';
        raw.codes[codeId].id = 'falsch';
        raw.codes[codeId].parentId = 12;
        const [docId] = Object.keys(raw.documents);
        raw.documents[docId].variables = { Alter: 34, Kaputt: { x: 1 }, Branche: 'IT' };
        raw.documents[docId].groupId = 5;
        raw.variableNames = ['Alter', 3, 'Branche'];
        raw.memo = { a: 1 };
        const [segId] = Object.keys(raw.segments);
        raw.segments[segId].comment = 99;
        raw.segments[segId].coderId = 5;
        raw.summaries.weg = 'kein Objekt';
      }),
    );
    const code = Object.values(p.codes).find((c) => c.name === '7')!;
    expect(code).toBeTruthy();
    expect(code.id).toBe(Object.keys(p.codes).find((k) => p.codes[k] === code));
    expect(code.description).toBe('');
    expect(code.order).toBe(0);
    expect(code.parentId).toBeNull();
    const doc = Object.values(p.documents).sort((a, b) => a.order - b.order).find((d) => 'Alter' in d.variables)!;
    expect(Object.values(p.documents).some((d) => d.variables.Alter === '34' && !('Kaputt' in d.variables))).toBe(true);
    expect(doc).toBeTruthy();
    expect(p.variableNames).toEqual(['Alter', 'Branche']);
    expect(p.memo).toBe('');
    expect(Object.values(p.segments).every((s) => typeof s.comment === 'string' && (s.coderId === undefined || typeof s.coderId === 'string'))).toBe(true);
    expect(p.summaries.weg).toBeUndefined();
  });

  it('im gemeinsamen Ordner: eine beschädigte Datei wird nicht übernommen (kein Text geht verloren)', async () => {
    const dir = new MemDir();
    const local = createSampleProject();
    const docId = Object.keys(local.documents)[0];
    const broken = JSON.parse(serializeProject(local));
    delete broken.project.documents[docId].text;
    dir.files.set('beispiel.kaputt-0000.qcproj', { content: JSON.stringify({ ...broken, participant: { id: 'x0', name: 'X' } }), lastModified: 5 });
    const who: Participant = { id: 'me1234', name: 'Ich' };
    const r = await folderSyncOnce(dir, local, who, emptyFolderState(local.id), new MemBases(), null);
    expect(r.unreadable).toContain('beispiel.kaputt-0000.qcproj');
    expect((r.project as Project).documents[docId].text).toBe(local.documents[docId].text);
  });

  it('im gemeinsamen Ordner: eine Datei mit „segments: null“ löscht keine Codierungen', async () => {
    const dir = new MemDir();
    const local = createSampleProject();
    const who: Participant = { id: 'me1234', name: 'Ich' };
    const bases = new MemBases();
    const peerFile = (project: unknown, lastModified: number) =>
      dir.files.set('beispiel.x-0000.qcproj', { content: JSON.stringify({ ...JSON.parse(serializeProject(local)), project, participant: { id: 'x0', name: 'X' } }), lastModified });
    // X hat denselben Stand; nach dem ersten Abgleich ist er die gemeinsame Basis
    peerFile(JSON.parse(serializeProject(local)).project, 5);
    const first = await folderSyncOnce(dir, local, who, emptyFolderState(local.id), bases, null);
    expect(first.unreadable).toEqual([]);
    // dann liegt von X eine beschädigte Datei im Ordner
    peerFile({ ...JSON.parse(serializeProject(local)).project, segments: null }, 6);
    const r = await folderSyncOnce(dir, first.project as Project, who, first.state, bases, null);
    expect(r.unreadable).toContain('beispiel.x-0000.qcproj');
    expect(Object.keys((r.project as Project).segments).sort()).toEqual(Object.keys(local.segments).sort());
  });

  it('der eigene gespeicherte Stand wird weiterhin repariert statt abgewiesen', () => {
    const p = createSampleProject() as unknown as Record<string, any>;
    p.segments = 'kaputt';
    const fixed = sanitizeProject(p as unknown as Project);
    expect(fixed.segments).toEqual({});
  });
});
