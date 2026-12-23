import { create } from 'zustand';
import type { ID, Project } from '../model/types';
import { sameContent, type MergeConflict } from '../model/merge';
import { sameTombstones } from '../model/tombstones';
import { unlockDialog } from '../components/security/unlock';
import { useStore, toast, openProject } from './store';
import { adoptSynced } from './syncApply';
import { runBackup } from './backupService';
import { saveProject, loadProject, listProjects } from '../io/persistence';
import {
  folderAccessSupported,
  getStoredHandle,
  storeHandle,
  removeStoredHandle,
  pickDirectory,
  handlePermission,
} from '../io/fileBackup';
import {
  folderSyncOnce,
  scanFolderProjects,
  combineFolderProject,
  baseKeyOf,
  type DirLike,
  type PeerInfo,
  type FolderProject,
} from '../io/folderSync';
import { loadFolderState, saveFolderState, peerBaseStore, clearFolderData, dirHandleKey, webdavConfigKey } from '../io/folderStore';
import { getParticipant } from '../io/participant';
import { whenClaimed } from '../io/projectLock';
import { t, tn } from '../i18n';
import { WebDavDir, type WebDavConfig } from '../io/webdav';

/**
 * Zusammenarbeit über einen gemeinsamen, per Sync-Programm abgeglichenen Ordner
 * (z. B. Nextcloud-Desktop-Client). Abgleich jede Minute, beim Verlassen der
 * Seite und auf Knopfdruck.
 */

export type FolderStatus = 'off' | 'idle' | 'syncing' | 'error' | 'needs-permission' | 'needs-name' | 'locked';

interface FolderState {
  supported: boolean;
  linked: boolean;
  folderName: string | null;
  status: FolderStatus;
  error: string | null;
  lastSyncAt: number | null;
  peers: PeerInfo[];
  conflicts: MergeConflict[];
  notes: string[];
}

export const useFolder = create<FolderState>(() => ({
  supported: folderAccessSupported(),
  linked: false,
  folderName: null,
  status: 'off',
  error: null,
  lastSyncAt: null,
  peers: [],
  conflicts: [],
  notes: [],
}));

/** Für die Anzeige: abgelöste Dateien (ältere Datei derselben Person) weglassen */
const visiblePeers = (peers: Record<string, PeerInfo>) => Object.values(peers).filter((p) => p.ignored !== 'superseded');

const handleKey = dirHandleKey;
/** Zugangsdaten für Nextcloud direkt (WebDAV) */
const webdavKey = webdavConfigKey;
const SYNC_INTERVAL = 60_000;

let dir: DirLike | null = null;
/** Projekt, zu dem `dir` gehört */
let dirProject: ID | null = null;
let lastWritten: Project | null = null;

/**
 * Zählt jeden Wechsel von Ordner oder Projekt (verbinden, trennen, anderes Projekt). Ein Abgleich,
 * der währenddessen lief, schreibt danach weder Zustand noch Ausgangsstände – sonst legte er eine
 * eben getrennte Verbindung wieder an oder übertrüge Zustand auf das nächste Projekt.
 */
let generation = 0;

function setDir(handle: DirLike | null, projectId: ID | null) {
  dir = handle;
  dirProject = handle ? projectId : null;
  generation++;
}
let running: Promise<void> | null = null;

/** Erfüllt sich, sobald kein Abgleich mehr läuft (z. B. vor der Übergabe des Projekts an einen anderen Tab). */
export function folderSyncIdle(): Promise<void> {
  return running ?? Promise.resolve();
}

export function isFolderLinked(): boolean {
  return useFolder.getState().linked;
}

