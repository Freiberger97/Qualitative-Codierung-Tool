import 'fake-indexeddb/auto';
import { produce } from 'immer';
import {
  backupsToKeep,
  collectGarbage,
  createBackup,
  deleteAllBackups,
  listBackups,
  loadBackup,
  pruneBackups,
} from '../src/io/backups';
import { createSampleProject } from '../src/model/sample';
import { addCode } from '../src/model/projectOps';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('Aufbewahrung der Sicherungen', () => {
  it('behält alle der letzten Stunde, dann stündlich und täglich', () => {
    const now = 100 * DAY;
    const list = [];
    // jede Minute über 3 Tage
    for (let t = now - 3 * DAY; t <= now; t += MIN) list.push({ key: String(t), time: t, reason: 'auto' as const });
    const keep = backupsToKeep(list, now);
    const kept = list.filter((b) => keep.has(b.key));
    const lastHour = kept.filter((b) => now - b.time <= HOUR);
    expect(lastHour.length).toBe(61);
    const hourly = kept.filter((b) => now - b.time > HOUR && now - b.time <= HOUR + 2 * DAY);
    expect(hourly.length).toBeGreaterThanOrEqual(47);
    expect(hourly.length).toBeLessThanOrEqual(49);
    const daily = kept.filter((b) => now - b.time > HOUR + 2 * DAY);
    expect(daily.length).toBeLessThanOrEqual(2);
    expect(kept.length).toBeLessThan(130);
  });

  it('löscht sehr alte Sicherungen, aber nie manuelle', () => {
    const now = 100 * DAY;
    const keep = backupsToKeep(
      [
        { key: 'alt', time: now - 60 * DAY, reason: 'auto' },
        { key: 'manuell', time: now - 90 * DAY, reason: 'manual' },
      ],
      now,
    );
    expect(keep.has('alt')).toBe(false);
    expect(keep.has('manuell')).toBe(true);
  });
});

describe('Sicherungspunkte in IndexedDB', () => {
  it('sichert, listet und stellt wieder her – Texte werden nur einmal gespeichert', async () => {
    const p = createSampleProject();
    const t0 = 50 * DAY;
    const a = await createBackup(p, 'auto', t0);
    const p2 = produce(p, (d) => {
      addCode(d, { name: 'Neuer Code nach Sicherung 1' });
    });
    const b = await createBackup(p2, 'manual', t0 + MIN);
    // gleiche Texte → gleiche Hashes
    expect(b.hashes.sort()).toEqual(a.hashes.sort());
    expect(a.documents).toBe(3);

    const list = await listBackups(p.id);
    expect(list.map((x) => x.key)).toEqual([b.key, a.key]);

    const restored = await loadBackup(a.key);
    expect(restored).not.toBeNull();
    expect(Object.keys(restored!.codes).length).toBe(Object.keys(p.codes).length);
    expect(Object.keys(restored!.segments).length).toBe(Object.keys(p.segments).length);
    for (const d of Object.values(p.documents)) expect(restored!.documents[d.id].text).toBe(d.text);
    const restored2 = await loadBackup(b.key);
    expect(Object.values(restored2!.codes).some((c) => c.name === 'Neuer Code nach Sicherung 1')).toBe(true);
  });

  it('räumt alte Sicherungen und nicht mehr benötigte Texte auf', async () => {
    const p = createSampleProject();
    const old = 10 * DAY;
    await createBackup(p, 'auto', old);
    const changed = produce(p, (d) => {
      const doc = Object.values(d.documents)[0];
      doc.text = doc.text + '\nNeuer Absatz';
    });
    const now = old + 40 * DAY;
    await createBackup(changed, 'auto', now);
    // die alte Sicherung (40 Tage) fällt aus der Aufbewahrung
    expect((await listBackups(p.id)).length).toBe(1);
    expect(await pruneBackups(p.id, now)).toBe(0);
    expect(await collectGarbage()).toBe(0); // bereits beim Anlegen aufgeräumt
    await deleteAllBackups(p.id);
    expect(await listBackups(p.id)).toEqual([]);
  });
});

describe('Unvollständige Sicherung', () => {
  it('fehlt ein gespeicherter Text, wird die Sicherung abgelehnt statt ein leeres Dokument wiederherzustellen', async () => {
    const { createStore, keys, del } = await import('idb-keyval');
    const { IncompleteBackupError } = await import('../src/io/backups');
    const p = { ...createSampleProject(), id: 'p-incomplete' };
    const info = (await createBackup(p, 'manual', 1_000_000))!;
    expect((await loadBackup(info.key))!.documents).toBeDefined();
    // einen Text aus dem Browserspeicher entfernen (beschädigter Speicher)
    const texts = createStore('qualicode-backup-texts', 'texts');
    const all = await keys(texts);
    expect(all.length).toBeGreaterThan(0);
    await del(all[0], texts);
    await expect(loadBackup(info.key)).rejects.toBeInstanceOf(IncompleteBackupError);
  });
});
