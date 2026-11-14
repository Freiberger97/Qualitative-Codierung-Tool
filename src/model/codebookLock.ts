import type { CodeMap } from './codeTree';
import type { ID } from './types';

/**
 * Gesperrtes Kategoriensystem: Nur die Person, die gesperrt hat, darf Codes
 * anlegen, umbenennen, verschieben, löschen, zusammenführen oder ihre
 * Definitionen ändern. Codieren und Code-Memos bleiben für alle möglich.
 * (Absprache im Team, keine Zugriffskontrolle – es gibt keinen Server.)
 */

/** Felder, die trotz Sperre geändert werden dürfen */
const FREE_FIELDS = new Set(['memo', 'updatedAt']);

/** Hat sich am Kategoriensystem (außer Memos) etwas geändert? */
export function codebookChanged(before: CodeMap, after: CodeMap): boolean {
  if (before === after) return false;
  const a = Object.keys(before);
  const b = Object.keys(after);
  if (a.length !== b.length) return true;
  for (const id of a) {
    const x = before[id] as unknown as Record<string, unknown>;
    const y = after[id] as unknown as Record<string, unknown>;
    if (!y) return true;
    if (x === y) continue;
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (FREE_FIELDS.has(k)) continue;
      if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) return true;
    }
  }
  return false;
}

export function mayEditCodebook(lock: { by: ID } | undefined, me: ID | undefined): boolean {
  return !lock || lock.by === me;
}