async function attach(projectId: ID) {
  if (dirProject !== projectId) setDir(null, null);
  lastWritten = null;
  useFolder.setState({ linked: false, folderName: null, status: 'off', error: null, peers: [], conflicts: [], notes: [], lastSyncAt: null });
  let handle: DirLike | null = null;
  try {
    const cfg = await getStoredHandle<WebDavConfig>(webdavKey(projectId));
    if (cfg?.url) handle = new WebDavDir(cfg);
    else if (folderAccessSupported()) handle = await getStoredHandle<DirLike>(handleKey(projectId));
  } catch (e) {
    toast((e as Error).message, 'error', { ms: 8000 });
    return;
  }
  if (useStore.getState().project?.id !== projectId) return;
  // Wurde der Ordner in dieser Sitzung gerade erst gewählt, ist dieser Zugriff aktueller als der gespeicherte
  if (dir && dirProject === projectId) handle = dir;
  if (!handle) return;
  setDir(handle, projectId);
  const state = await loadFolderState(projectId);
  const perm = await handlePermission(handle);
  useFolder.setState({
    linked: true,
    folderName: handle.name,
    lastSyncAt: state.lastSyncAt,
    peers: visiblePeers(state.peers),
    status: perm === 'granted' ? (getParticipant() ? 'idle' : 'needs-name') : 'needs-permission',
  });
  if (perm === 'granted') void syncFolderNow(false);
}

/** Ein Abgleich mit dem gemeinsamen Ordner. */
export function syncFolderNow(interactive = false): Promise<void> {
  if (running) return running;
  const run = async () => {
    const project = useStore.getState().project;
    if (!project || !dir) return;
    // nur der Tab, der das Projekt hält, gleicht ab (siehe io/projectLock.ts)
    if (!(await whenClaimed(project.id))) return;
    const participant = getParticipant();
    if (!participant) {
      useFolder.setState({ status: 'needs-name' });
      return;
    }
    let perm = await handlePermission(dir, false);
    if (perm !== 'granted' && interactive) perm = await handlePermission(dir, true);
    if (perm !== 'granted') {
      useFolder.setState({ status: 'needs-permission' });
      return;
    }
    useFolder.setState({ status: 'syncing', error: null });
    const gen = generation;
    const current = () => gen === generation && useStore.getState().project?.id === project.id;
    try {
      const state = await loadFolderState(project.id);
      const bases = peerBaseStore(project.id);
      // Ausgangsstände werden erst festgeschrieben, wenn der zusammengeführte Stand gespeichert ist
      let res = await folderSyncOnce(dir, project, participant, state, bases, lastWritten, { deferCommit: true });
      // verschlüsselte Dateien ohne Passwort: interaktiv nachfragen und erneut abgleichen
      if (res.locked.length && interactive) {
        const l = res.locked[0];
        if (await unlockDialog(l.keyId, l.kdf, t("Der gemeinsame Ordner enthält verschlüsselte Projektdateien."))) {
          // noch nichts festgeschrieben → einfach von vorn, jetzt mit Schlüssel
          res = await folderSyncOnce(dir, project, participant, state, bases, null, { deferCommit: true });
        }
      }
      let diverged = false;
      if (!sameContent(res.project, project)) {
        await runBackup('before-sync', true);
        ({ diverged } = await adoptSynced(project, res.project));
        if (res.mergedFrom.length) toast(t("Änderungen von {0} übernommen", [res.mergedFrom.join(', ')]), 'info', { ms: 4000 });
      } else if (!sameTombstones(res.project.deleted, project.deleted)) {
        // nur Löschmarken: ohne Sicherung und Meldung übernehmen
        ({ diverged } = await adoptSynced(project, res.project));
      }
      // getrennt oder Projekt gewechselt: nichts weiter festschreiben (der nächste Abgleich holt es nach)
      if (gen !== generation) return;
      await res.commit();
      await saveFolderState(res.state);
      if (!current()) return;
      // eigene neue Änderungen (während des Abgleichs) beim nächsten Mal schreiben
      lastWritten = res.writeBlocked || diverged ? null : res.project;
      const notes: string[] = [];
      if (res.unreadable.length) notes.push(tn("{0} Datei noch nicht lesbar (evtl. noch in Übertragung): {1}", "{0} Dateien noch nicht lesbar (evtl. noch in Übertragung): {1}", res.unreadable.length, [res.unreadable.join(', ')]));
      if (res.otherProjects.length) notes.push(tn("{0} Datei gehört zu einem anderen Projekt und wird ignoriert.", "{0} Dateien gehören zu einem anderen Projekt und werden ignoriert.", res.otherProjects.length));
      if (res.locked.length)
        notes.push(
          res.writeBlocked
            ? t("Projekt ist verschlüsselt, auf diesem Gerät fehlt aber das Passwort – Ihre Änderungen werden erst nach der Eingabe geschrieben.")
            : tn("{0} verschlüsselte Datei braucht das Passwort: {1}", "{0} verschlüsselte Dateien brauchen das Passwort: {1}", res.locked.length, [res.locked.map((l) => l.file).join(', ')]),
        );
      if (res.plaintextIgnored.length)
        notes.push(
          t("Unverschlüsselte Dateien von {0} werden nicht übernommen, weil das Projekt verschlüsselt ist. Sie gelten wieder, sobald dort das Passwort eingegeben wurde.", [
            Array.from(new Set(res.plaintextIgnored)).join(', '),
          ]),
        );
      useFolder.setState({
        status: res.locked.length ? 'locked' : 'idle',
        lastSyncAt: res.state.lastSyncAt,
        peers: visiblePeers(res.state.peers),
        conflicts: res.conflicts.length ? res.conflicts : useFolder.getState().conflicts,
        notes,
      });
      if (res.conflicts.length)
        toast(
          res.conflicts.length === 1 ? t("Konflikt: {0} {1}", [res.conflicts[0].label, res.conflicts[0].message]) : t("{0} Konflikte beim Zusammenführen – Details unter „Gemeinsamer Ordner“", [res.conflicts.length]),
          'info',
          { ms: 8000 },
        );
    } catch (e) {
      if (!current()) return;
      const msg = (e as Error).message;
      const perm2 = dir ? await handlePermission(dir, false) : 'denied';
      useFolder.setState({ status: perm2 === 'granted' ? 'error' : 'needs-permission', error: msg });
      if (interactive) toast(t("Abgleich fehlgeschlagen: {0}", [msg]), 'error', { ms: 6000 });
    }
  };
  running = run().finally(() => (running = null));
  return running;
}

