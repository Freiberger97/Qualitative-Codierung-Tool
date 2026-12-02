// Hilfsmodul (kein Test) für tests/syncConvergeFuzz.test.ts und tests/syncDiverge3.test.ts.
// Zufallstest: drei Personen arbeiten gleichzeitig über einen gemeinsamen Ordner.
// Nach dem Ende der Arbeit und einigen Abgleichrunden müssen alle denselben Stand haben
// und der Abgleich muss zur Ruhe kommen (keine weiteren Schreibvorgänge).
import { produce } from 'immer';
import { sameContent } from '../src/model/merge';
import { createSampleProject } from '../src/model/sample';
import { addCode, deleteCode, deleteDocument } from '../src/model/projectOps';
import { addSegment, adjustSegmentsForEdit } from '../src/model/segments';
import { carryTombstones } from '../src/model/tombstones';
import { stampChanges } from '../src/model/fieldTimes';
import { nowIso } from '../src/model/ids';
import type { Project } from '../src/model/types';
import { MemDir } from './memFolder';
import { person, sync, type Person } from './syncHelpers';

export function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** wie store.update: Änderungszeitpunkt stempeln und Löschmarken fortschreiben */
export function apply(p: Person, recipe: (d: Project) => void) {
  const prev = p.project;
  const next = produce(prev, recipe);
  if (next === prev) return;
  const iso = nowIso();
  const stamped = produce(next, (d) => {
    d.updatedAt = iso;
    stampChanges(prev, next, d, iso);
  });
  p.project = carryTombstones(prev, stamped);
}

export function randomOp(p: Person, r: () => number) {
  const pick = <T,>(xs: T[]): T | undefined => (xs.length ? xs[Math.floor(r() * xs.length)] : undefined);
  const codes = Object.values(p.project.codes);
  const docs = Object.values(p.project.documents);
  const segs = Object.values(p.project.segments);
  const op = Math.floor(r() * 10);
  apply(p, (d) => {
    if (op === 0) addCode(d, { name: pick(['Sonstiges', 'Neu', 'Kontakt', 'Pause'])!, parentId: r() < 0.5 ? null : pick(codes)?.id ?? null });
    else if (op === 1) {
      const c = pick(codes);
      if (c) {
        d.codes[c.id].name = `${c.name.split(' ')[0]} ${Math.floor(r() * 5)}`;
        d.codes[c.id].updatedAt = nowIso(); // wie actions.updateCode
      }
    } else if (op === 2) {
      const c = pick(codes);
      if (c && r() < 0.5) deleteCode(d, c.id);
    } else if (op === 3 || op === 4) {
      const doc = pick(docs);
      const c = pick(codes);
      if (doc && c) {
        const a = Math.floor(r() * doc.text.length);
        addSegment(d.segments, doc.id, c.id, a, Math.min(doc.text.length, a + 1 + Math.floor(r() * 40)), '', p.who.id);
      }
    } else if (op === 5) {
      const s = pick(segs);
      if (s) delete d.segments[s.id];
    } else if (op === 6) {
      const s = pick(segs);
      if (s) d.segments[s.id].comment = `Kommentar ${p.who.name} ${Math.floor(r() * 3)}`;
    } else if (op === 7) {
      const doc = pick(docs);
      if (doc) {
        const at = Math.floor(r() * doc.text.length);
        const neu = r() < 0.6 ? doc.text.slice(0, at) + ` ${p.who.name}${Math.floor(r() * 9)} ` + doc.text.slice(at) : doc.text.slice(0, at) + doc.text.slice(Math.min(doc.text.length, at + 1 + Math.floor(r() * 10)));
        adjustSegmentsForEdit(d.segments, doc.id, doc.text, neu);
        d.documents[doc.id].text = neu;
      }
    } else if (op === 8) {
      const doc = pick(docs);
      if (doc && r() < 0.15) deleteDocument(d, doc.id);
      else if (doc) d.documents[doc.id].variables[pick(['Alter', 'Branche'])!] = `${p.who.name}${Math.floor(r() * 3)}`;
    } else if (r() < 0.5) {
      d.memo = `Memo ${p.who.name} ${Math.floor(r() * 3)}`;
    } else if (r() < 0.5) {
      const v = `V${p.who.name}${Math.floor(r() * 3)}`;
      if (!d.variableNames.includes(v)) d.variableNames.push(v);
    } else {
      const v = pick(d.variableNames);
      if (v) d.variableNames = d.variableNames.filter((x) => x !== v);
    }
  });
}

export async function run(seed: number, opts: { tick?: () => void; log?: (msg: string, people: Person[]) => void } = {}) {
  const r = rng(seed);
  const dir = new MemDir();
  const start = createSampleProject();
  const people = [person('Anna', 'aaaa11', start), person('Ben', 'bbbb22', start), person('Cleo', 'cccc33', start)];
  for (const p of people) await sync(dir, p);
  for (let round = 0; round < 12; round++) {
    for (const p of people) {
      const n = Math.floor(r() * 3);
      for (let i = 0; i < n; i++) {
        opts.tick?.();
        randomOp(p, r);
        opts.log?.(`${p.who.name} op`, people);
      }
      if (r() < 0.7) {
        await sync(dir, p);
        opts.log?.(`${p.who.name} sync`, people);
      }
    }
  }
  for (let i = 0; i < 6; i++)
    for (const p of people) {
      await sync(dir, p);
      opts.log?.(`${p.who.name} sync (Ende)`, people);
    }
  dir.writes = [];
  for (let i = 0; i < 3; i++) for (const p of people) await sync(dir, p);
  const [a, b, c] = people.map((p) => p.project);
  return { same: sameContent(a, b) && sameContent(b, c), writes: dir.writes.length, people };
}

