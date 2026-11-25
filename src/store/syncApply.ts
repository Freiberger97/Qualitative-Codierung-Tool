import type { Project } from '../model/types';
import { mergeProjects, sameContent } from '../model/merge';
import { loadProject, saveProject } from '../io/persistence';
import { useStore, applyExternalProject } from './store';

/**
 * Übernimmt einen beim Abgleich zusammengeführten Stand und speichert ihn SOFORT
 * im Browser – auch wenn das Projekt inzwischen geschlossen wurde.
 *
 * Erst danach darf der Abgleich seinen Zustand (Ausgangsstände, Fingerabdruck)
 * fortschreiben. In umgekehrter Reihenfolge sähe der nächste Abgleich nach einem
 * geschlossenen Tab die eben übernommene Arbeit der anderen als „hier gelöscht“ an
 * und entfernte sie bei allen.
 *
 * `start` ist der Stand, mit dem der Abgleich begonnen hat. `diverged`: es wurde
 * währenddessen weitergearbeitet, die neuen eigenen Änderungen stehen noch aus.
 */
export async function adoptSynced(start: Project, merged: Project): Promise<{ diverged: boolean }> {
  const current = useStore.getState().project;
  if (current && current.id === start.id) {
    const diverged = current !== start;
    // eigene Stände: Löschmarken nicht anwenden (siehe MergeOptions)
    const next = diverged ? mergeProjects(start, current, merged, { tombstones: false }).merged : merged;
    // Rückgängig-Verlauf anpassen, sofern nicht parallel weitergearbeitet wurde
    applyExternalProject(next, diverged ? undefined : start);
    const applied = useStore.getState().project;
    if (applied) await saveProject(applied);
    return { diverged };
  }
  const stored = await loadProject(start.id);
  if (!stored) return { diverged: false }; // Projekt gelöscht
  // Der gespeicherte Stand ist entweder der Ausgangspunkt (oder älter: noch nicht gespeicherte
  // Schritte stecken in `merged`) oder neuer, wenn bis zum Schließen weitergearbeitet wurde.
  const newer = stored.updatedAt > start.updatedAt && !sameContent(stored, start);
  const next = newer ? mergeProjects(start, stored, merged, { tombstones: false }).merged : merged;
  await saveProject({ ...next, id: start.id });
  return { diverged: false };
}