export function startFolderService(): () => void {
  let projectId: string | null = null;
  const onProject = (p: Project | null) => {
    const id = p?.id ?? null;
    if (id === projectId) return;
    projectId = id;
    if (p) void attach(p.id);
    else {
      setDir(null, null);
      useFolder.setState({ linked: false, status: 'off', folderName: null, peers: [] });
    }
  };
  onProject(useStore.getState().project);
  const unsub = useStore.subscribe((s, prev) => {
    if (s.project?.id !== prev.project?.id) onProject(s.project);
  });
  const timer = setInterval(() => void syncFolderNow(false), SYNC_INTERVAL);
  const onHide = () => {
    if (document.visibilityState === 'hidden') void syncFolderNow(false);
  };
  document.addEventListener('visibilitychange', onHide);
  return () => {
    unsub();
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onHide);
  };
}

/* ------------------------------------------------------------------ */
/* Aktionen                                                            */
/* ------------------------------------------------------------------ */

/** Merkt sich den Ordner (lokaler Ordnerzugriff oder WebDAV-Zugangsdaten). */
async function rememberDir(projectId: ID, handle: DirLike) {
  if (handle instanceof WebDavDir) {
    await removeStoredHandle(handleKey(projectId));
    await storeHandle(webdavKey(projectId), handle.config);
  } else {
    await removeStoredHandle(webdavKey(projectId));
    await storeHandle(handleKey(projectId), handle);
  }
}

/** Verknüpft das aktuelle Projekt direkt mit einem Nextcloud-Ordner (WebDAV). */
export async function linkWebDav(cfg: WebDavConfig): Promise<boolean> {
  const project = useStore.getState().project;
  if (!project) return false;
  const handle = new WebDavDir(cfg);
  await handle.check(); // wirft mit verständlicher Meldung
  await rememberDir(project.id, handle);
  setDir(handle, project.id);
  lastWritten = null;
  useFolder.setState({ linked: true, folderName: handle.name, status: getParticipant() ? 'idle' : 'needs-name', error: null });
  await syncFolderNow(true);
  toast(t("Mit Nextcloud-Ordner „{0}“ verbunden – Abgleich jede Minute", [handle.name]), 'success');
  return true;
}

