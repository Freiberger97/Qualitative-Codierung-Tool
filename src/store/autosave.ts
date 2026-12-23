import type { Project } from '../model/types';
import { saveProject } from '../io/persistence';
import { useStore, toast, dismissToast } from './store';
import { commitPendingInput } from './pendingInput';
import { hasUnsavedEditor } from '../components/common/modal';
import { exportProjectFile } from './exportActions';
import { t } from '../i18n';

/**
 * Automatisches Speichern in IndexedDB: kurz nach jeder Änderung, außerdem sofort, wenn die Seite
 * verlassen wird oder in den Hintergrund geht (Android beendet Hintergrund-Apps ohne Vorwarnung).
 * Schlägt es fehl, erfährt man es deutlich – und es wird weiter versucht.
 */
const DELAY = 600;
const RETRY = 15_000;

let lastSaved: Project | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<boolean> | null = null;
let errorToast: string | null = null;

const plan = (ms: number) => {
  clearTimeout(timer);
  timer = setTimeout(() => void flushSave(), ms);
};

function reportFailure() {
  if (errorToast && useStore.getState().toasts.some((x) => x.id === errorToast)) return;
  errorToast = toast(
    t("Änderungen konnten nicht gespeichert werden – vermutlich ist der Speicher voll. Bitte das Projekt jetzt als Datei sichern, bevor Sie das Fenster schließen."),
    'error',
    { ms: 0, action: { label: t("Als Datei sichern"), run: () => void exportProjectFile() } },
  );
}

function reportSuccess() {
  if (!errorToast) return;
  dismissToast(errorToast);
  errorToast = null;
  toast(t("Alle Änderungen sind wieder gespeichert"), 'success');
}

/** Speichert ausstehende Änderungen sofort. `false`: Das Speichern ist fehlgeschlagen. */
export async function flushSave(): Promise<boolean> {
  clearTimeout(timer);
  // nie zwei Schreibvorgänge zugleich: der ältere Stand könnte sonst als letzter ankommen
  while (running) await running;
  const p = useStore.getState().project;
  if (!p) return true;
  if (p === lastSaved) {
    // z. B. geändert und gleich rückgängig gemacht: gespeichert ist genau dieser Stand
    if (useStore.getState().saveState !== 'saved') useStore.setState({ saveState: 'saved' });
    return true;
  }
  useStore.setState({ saveState: 'saving' });
  running = saveProject(p).then(
    () => {
      lastSaved = p;
      if (useStore.getState().project === p) useStore.setState({ saveState: 'saved' });
      reportSuccess();
      return true;
    },
    (e) => {
      console.error(e);
      if (useStore.getState().project?.id === p.id) {
        useStore.setState({ saveState: 'error' });
        reportFailure();
        plan(RETRY);
      }
      return false;
    },
  );
  try {
    return await running;
  } finally {
    running = null;
  }
}

/** Feldinhalte übernehmen und speichern – vor Neuladen, Sprachwechsel, Schließen */
export function saveEverythingNow(): Promise<boolean> {
  commitPendingInput();
  return flushSave();
}

export function startAutosave(): () => void {
  lastSaved = useStore.getState().project;
  const unsub = useStore.subscribe((s, prev) => {
    if (s.project === prev.project) return;
    if (!s.project) {
      // geschlossen: closeProjectSafely hat vorher gespeichert bzw. nachgefragt
      clearTimeout(timer);
      if (errorToast) dismissToast(errorToast);
      errorToast = null;
      return;
    }
    // Nur beim Öffnen gilt ein neuer Stand schon als gespeichert; jede Änderung setzt „pending“
    if (s.saveState === 'saved') lastSaved = s.project;
    else plan(DELAY);
  });
  const onHide = () => {
    if (document.visibilityState === 'hidden') void saveEverythingNow();
  };
  const onPageHide = () => void saveEverythingNow();
  const onUnload = (e: BeforeUnloadEvent) => {
    commitPendingInput();
    const s = useStore.getState();
    if (!s.project) return;
    const unsaved = s.saveState !== 'saved' || !!running;
    if (unsaved) void flushSave();
    if (unsaved || hasUnsavedEditor()) e.preventDefault();
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('beforeunload', onUnload);
  return () => {
    unsub();
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('beforeunload', onUnload);
  };
}
