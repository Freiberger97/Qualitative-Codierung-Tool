import { create } from 'zustand';
import type { Project } from '../model/types';
import { LockedError } from '../io/crypto';
import { useStore, replaceProject, toast, openProject } from './store';
import { createBackup, IncompleteBackupError, listBackups, loadBackup, type BackupInfo, type BackupReason } from '../io/backups';
import {
  fileBackupSupported,
  filePermission,
  getLinkedFile,
  linkFile,
  unlinkFile,
  writeProjectToFile,
  type LinkedFile,
} from '../io/fileBackup';
import { loadUiPref, saveUiPref, saveProject } from '../io/persistence';
import { saveEverythingNow } from './autosave';
import { uid } from '../model/ids';
import { restoreKeepingNewer } from '../model/merge';
import { confirmDialog } from '../components/common/modal';
import { t, locale } from '../i18n';

/**
 * Automatische Sicherung: Im eingestellten Intervall (Standard: jede Minute)
 * wird – sofern sich etwas geändert hat – ein Sicherungspunkt im Browser
 * angelegt und ggf. die verknüpfte Datei auf dem Gerät aktualisiert.
 */

export type FileStatus = 'unsupported' | 'none' | 'ok' | 'needs-permission' | 'error';

interface BackupState {
  intervalMin: number;
  lastBackupAt: number | null;
  lastFileWriteAt: number | null;
  fileName: string | null;
  fileStatus: FileStatus;
  fileError: string | null;
  /** Warum der letzte Sicherungspunkt nicht angelegt werden konnte */
  error: string | null;
  /** Wird nach jeder neuen Sicherung erhöht (für Listen-Aktualisierung) */
  revision: number;
}

export const useBackup = create<BackupState>(() => ({
  intervalMin: loadUiPref('global', 'backupInterval', 1),
  lastBackupAt: null,
  lastFileWriteAt: null,
  fileName: null,
  fileStatus: fileBackupSupported() ? 'none' : 'unsupported',
  fileError: null,
  error: null,
  revision: 0,
}));

let lastBackedUp: Project | null = null;
let lastWrittenToFile: Project | null = null;
let linked: LinkedFile | null = null;
let running: Promise<BackupInfo | null> | null = null;

const currentProject = () => useStore.getState().project;

async function refreshFileState(projectId: string) {
  if (!fileBackupSupported()) {
    useBackup.setState({ fileStatus: 'unsupported', fileName: null });
    return;
  }
  // inzwischen kann ein anderes Projekt offen sein: dessen Sicherungsdatei nicht verwechseln
  const current = () => currentProject()?.id === projectId;
  try {
    const file = await getLinkedFile(projectId);
    if (!current()) return;
    linked = file;
  } catch (e) {
    if (!current()) return;
    linked = null;
    useBackup.setState({ fileStatus: 'none', fileName: null, fileError: (e as Error).message });
    toast((e as Error).message, 'error', { ms: 8000 });
    return;
  }
  if (!linked) {
    useBackup.setState({ fileStatus: 'none', fileName: null, lastFileWriteAt: null });
    return;
  }
  const { handle, name } = linked;
  const perm = await filePermission(handle);
  if (current()) useBackup.setState({ fileName: name, fileStatus: perm === 'granted' ? 'ok' : 'needs-permission', fileError: null });
}

/** Führt eine Sicherung durch, wenn sich das Projekt seit der letzten geändert hat. */
export async function runBackup(reason: BackupReason = 'auto', force = false): Promise<BackupInfo | null> {
  // Ausdrücklich verlangte Sicherungen (z. B. vor dem Wiederherstellen) warten auf eine laufende, statt auszufallen
  while (running) {
    if (reason === 'auto' && !force) return null;
    await running;
  }
  const project = currentProject();
  if (!project) return null;
  const job = backup(project, linked, reason, force);
  running = job.finally(() => (running = null));
  return running;
}

