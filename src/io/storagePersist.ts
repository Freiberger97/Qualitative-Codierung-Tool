/**
 * Dauerhafter Browserspeicher: Ohne diese Zusage darf der Browser die Daten
 * (IndexedDB) bei Speicherknappheit löschen. Chrome/Edge gewähren sie still
 * (z. B. bei installierter App oder häufiger Nutzung), Firefox fragt nach.
 */

export type PersistState = 'persisted' | 'not-persisted' | 'unsupported';

const storage = () => (typeof navigator !== 'undefined' ? navigator.storage : undefined);

export async function persistState(): Promise<PersistState> {
  const s = storage();
  if (!s?.persisted) return 'unsupported';
  try {
    return (await s.persisted()) ? 'persisted' : 'not-persisted';
  } catch {
    return 'unsupported';
  }
}

export async function requestPersistentStorage(): Promise<PersistState> {
  const s = storage();
  if (!s?.persist) return 'unsupported';
  try {
    if (await s.persisted()) return 'persisted';
    return (await s.persist()) ? 'persisted' : 'not-persisted';
  } catch {
    return 'unsupported';
  }
}

let asked = false;
/** Einmal je Sitzung nachfragen, sobald ein Projekt geöffnet wird. */
export function requestPersistenceOnce() {
  if (asked) return;
  asked = true;
  void requestPersistentStorage();
}
