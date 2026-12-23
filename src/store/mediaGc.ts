import { docIdOfKey, mediaKeys, removeKey } from '../io/mediaStore';
import { storedDocumentIds } from '../io/persistence';
import { anyOpenElsewhere } from '../io/projectLock';
import { useStore } from './store';

/**
 * Aufnahmen und Original-PDFs gelöschter Dokumente aus dem Browser entfernen.
 * Läuft beim Start und beim Schließen eines Projekts – also erst, wenn ein
 * Löschen nicht mehr rückgängig gemacht werden kann. Behalten wird alles, was
 * zu einem gespeicherten oder dem geöffneten Projekt gehört – auch zu Ständen, die
 * „Rückgängig“ zurückholen kann. Ist in einem anderen Tab ein Projekt offen, kennt
 * dieser Tab dessen Rückgängig-Schritte nicht: dann wird nicht aufgeräumt.
 */
let running: Promise<number> | null = null;

export function collectMediaGarbage(): Promise<number> {
  return (running ??= (async () => {
    try {
      const keys = await mediaKeys();
      if (!keys.length || (await anyOpenElsewhere())) return 0;
      const known = await storedDocumentIds();
      const st = useStore.getState();
      for (const p of [st.project, ...[...st.past, ...st.future].map((e) => e.project)]) for (const id of Object.keys(p?.documents ?? {})) known.add(id);
      const orphans = keys.filter((k) => !known.has(docIdOfKey(k)));
      await Promise.all(orphans.map((k) => removeKey(k).catch(() => undefined)));
      return orphans.length;
    } finally {
      running = null;
    }
  })());
}