async function backup(project: Project, file: LinkedFile | null, reason: BackupReason, force: boolean): Promise<BackupInfo | null> {
  let info: BackupInfo | null = null;
  // Anzeige nur ändern, solange dieses Projekt noch offen ist
  const show = (patch: Partial<BackupState>) => {
    if (currentProject()?.id === project.id) useBackup.setState(patch);
  };
  if (force || project !== lastBackedUp) {
    try {
      info = await createBackup(project, reason);
      if (currentProject()?.id === project.id) lastBackedUp = project;
      show({ lastBackupAt: info.time, revision: useBackup.getState().revision + 1, error: null });
    } catch (e) {
      // Der volle Browserspeicher darf die Datei auf dem Gerät nicht verhindern: unten geht es weiter
      console.error('Sicherung fehlgeschlagen', e);
      const first = !useBackup.getState().error;
      show({ error: (e as Error).message || String(e) });
      if (first && reason === 'auto') toast(backupFailed(), 'error', { ms: 12000 });
    }
  }
  const status = useBackup.getState().fileStatus;
  // auch nach einem Fehler wieder versuchen: Oft ist er vorübergehend (Virenscanner, Cloud-Ordner, Netzlaufwerk)
  if (file && (status === 'ok' || status === 'error') && (force || project !== lastWrittenToFile)) {
    try {
      await writeProjectToFile(file.handle, project);
      if (currentProject()?.id === project.id) lastWrittenToFile = project;
      show({ lastFileWriteAt: Date.now(), fileStatus: 'ok', fileError: null });
    } catch (e) {
      if (e instanceof LockedError) {
        // verschlüsseltes Projekt ohne Passwort auf diesem Gerät: nichts (unverschlüsselt) schreiben
        show({ fileError: t('Projekt ist verschlüsselt – Passwort eingeben, damit die Sicherungsdatei geschrieben wird.') });
      } else {
        const perm = await filePermission(file.handle);
        show({ fileStatus: perm === 'granted' ? 'error' : 'needs-permission', fileError: (e as Error).message });
      }
    }
  }
  return info;
}

const backupFailed = () =>
  t("Der Sicherungspunkt konnte nicht angelegt werden: {0} Bitte das Projekt als Projektdatei sichern.", [`${(useBackup.getState().error ?? t("unbekannter Fehler")).replace(/[.\s]*$/, '')}.`]);

/** Sicherheitskopie vor einem Schritt, der viel ersetzt. Gelingt sie nicht, entscheidet die Person. */
async function safeToReplace(backedUp: Promise<BackupInfo | null>): Promise<boolean> {
  if (await backedUp.catch(() => null)) return true;
  return confirmDialog({
    title: t("Ohne Sicherheitskopie fortfahren?"),
    message: t("Der aktuelle Stand konnte vorher nicht gesichert werden – vermutlich ist der Speicher voll. Wenn Sie fortfahren, lässt er sich nur mit „Rückgängig“ zurückholen, solange das Projekt geöffnet bleibt."),
    confirmLabel: t("Trotzdem fortfahren"),
    danger: true,
  });
}

/** Startet den Sicherungsdienst. Gibt eine Aufräumfunktion zurück. */
export function startBackupService(): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  let projectId: string | null = null;

  const schedule = () => {
    if (timer) clearInterval(timer);
    const ms = Math.max(1, useBackup.getState().intervalMin) * 60_000;
    timer = setInterval(() => void runBackup('auto'), ms);
  };

  const onProject = (p: Project | null) => {
    const id = p?.id ?? null;
    if (id === projectId) return;
    projectId = id;
    // Beim Öffnen gilt der geladene Stand als gesichert
    lastBackedUp = p;
    lastWrittenToFile = null;
    linked = null;
    useBackup.setState({ lastBackupAt: null, lastFileWriteAt: null, fileName: null, fileStatus: fileBackupSupported() ? 'none' : 'unsupported', fileError: null, error: null });
    if (p) {
      void refreshFileState(p.id);
      void listBackups(p.id)
        .then((list) => currentProject()?.id === p.id && useBackup.setState({ lastBackupAt: list[0]?.time ?? null }))
        .catch((e) => console.error(e));
    }
  };

  onProject(currentProject());
  const unsubProject = useStore.subscribe((s, prev) => {
    if (s.project?.id !== prev.project?.id) onProject(s.project);
  });
  const unsubInterval = useBackup.subscribe((s, prev) => {
    if (s.intervalMin !== prev.intervalMin) schedule();
  });
  const onHide = () => {
    if (document.visibilityState === 'hidden') void runBackup('close');
  };
  document.addEventListener('visibilitychange', onHide);
  schedule();
  return () => {
    if (timer) clearInterval(timer);
    unsubProject();
    unsubInterval();
    document.removeEventListener('visibilitychange', onHide);
  };
}

