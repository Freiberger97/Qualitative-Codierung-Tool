import { useEffect, useRef } from 'react';

/**
 * Eingaben, die noch im Feld stehen und nicht im Projekt sind: Memos werden verzögert übernommen,
 * Namen und Variablen erst beim Verlassen des Feldes. Vor dem Verlassen der Seite (Neuladen, Tab
 * im Hintergrund, App beendet) müssen sie ins Projekt – ohne dem Feld den Fokus zu nehmen.
 */
const inputs = new Set<() => void>();

export function commitPendingInput() {
  for (const commit of [...inputs]) commit();
}

/** Meldet ein Feld an. `commit` übernimmt seinen Inhalt, falls er vom Projekt abweicht. */
export function usePendingInput(commit: () => unknown) {
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => {
    const run = () => void latest.current();
    inputs.add(run);
    return () => void inputs.delete(run);
  }, []);
}
