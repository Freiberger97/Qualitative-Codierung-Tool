import type { ChangeEntry, ID, Project } from './types';
import { uid } from './ids';

/** Höchstzahl der aufbewahrten Einträge */
export const CHANGELOG_LIMIT = 500;
/** Gleiche Änderungen derselben Person innerhalb dieser Zeit werden zusammengefasst. */
const COALESCE_MS = 2 * 60_000;

/** Trägt eine Änderung ein (für Immer-Drafts). */
export function recordChange(p: Project, by: ID, label: string, at = new Date().toISOString()): void {
  p.changelog ??= {};
  const entries = Object.values(p.changelog);
  let last: ChangeEntry | undefined;
  for (const e of entries) if (e.by === by && (!last || e.at > last.at)) last = e;
  if (last && last.label === label && Date.parse(at) - Date.parse(last.at) < COALESCE_MS) {
    last.at = at;
    last.count = (last.count ?? 1) + 1;
    return;
  }
  const id = uid();
  p.changelog[id] = { id, at, by, label, count: 1 };
  if (entries.length + 1 > CHANGELOG_LIMIT) pruneChangelog(p);
}

export function pruneChangelog(p: Project, limit = CHANGELOG_LIMIT): void {
  const list = Object.values(p.changelog ?? {}).sort((a, b) => b.at.localeCompare(a.at));
  for (const e of list.slice(limit)) delete p.changelog[e.id];
}

export function sortedChanges(p: Project): ChangeEntry[] {
  return Object.values(p.changelog ?? {}).sort((a, b) => b.at.localeCompare(a.at));
}
