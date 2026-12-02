import type { ID, Project } from './types';

/**
 * Änderungszeitpunkt je Feld. Ändern zwei Personen dasselbe Feld, gewinnt die zuletzt
 * vorgenommene Änderung DIESES Feldes – nicht die zuletzt geänderte Fassung des ganzen Objekts.
 * Sonst entschieden Beteiligte, die eine Kollision zu verschiedenen Zeitpunkten sehen, je nach
 * unbeteiligten späteren Änderungen am selben Objekt verschieden, und die Stände blieben
 * dauerhaft auseinander (bei drei und mehr Personen).
 *
 * Schlüssel: Feldname, bei Dokumentvariablen „variables.<Name>“.
 */
export type FieldTimes = Record<string, string>;

interface Stamped {
  updatedAt?: string;
  fieldTimes?: FieldTimes;
}

/** Felder, die keinen eigenen Zeitpunkt brauchen */
const SKIP = new Set(['updatedAt', 'fieldTimes', 'id', 'createdAt']);
/** Felder, die je Schlüssel zusammengeführt werden */
export const PER_KEY_FIELDS = new Set(['variables']);

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Zeitpunkt der letzten Änderung eines Feldes (ohne eigenen Eintrag: der des Objekts) */
export function fieldTime(e: Stamped | undefined, key: string): string {
  return e?.fieldTimes?.[key] ?? e?.updatedAt ?? '';
}

/** Welche Felder (bzw. Variablen) unterscheiden sich zwischen zwei Fassungen eines Objekts? */
export function changedFields(prev: object, next: object): string[] {
  const out: string[] = [];
  const a = prev as Record<string, unknown>;
  const b = next as Record<string, unknown>;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (SKIP.has(k) || same(a[k], b[k])) continue;
    if (PER_KEY_FIELDS.has(k)) {
      const av = (a[k] ?? {}) as Record<string, unknown>;
      const bv = (b[k] ?? {}) as Record<string, unknown>;
      for (const sub of new Set([...Object.keys(av), ...Object.keys(bv)])) if (!same(av[sub], bv[sub])) out.push(`${k}.${sub}`);
    } else out.push(k);
  }
  return out;
}

const STAMPED_COLLECTIONS = ['codes', 'documents', 'documentGroups', 'segments', 'summaries', 'logbook'] as const;

/**
 * Nach einer eigenen Änderung (`prev` → `next`): geänderte Objekte erhalten den Änderungszeitpunkt,
 * ihre geänderten Felder den Feldzeitpunkt. Mutiert `draft` (Immer-Entwurf von `next`).
 */
export function stampChanges(prev: Project, next: Project, draft: Project, iso: string): void {
  for (const coll of STAMPED_COLLECTIONS) {
    const a = (prev[coll] ?? {}) as Record<ID, Stamped>;
    const b = (next[coll] ?? {}) as Record<ID, Stamped>;
    if (a === b) continue;
    const d = draft[coll] as Record<ID, Stamped>;
    for (const [id, e] of Object.entries(b)) {
      const old = a[id];
      if (old === e) continue;
      if (e.updatedAt === old?.updatedAt) d[id].updatedAt = iso;
      if (!old) continue; // neu: der Zeitpunkt des Objekts gilt für alle Felder
      const fields = changedFields(old, e);
      if (!fields.length) continue;
      const times = { ...(old.fieldTimes ?? {}) };
      for (const f of fields) times[f] = iso;
      d[id].fieldTimes = times;
    }
  }
}

/** Feldzeitpunkte prüfen (Dateien von außen) */
export function sanitizeFieldTimes(e: Stamped): void {
  const ft = e.fieldTimes;
  if (ft === undefined) return;
  if (!ft || typeof ft !== 'object' || Array.isArray(ft)) {
    delete e.fieldTimes;
    return;
  }
  for (const [k, v] of Object.entries(ft)) if (typeof v !== 'string') delete ft[k];
}
