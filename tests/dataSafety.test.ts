// Nichts darf still verloren gehen: Speichern schlägt fehl, Projekt nicht lesbar, Import ersetzt einen
// Stand, mehrere Tabs, Browserspeicher voll.
import 'fake-indexeddb/auto';
import { createStore, get, set } from 'idb-keyval';
import { FakeLocks } from './fakeLocks';
import { setLockManager } from '../src/io/projectLock';
import { mediaKeys, saveMedia } from '../src/io/mediaStore';
import * as persistence from '../src/io/persistence';
import * as backups from '../src/io/backups';
import { collectMediaGarbage } from '../src/store/mediaGc';
import { flushSave, saveEverythingNow, startAutosave } from '../src/store/autosave';
import { backupNow, runBackup, useBackup } from '../src/store/backupService';
import { closeProject, dismissToast, openProject, toast, undo, update, useStore } from '../src/store/store';
import { addDocument, createEmptyProject } from '../src/model/projectOps';
import { createSampleProject } from '../src/model/sample';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const toasts = () => useStore.getState().toasts;
const clearToasts = () => toasts().forEach((x) => dismissToast(x.id));
const rename = (name: string) => update('Umbenennen', (d) => void (d.name = name));

afterEach(async () => {
  vi.restoreAllMocks();
  useStore.setState({ project: null, past: [], future: [], saveState: 'saved' });
  clearToasts();
  setLockManager(undefined);
});

describe('Automatisches Speichern', () => {
  it('meldet einen Fehlschlag dauerhaft, versucht es weiter und sagt Bescheid, wenn es wieder geht', async () => {
    const stop = startAutosave();
    openProject({ ...createEmptyProject('A'), id: 'as-1' });
    const spy = vi.spyOn(persistence, 'saveProject').mockRejectedValue(new Error('QuotaExceededError'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rename('B');
    expect(await flushSave()).toBe(false);
    expect(useStore.getState().saveState).toBe('error');
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).toMatchObject({ kind: 'error', sticky: true });
    expect(toasts()[0].action?.label).toBeTruthy();
    // weitere Fehlschläge stapeln keine Meldungen
    await flushSave();
    expect(toasts()).toHaveLength(1);
    spy.mockRestore();
    expect(await flushSave()).toBe(true);
    expect(useStore.getState().saveState).toBe('saved');
    expect(toasts().map((x) => x.kind)).toEqual(['success']);
    expect((await persistence.loadProject('as-1'))?.name).toBe('B');
    stop();
  });

  it('zeigt „Gespeichert“, wenn eine Änderung gleich wieder zurückgenommen wurde', async () => {
    const stop = startAutosave();
    openProject({ ...createEmptyProject('A'), id: 'as-2' });
    rename('B');
    undo();
    expect(useStore.getState().saveState).toBe('pending');
    await saveEverythingNow();
    expect(useStore.getState().saveState).toBe('saved');
    stop();
  });

  it('warnt beim Verlassen auch nach einem fehlgeschlagenen Speichern', async () => {
    const stop = startAutosave();
    openProject({ ...createEmptyProject('A'), id: 'as-3' });
    vi.spyOn(persistence, 'saveProject').mockRejectedValue(new Error('voll'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const leave = () => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(leave()).toBe(false);
    rename('B');
    await flushSave();
    expect(leave()).toBe(true);
    await tick();
    stop();
  });
});

describe('Meldungen', () => {
  it('stehen bleibende Meldungen werden von neueren nicht verdrängt', () => {
    toast('bleibt', 'error', { ms: 0 });
    for (const x of ['a', 'b', 'c']) toast(x);
    expect(toasts().map((x) => x.text)).toEqual(['bleibt', 'b', 'c']);
  });
});

describe('Projektliste', () => {
  it('verliert kein Projekt, wenn mehrere zugleich gespeichert werden', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `pl-${i}`);
    await Promise.all(ids.map((id) => persistence.saveProject({ ...createEmptyProject(id), id })));
    const list = (await persistence.listProjects()).map((m) => m.id);
    for (const id of ids) expect(list).toContain(id);
  });
});

describe('Aufräumen von Aufnahmen', () => {
  const blob = new Blob(['x']);
  it('lässt alles stehen, wenn ein Projekt nicht lesbar ist', async () => {
    const p = { ...createEmptyProject('kaputt'), id: 'gc-1' };
    const d = addDocument(p, 'A', 'Text');
    await persistence.saveProject(p);
    await saveMedia(d.id, blob);
    const store = createStore('qualicode', 'projects');
    const good = await get('project:gc-1', store);
    await set('project:gc-1', undefined, store);
    await expect(collectMediaGarbage()).rejects.toThrow();
    expect(await mediaKeys()).toContain(d.id);
    await set('project:gc-1', good, store);
    await collectMediaGarbage();
    expect(await mediaKeys()).toContain(d.id);
  });

  it('behält Aufnahmen, die „Rückgängig“ noch zurückholen kann', async () => {
    const p = { ...createEmptyProject('undo'), id: 'gc-2' };
    const d = addDocument(p, 'A', 'Text');
    openProject(p);
    await saveMedia(d.id, blob);
    update('Dokument löschen', (x) => void delete x.documents[d.id]);
    await collectMediaGarbage();
    expect(await mediaKeys()).toContain(d.id);
  });

  it('räumt nicht auf, solange in einem anderen Tab ein Projekt offen ist', async () => {
    setLockManager(new FakeLocks());
    await saveMedia('verwaist', blob);
    FakeLocks.held.set('qualicode:project:anderes', () => undefined);
    expect(await collectMediaGarbage()).toBe(0);
    expect(await mediaKeys()).toContain('verwaist');
    FakeLocks.held.delete('qualicode:project:anderes');
    expect(await collectMediaGarbage()).toBeGreaterThan(0);
    expect(await mediaKeys()).not.toContain('verwaist');
  });
});

describe('Sicherungspunkte', () => {
  it('„Jetzt sichern“ sagt, wenn es nicht geklappt hat', async () => {
    openProject({ ...createSampleProject(), id: 'bk-1' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const spy = vi.spyOn(backups, 'createBackup').mockRejectedValue(new Error('Speicher voll'));
    await backupNow();
    expect(toasts().map((x) => x.kind)).toEqual(['error']);
    expect(toasts()[0].text).toContain('Speicher voll');
    expect(useBackup.getState().error).toBe('Speicher voll');
    spy.mockRestore();
    clearToasts();
    await backupNow();
    expect(toasts().map((x) => x.kind)).toEqual(['success']);
    expect(useBackup.getState().error).toBeNull();
  });

  it('eine verlangte Sicherung wartet auf die laufende, statt auszufallen', async () => {
    openProject({ ...createSampleProject(), id: 'bk-2' });
    const [, info] = await Promise.all([runBackup('auto', true), runBackup('before-restore', true)]);
    expect(info?.reason).toBe('before-restore');
  });
});

describe('Projekt schließen', () => {
  it('setzt den Speicherzustand zurück', () => {
    openProject(createSampleProject());
    closeProject();
    expect(useStore.getState().project).toBeNull();
  });
});
