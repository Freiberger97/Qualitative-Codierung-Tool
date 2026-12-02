import type { Project } from './types';

/**
 * Löschmarken: Das Projekt merkt sich, was wann gelöscht wurde. Ohne sie käme
 * Gelöschtes beim Zusammenführen zurück, sobald kein gemeinsamer Ausgangsstand
 * vorliegt (neue Person, lange liegen gebliebene Datei) oder jemand das Objekt
 * gerade erst übernommen hat, bevor es hier gelöscht wurde.
 */

export type Tombstones = Record<string, number>;

/** Sammlungen mit Löschmarken und ihr Kürzel im Schlüssel */
export const TOMB_COLLECTIONS = [
  ['codes', 'c'],
  ['documents', 'd'],
  ['documentGroups', 'g'],
  ['segments', 's'],
  ['summaries', 'm'],
  ['logbook', 'l'],
  ['progress', 'p'],
] as const;

export type TombCollection = (typeof TOMB_COLLECTIONS)[number][0];

const PREFIX: Record<string, string> = Object.fromEntries(TOMB_COLLECTIONS);
const COLLECTION: Record<string, TombCollection> = Object.fromEntries(TOMB_COLLECTIONS.map(([c, p]) => [p, c]));

export const tombKey = (collection: TombCollection, id: string) => `${PREFIX[collection]}:${id}`;

const DAY = 86_400_000;
/** Codierungen und Fortschrittsmarken werden oft gelöscht – ihre Marken nur begrenzt aufbewahren */
const SHORT_LIVED = new Set(['s', 'p']);
const SHORT_DAYS = 120;
const SHORT_LIMIT = 4000;
const LONG_LIMIT = 4000;

/** Entfernt alte und überzählige Marken (liefert dasselbe Objekt, wenn nichts zu tun ist). */
export function pruneTombstones(tombs: Tombstones, now = Date.now()): Tombstones {
  const short: [string, number][] = [];
  const long: [string, number][] = [];
  let dropped = false;
  for (const [k, t] of Object.entries(tombs)) {
    if (typeof t !== 'number' || !Number.isFinite(t)) {
      dropped = true;
      continue;
    }
    if (SHORT_LIVED.has(k.slice(0, 1))) {
      if (now - t > SHORT_DAYS * DAY) dropped = true;
      else short.push([k, t]);
    } else long.push([k, t]);
  }
  const cap = (list: [string, number][], limit: number) => {
    if (list.length <= limit) return list;
    dropped = true;
    // bei gleichem Zeitpunkt nach Schlüssel – alle behalten so dieselben Marken
    return list.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0, limit);
  };
  const s = cap(short, SHORT_LIMIT);
  const l = cap(long, LONG_LIMIT);
  return dropped ? Object.fromEntries([...l, ...s]) : tombs;
}

/** Dieselben Löschmarken? (fehlend und leer gelten als gleich) */
export function sameTombstones(a: Tombstones | undefined, b: Tombstones | undefined): boolean {
  if (a === b) return true;
  const ka = a ? Object.keys(a) : [];
  if (ka.length !== (b ? Object.keys(b).length : 0)) return false;
  return ka.every((k) => b![k] === a![k]);
}

/**
 * Bringt `from` Löschmarken mit, die `into` noch nicht (oder älter) kennt – für Objekte, die
 * `into` gar nicht hat? Dann unterscheiden sich die Stände nur in den Marken; sie sollen
 * trotzdem übernommen und weitergegeben werden (z. B. wenn die Datei der löschenden Person
 * später verschwindet). Abgelaufene Marken zählen nicht.
 */
export function hasNewTombstones(from: Tombstones | undefined, into: Project, now = Date.now()): boolean {
  if (!from) return false;
  const mine = into.deleted ?? {};
  for (const [k, t] of Object.entries(from)) {
    if (typeof t !== 'number' || !Number.isFinite(t) || (mine[k] ?? -Infinity) >= t) continue;
    if (SHORT_LIVED.has(k.slice(0, 1)) && now - t > SHORT_DAYS * DAY) continue;
    const coll = COLLECTION[k.slice(0, 1)];
    const items = coll ? (into[coll] as Record<string, unknown> | undefined) : undefined;
    if (items && k.slice(2) in items) continue; // vorhanden: das klärt die Zusammenführung des Inhalts
    return true;
  }
  return false;
}

