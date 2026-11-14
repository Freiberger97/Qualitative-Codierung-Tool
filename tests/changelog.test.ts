import { produce } from 'immer';
import { recordChange, pruneChangelog, sortedChanges } from '../src/model/changelog';
import { createSampleProject } from '../src/model/sample';
import { mergeProjects } from '../src/model/merge';

describe('Änderungsverlauf', () => {
  it('fasst gleiche Änderungen derselben Person kurz hintereinander zusammen', () => {
    const p = produce(createSampleProject(), (d) => {
      recordChange(d, 'anna', 'Segment-Kommentar bearbeitet', '2026-01-01T10:00:00Z');
      recordChange(d, 'anna', 'Segment-Kommentar bearbeitet', '2026-01-01T10:01:00Z');
      recordChange(d, 'ben', 'Segment-Kommentar bearbeitet', '2026-01-01T10:01:30Z');
      recordChange(d, 'anna', 'Segment-Kommentar bearbeitet', '2026-01-01T10:05:00Z');
    });
    const list = sortedChanges(p);
    expect(list.map((e) => [e.by, e.count])).toEqual([
      ['anna', 1],
      ['ben', 1],
      ['anna', 2],
    ]);
  });

  it('begrenzt die Länge und vereinigt die Verläufe beim Zusammenführen', () => {
    const base = createSampleProject();
    const local = produce(base, (d) => recordChange(d, 'anna', 'Code angelegt', '2026-01-01T10:00:00Z'));
    const remote = produce(base, (d) => recordChange(d, 'ben', 'Code verschoben', '2026-01-01T11:00:00Z'));
    const { merged } = mergeProjects(base, local, remote);
    expect(sortedChanges(merged).map((e) => e.by)).toEqual(['ben', 'anna']);
    const big = produce(base, (d) => {
      for (let i = 0; i < 30; i++) recordChange(d, `p${i}`, `Änderung ${i}`, new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString());
      pruneChangelog(d, 10);
    });
    expect(sortedChanges(big)).toHaveLength(10);
    expect(sortedChanges(big)[0].label).toBe('Änderung 29');
  });
});