/** Verknüpft das aktuelle Projekt mit einem gemeinsamen Ordner. */
export async function linkFolder(): Promise<boolean> {
  const project = useStore.getState().project;
  if (!project) return false;
  if (!getParticipant()) {
    toast(t("Bitte zuerst Ihren Namen eintragen – er wird den anderen angezeigt."), 'error');
    return false;
  }
  try {
    const handle = await pickDirectory<DirLike>();
    if (!handle) return false;
    await rememberDir(project.id, handle);
    setDir(handle, project.id);
    lastWritten = null;
    useFolder.setState({ linked: true, folderName: handle.name, status: 'idle', error: null });
    await syncFolderNow(true);
    toast(t("Mit Ordner „{0}“ verbunden – Abgleich jede Minute", [handle.name]), 'success');
    return true;
  } catch (e) {
    toast(t("Ordner konnte nicht verbunden werden: {0}", [(e as Error).message]), 'error', { ms: 6000 });
    return false;
  }
}

export async function unlinkFolder() {
  const project = useStore.getState().project;
  if (!project) return;
  await removeStoredHandle(handleKey(project.id));
  await removeStoredHandle(webdavKey(project.id));
  await clearFolderData(project.id);
  setDir(null, null);
  lastWritten = null;
  useFolder.setState({ linked: false, folderName: null, status: 'off', peers: [], conflicts: [], notes: [], error: null });
  toast(t("Verbindung zum Ordner getrennt (Ihre Datei im Ordner bleibt erhalten)"));
}

/** Ordner wählen und darin liegende Projekte auflisten (zum Öffnen). */
export async function pickFolderForOpening(): Promise<{ handle: DirLike; projects: FolderProject[]; unreadable: string[] } | null> {
  const handle = await pickDirectory<DirLike>();
  if (!handle) return null;
  return scanWithUnlock(handle);
}

/** Nextcloud-Ordner per WebDAV prüfen und darin liegende Projekte auflisten. */
export async function scanWebDavForOpening(cfg: WebDavConfig): Promise<{ handle: DirLike; projects: FolderProject[]; unreadable: string[] }> {
  const handle = new WebDavDir(cfg);
  await handle.check();
  return scanWithUnlock(handle);
}

async function scanWithUnlock(handle: DirLike): Promise<{ handle: DirLike; projects: FolderProject[]; unreadable: string[] }> {
  let scan = await scanFolderProjects(handle);
  // verschlüsselte Projekte: je Schlüssel einmal nach dem Passwort fragen, dann erneut lesen
  const asked = new Set<string>();
  while (scan.locked.length) {
    const l = scan.locked.find((x) => !asked.has(x.keyId));
    if (!l) break;
    asked.add(l.keyId);
    if (!(await unlockDialog(l.keyId, l.kdf, t("Im Ordner liegt ein verschlüsseltes Projekt.")))) break;
    scan = await scanFolderProjects(handle);
  }
  const unreadable = [...scan.unreadable, ...scan.locked.map((l) => t("{0} (Passwort fehlt)", [l.file]))];
  return { handle, projects: scan.projects, unreadable };
}

/** Öffnet ein Projekt aus dem gemeinsamen Ordner und verbindet es. */
export async function openFolderProject(handle: DirLike, fp: FolderProject): Promise<void> {
  const combined = combineFolderProject(fp);
  const exists = (await listProjects()).some((m) => m.id === fp.projectId);
  let project: Project;
  if (exists) {
    // lokal schon vorhanden → lokalen Stand behalten, Ordnerstand wird beim Abgleich zusammengeführt
    project = (await loadProject(fp.projectId)) ?? combined;
  } else {
    project = combined;
    await saveProject(project);
    // gelesene Fassungen als Ausgangsstand merken, damit der erste Abgleich nichts doppelt
    const bases = peerBaseStore(project.id);
    for (const f of fp.files) await bases.save(baseKeyOf(f), f.project);
  }
  await rememberDir(project.id, handle);
  // vor dem Öffnen setzen, damit attach() diesen (frischen) Zugriff verwendet
  setDir(handle, project.id);
  openProject(project);
  useFolder.setState({ linked: true, folderName: handle.name, status: getParticipant() ? 'idle' : 'needs-name' });
  await syncFolderNow(true);
  toast(t("„{0}“ aus dem Ordner „{1}“ geöffnet", [project.name, handle.name]), 'success');
}