/** Vereinigt zwei Sätze von Löschmarken (jeweils der spätere Zeitpunkt). */
export function unionTombstones(a: Tombstones | undefined, b: Tombstones | undefined): Tombstones {
  if (!a || a === b) return b ?? a ?? {};
  if (!b) return a;
  let out: Tombstones | null = null;
  for (const [k, t] of Object.entries(a)) {
    if ((b[k] ?? -Infinity) < t) (out ??= { ...b })[k] = t;
  }
  return out ?? b;
}

/** Marken von Objekten entfernen, die (wieder) vorhanden sind. */
export function dropPresent(tombs: Tombstones, p: Project): Tombstones {
  let out: Tombstones | null = null;
  for (const k of Object.keys(tombs)) {
    const coll = COLLECTION[k.slice(0, 1)];
    const items = coll ? (p[coll] as Record<string, unknown> | undefined) : undefined;
    if (items && k.slice(2) in items) delete (out ??= { ...tombs })[k];
  }
  return out ?? tombs;
}

/**
 * Führt die Löschmarken beim Übergang von `prev` nach `next` fort:
 *  - was in `prev` vorhanden war und in `next` fehlt, erhält eine Marke;
 *  - was in `next` (wieder) vorhanden ist, verliert seine Marke. Mit `revive`
 *    erhalten wiederhergestellte Objekte (z. B. durch „Rückgängig“) einen neuen
 *    Änderungszeitpunkt – so setzt sich das Wiederherstellen auch bei anderen
 *    durch, die das Löschen schon übernommen hatten.
 */
export function carryTombstones(prev: Project | null, next: Project, opts: { now?: number; revive?: boolean } = {}): Project {
  const now = opts.now ?? Date.now();
  const before = next.deleted ?? {};
  let tombs = unionTombstones(prev?.deleted, before);
  let revived: [TombCollection, string, number][] | null = null;
  if (prev) {
    for (const [coll] of TOMB_COLLECTIONS) {
      const a = (prev[coll] ?? {}) as Record<string, unknown>;
      const b = (next[coll] ?? {}) as Record<string, unknown>;
      if (a === b) continue;
      for (const id of Object.keys(a)) {
        if (id in b) continue;
        const k = tombKey(coll, id);
        if (tombs[k] === undefined) {
          if (tombs === before || tombs === prev.deleted) tombs = { ...tombs };
          // gelöscht wurde die Fassung, die hier vorlag – also nach deren letzter Änderung
          // (auch wenn die Uhr der Person, die sie geändert hat, vorging)
          const changed = Date.parse((a[id] as { updatedAt?: string } | undefined)?.updatedAt ?? '');
          tombs[k] = Number.isFinite(changed) ? Math.max(now, changed + 1) : now;
        }
      }
      for (const id of Object.keys(b)) {
        if (id in a) continue;
        const k = tombKey(coll, id);
        const marked = tombs[k];
        if (marked === undefined) continue;
        if (tombs === before || tombs === prev.deleted) tombs = { ...tombs };
        delete tombs[k];
        if (opts.revive) (revived ??= []).push([coll, id, marked]);
      }
    }
  } else tombs = dropPresent(tombs, next);
  tombs = pruneTombstones(tombs, now);
  let out = next;
  if (tombs !== before && (Object.keys(tombs).length || next.deleted)) out = { ...out, deleted: tombs };
  if (revived) {
    const patch: Partial<Record<TombCollection, Record<string, unknown>>> = {};
    for (const [coll, id, marked] of revived) {
      const items = (patch[coll] ??= { ...(out[coll] as Record<string, unknown>) });
      // nach der Löschmarke, auch wenn diese wegen einer vorgehenden Uhr in der Zukunft liegt –
      // sonst gälte das Wiederherstellen bei den anderen als älter als das Löschen
      items[id] = { ...(items[id] as object), updatedAt: new Date(Math.max(now, marked + 1)).toISOString() };
    }
    out = { ...out, ...(patch as Partial<Project>) };
  }
  return out;
}
