import { docIdOfKey, mediaKeys, removeKey } from '../io/mediaStore';
import { storedDocumentIds } from '../io/persistence';
import { useStore } from './store';

/**
 * Aufnahmen und Original-PDFs gelöschter Dokumente aus dem Browser entfernen.
 * Läuft beim Start und beim Schließen eines Projekts – also erst, wenn ein
 * Löschen nicht mehr rückgängig gemacht werden kann. Behalten wird alles, was
 * zu einem gespeicherten oder dem geöffneten Projekt gehört.
 */
let running: Promise<number> | null = null;

export function collectMediaGarbage(): Promise<number> {
  return (running ??= (async () => {
    try {
      const keys = await mediaKeys();
      if (!keys.length) return 0;
      const known = await storedDocumentIds();
      const st = useStore.getState();
      for (const id of Object.keys(st.project?.documents ?? {})) known.add(id);
      const orphans = keys.filter((k) => !known.has(docIdOfKey(k)));
      await Promise.all(orphans.map((k) => removeKey(k).catch(() => undefined)));
      return orphans.length;
    } finally {
      running = null;
    }
  })());
}