export function setBackupInterval(min: number) {
  useBackup.setState({ intervalMin: min });
  saveUiPref('global', 'backupInterval', min);
}

/* ------------------------------------------------------------------ */
/* Aktionen für die Oberfläche                                         */
/* ------------------------------------------------------------------ */

export async function backupNow() {
  const info = await runBackup('manual', true);
  if (info) toast(t("Sicherungspunkt angelegt"), 'success');
  else toast(backupFailed(), 'error', { ms: 12000 });
}

/**
 * Stellt einen Sicherungspunkt wieder her. `keepNewer` (für geteilte Projekte): Was seit der
 * Sicherung neu hinzugekommen ist – auch von anderen –, bleibt erhalten; sonst würde es beim
 * nächsten Abgleich bei allen gelöscht.
 */
/** Lädt einen Sicherungspunkt; meldet verständlich, wenn er fehlt oder unvollständig ist. */
export async function loadBackupChecked(key: string): Promise<Project | null> {
  try {
    const backup = await loadBackup(key);
    if (!backup) toast(t("Sicherung nicht gefunden"), 'error');
    return backup;
  } catch (e) {
    if (!(e instanceof IncompleteBackupError)) throw e;
    toast(t("Dieser Sicherungspunkt ist unvollständig (es fehlt der Text von: {0}) und wird deshalb nicht verwendet. Bitte einen anderen wählen.", [e.documents.join(', ')]), 'error', {
      ms: 10000,
    });
    return null;
  }
}

export async function restoreBackup(key: string, opts: { keepNewer?: boolean } = {}) {
  const backup = await loadBackupChecked(key);
  if (!backup) return;
  // aktuellen Stand vorher sichern
  if (!(await safeToReplace(runBackup('before-restore', true)))) return;
  const time = new Date(Number(key.split(':').pop())).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' });
  const current = currentProject();
  replaceProject(t("Sicherung vom {0} wiederhergestellt", [time]), opts.keepNewer && current ? restoreKeepingNewer(current, backup) : backup);
  toast(t("Sicherung vom {0} wiederhergestellt", [time]), 'success', { undo: true });
}

export async function openBackupAsCopy(key: string) {
  const backup = await loadBackupChecked(key);
  if (!backup) return;
  // das geöffnete Projekt wird gleich verlassen: nur mit gespeichertem Stand (ein Fehlschlag wird gemeldet)
  if (!(await saveEverythingNow())) return;
  const time = new Date(Number(key.split(':').pop())).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' });
  backup.id = uid();
  backup.name = t("{0} (Sicherung {1})", [backup.name, time]);
  // die Kopie erbt die heutige Verschlüsselung (eine Sicherung von vor dem Einschalten wäre sonst offen)
  const current = currentProject();
  if (current) {
    backup.encryption = current.encryption;
    backup.encryptionOff = current.encryptionOff;
  }
  await saveProject(backup);
  openProject(backup);
  toast(t("Sicherung als eigenes Projekt geöffnet"), 'success');
}

export async function linkBackupFile() {
  const p = currentProject();
  if (!p) return;
  try {
    const l = await linkFile(p);
    if (!l) return;
    linked = l;
    useBackup.setState({ fileName: l.name, fileStatus: 'ok', fileError: null });
    await runBackup('manual', true);
    toast(t("Sicherungsdatei „{0}“ verknüpft – wird jede Minute aktualisiert", [l.name]), 'success');
  } catch (e) {
    toast(t("Datei konnte nicht verknüpft werden: {0}", [(e as Error).message]), 'error');
  }
}

export async function resumeFileBackup() {
  if (!linked) return;
  const perm = await filePermission(linked.handle, true);
  useBackup.setState({ fileStatus: perm === 'granted' ? 'ok' : 'needs-permission' });
  if (perm === 'granted') {
    lastWrittenToFile = null;
    await runBackup('auto');
  }
}

export async function unlinkBackupFile() {
  const p = currentProject();
  if (!p) return;
  await unlinkFile(p.id);
  linked = null;
  useBackup.setState({ fileName: null, fileStatus: fileBackupSupported() ? 'none' : 'unsupported', lastFileWriteAt: null });
}
