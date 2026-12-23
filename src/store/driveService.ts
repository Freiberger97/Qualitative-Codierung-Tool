import { create } from 'zustand';
import type { Project } from '../model/types';
import { sameContent, type MergeConflict } from '../model/merge';
import { sameTombstones } from '../model/tombstones';
import { useStore, toast, openProject } from './store';
import { adoptSynced } from './syncApply';
import { runBackup } from './backupService';
import { loadProject, saveProject, listProjects } from '../io/persistence';
import { RestDrive, DriveError, type DriveUser, type DrivePermission, type ShareRole } from '../io/google/drive';
import { AuthRequiredError, currentToken, signIn, signOut as gSignOut, resetAuthClient } from '../io/google/auth';
import { googleConfigured, getGoogleConfig, appUrl } from '../io/google/config';
import { createRemote, syncOnce, readRemote, fingerprint, type SyncLink } from '../io/google/syncEngine';
import { openSealed } from '../io/secure';
import { LockedError } from '../io/crypto';
import { withUnlock } from '../components/security/unlock';
import { getBase, getLink, getPrevBase, removeSync, setBase, setLink, setPrevBase } from '../io/google/syncStore';
import { uid } from '../model/ids';
import { whenClaimed } from '../io/projectLock';
import { loadScript } from '../io/google/loadScript';
import { t } from '../i18n';

/**
 * Google-Drive-Anbindung: Speichern, Öffnen, Teilen und minütliche
 * Synchronisation verknüpfter Projekte.
 */

export type DriveStatus = 'off' | 'idle' | 'syncing' | 'error' | 'auth' | 'readonly' | 'offline' | 'locked';

interface DriveState {
  configured: boolean;
  signedIn: boolean;
  account: DriveUser | null;
  link: SyncLink | null;
  status: DriveStatus;
  error: string | null;
  lastSyncAt: number | null;
  lastConflicts: MergeConflict[];
}

export const useDrive = create<DriveState>(() => ({
  configured: googleConfigured(),
  signedIn: !!currentToken(),
  account: null,
  link: null,
  status: 'off',
  error: null,
  lastSyncAt: null,
  lastConflicts: [],
}));

const SYNC_INTERVAL = 60_000;
let syncing: Promise<void> | null = null;
/** Zählt Verknüpfen/Trennen: Ein währenddessen laufender Abgleich legt die Verknüpfung nicht wieder an. */
let linkGeneration = 0;

function setStatusFromLink(link: SyncLink | null) {
  if (!link) useDrive.setState({ link: null, status: 'off', error: null, lastConflicts: [] });
  else
    useDrive.setState({
      link,
      lastSyncAt: link.lastSyncAt,
      status: !currentToken() ? 'auth' : link.canEdit ? 'idle' : 'readonly',
    });
}

export function refreshDriveConfig() {
  resetAuthClient();
  useDrive.setState({ configured: googleConfigured() });
}

async function loadAccount() {
  try {
    const account = await new RestDrive(false).about();
    useDrive.setState({ account, signedIn: true });
  } catch {
    /* ignorieren */
  }
}

export async function signInGoogle(selectAccount = false): Promise<boolean> {
  try {
    await signIn(selectAccount);
    useDrive.setState({ signedIn: true, error: null });
    await loadAccount();
    const link = useDrive.getState().link;
    if (link) setStatusFromLink(link);
    return true;
  } catch (e) {
    toast((e as Error).message, 'error');
    return false;
  }
}

export function signOutGoogle() {
  gSignOut();
  useDrive.setState({ signedIn: false, account: null, status: useDrive.getState().link ? 'auth' : 'off' });
}

/* ------------------------------------------------------------------ */
/* Synchronisation                                                     */
/* ------------------------------------------------------------------ */

/** Erfüllt sich, sobald keine Synchronisation mehr läuft. */
export function driveSyncIdle(): Promise<void> {
  return syncing ?? Promise.resolve();
}

function describeConflicts(c: MergeConflict[]): string {
  return c.length === 1 ? t("1 Konflikt: {0} {1}", [c[0].label, c[0].message]) : t("{0} Konflikte – Details unter Google Drive", [c.length]);
}

/**
 * Synchronisiert das aktuelle Projekt. `interactive` erlaubt das Öffnen des
 * Anmeldefensters (nur aus einer Nutzeraktion heraus).
 */
export async function syncNow(interactive = false): Promise<void> {
  if (syncing) return syncing;
  const run = async () => {
    const st = useStore.getState();
    const project = st.project;
    const link = useDrive.getState().link;
    if (!project || !link || link.projectId !== project.id) return;
    // nur der Tab, der das Projekt hält, synchronisiert (siehe io/projectLock.ts)
    if (!(await whenClaimed(project.id))) return;
    if (!navigator.onLine) {
      useDrive.setState({ status: 'offline' });
      return;
    }
    if (!currentToken()) {
      if (!interactive) {
        useDrive.setState({ status: 'auth' });
        return;
      }
      if (!(await signInGoogle())) return;
    }
    useDrive.setState({ status: 'syncing', error: null });
    const gen = linkGeneration;
    try {
      const base = (await getBase(project.id)) ?? null;
      const prev = (await getPrevBase(project.id)) ?? null;
      const run1 = () => syncOnce(new RestDrive(interactive), project, link, base, 3, prev);
      // interaktiv: bei fehlendem Passwort nachfragen; im Hintergrund nur den Status setzen
      const out = interactive ? await withUnlock(run1) : await run1();
      if (!out) {
        useDrive.setState({ status: 'locked', error: null });
        return;
      }
      // Erst den zusammengeführten Stand im Browser speichern, dann Verknüpfung und Ausgangsstand
      // fortschreiben – auch wenn das Projekt inzwischen geschlossen wurde (siehe adoptSynced).
      if (!sameContent(out.project, project)) {
        await runBackup('before-sync', true);
        await adoptSynced(project, out.project);
        if (useStore.getState().project?.id === project.id)
          toast(
            out.link.lastModifiedBy
              ? t('Änderungen von {0} aus Google Drive übernommen', [out.link.lastModifiedBy])
              : t('Änderungen aus Google Drive übernommen'),
            'info',
            { ms: 4000 },
          );
      } else if (!sameTombstones(out.project.deleted, project.deleted)) {
        await adoptSynced(project, out.project); // nur Löschmarken: ohne Sicherung und Meldung
      }
      // inzwischen getrennt oder neu verknüpft: nichts zurückschreiben (sonst wäre die Verknüpfung wieder da)
      if (gen !== linkGeneration) return;
      await setLink(out.link);
      await setBase(project.id, out.base);
      if (out.prevBase !== undefined) await setPrevBase(project.id, out.prevBase);
      if (useStore.getState().project?.id !== project.id) return; // inzwischen geschlossen
      useDrive.setState({
        link: out.link,
        lastSyncAt: out.link.lastSyncAt,
        status: out.link.canEdit ? 'idle' : 'readonly',
        lastConflicts: out.conflicts.length ? out.conflicts : useDrive.getState().lastConflicts,
      });
      if (out.conflicts.length) toast(describeConflicts(out.conflicts), 'info', { ms: 8000 });
      if (out.status === 'readonly-local-changes')
        useDrive.setState({ error: t("Nur Lesezugriff: Ihre Änderungen bleiben lokal und werden nicht in Drive gespeichert.") });
    } catch (e) {
      if (e instanceof AuthRequiredError) useDrive.setState({ status: 'auth', signedIn: false, error: null });
      else if (e instanceof LockedError) useDrive.setState({ status: 'locked', error: null });
      else {
        const msg = (e as Error).message;
        useDrive.setState({ status: 'error', error: msg });
        if (interactive) toast(t("Synchronisation fehlgeschlagen: {0}", [msg]), 'error', { ms: 6000 });
      }
    }
  };
  syncing = run().finally(() => (syncing = null));
  return syncing;
}

/** Startet den Hintergrunddienst (minütliche Synchronisation). */
export function startDriveService(): () => void {
  let projectId: string | null = null;
  const onProject = async (p: Project | null) => {
    const id = p?.id ?? null;
    if (id === projectId) return;
    projectId = id;
    if (!p) {
      setStatusFromLink(null);
      return;
    }
    const link = (await getLink(p.id)) ?? null;
    if (projectId !== p.id) return;
    setStatusFromLink(link);
    if (link) void syncNow(false);
  };
  void onProject(useStore.getState().project);
  if (currentToken()) void loadAccount();
  // Anmeldeskript vorab laden, damit das Anmeldefenster direkt auf einen Klick folgt (Pop-up-Blocker)
  if (googleConfigured()) void loadScript('https://accounts.google.com/gsi/client').catch(() => undefined);
  const unsub = useStore.subscribe((s, prev) => {
    if (s.project?.id !== prev.project?.id) void onProject(s.project);
  });
  const timer = setInterval(() => void syncNow(false), SYNC_INTERVAL);
  const onHide = () => {
    if (document.visibilityState === 'hidden') void syncNow(false);
  };
  const onOnline = () => void syncNow(false);
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('online', onOnline);
  return () => {
    unsub();
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('online', onOnline);
  };
}

/* ------------------------------------------------------------------ */
/* Speichern, Öffnen, Verknüpfung                                      */
/* ------------------------------------------------------------------ */

async function ensureSignedIn(): Promise<boolean> {
  if (currentToken()) return true;
  return signInGoogle();
}

/** Legt das aktuelle Projekt als neue Datei in „Meine Ablage“ an und verknüpft es. */
export async function saveToDrive(): Promise<boolean> {
  const project = useStore.getState().project;
  if (!project || !(await ensureSignedIn())) return false;
  try {
    useDrive.setState({ status: 'syncing' });
    const link = await withUnlock(() => createRemote(new RestDrive(true), project));
    if (!link) {
      setStatusFromLink(null);
      return false;
    }
    linkGeneration++;
    await setLink(link);
    await setBase(project.id, project);
    setStatusFromLink(link);
    toast(t("In Google Drive gespeichert: „{0}“", [link.fileName]), 'success');
    return true;
  } catch (e) {
    useDrive.setState({ status: 'error', error: (e as Error).message });
    toast(t("Speichern in Google Drive fehlgeschlagen: {0}", [(e as Error).message]), 'error', { ms: 6000 });
    return false;
  }
}

export async function unlinkDrive() {
  const project = useStore.getState().project;
  if (!project) return;
  linkGeneration++;
  await removeSync(project.id);
  setStatusFromLink(null);
  toast(t("Verknüpfung mit Google Drive aufgehoben (die Datei in Drive bleibt erhalten)"));
}

/**
 * Öffnet ein Projekt aus einer Drive-Datei. Existiert lokal bereits ein mit
 * dieser Datei verknüpftes Projekt, wird es geöffnet und synchronisiert.
 */
export async function openFromDrive(fileId: string): Promise<boolean> {
  if (!(await ensureSignedIn())) return false;
  const api = new RestDrive(true);
  try {
    const meta = await api.getMeta(fileId);
    // verschlüsselte Datei: nach dem Passwort fragen
    const text = await withUnlock(async () => openSealed(await api.download(fileId)));
    if (text === null) return false;
    const { project: remote, lineage } = await readRemote(text, '');
    // Projekt-ID aus der Datei übernehmen (gemeinsame Identität aller Beteiligten)
    const parsed = JSON.parse(text);
    const remoteId: string = parsed?.project?.id ?? parsed?.id ?? uid();
    const local = (await listProjects()).find((m) => m.id === remoteId);
    const existingLink = local ? await getLink(remoteId) : undefined;
    if (local && existingLink?.fileId === fileId) {
      const p = await loadProject(remoteId);
      if (p) {
        openProject(p);
        void syncNow(true);
        return true;
      }
    }
    const project: Project = { ...remote, id: local ? uid() : remoteId };
    await saveProject(project);
    const link: SyncLink = {
      projectId: project.id,
      fileId,
      fileName: meta.name,
      // genau diese Fassung wurde gerade geladen → keine erneute Übertragung nötig
      remoteFingerprint: fingerprint(meta),
      lastSyncAt: Date.now(),
      canEdit: meta.capabilities?.canEdit !== false,
      webViewLink: meta.webViewLink,
      owner: meta.owners?.[0]?.displayName,
      remoteRev: lineage?.rev ?? null,
      remoteAncestors: lineage?.ancestors ?? [],
    };
    await setLink(link);
    await setBase(project.id, project);
    openProject(project);
    await syncNow(true);
    toast(link.canEdit ? t("„{0}“ aus Google Drive geöffnet", [project.name]) : t("„{0}“ aus Google Drive geöffnet (nur Lesezugriff)", [project.name]), 'success');
    return true;
  } catch (e) {
    if (e instanceof DriveError && (e.status === 404 || e.status === 403)) throw e;
    toast(t("Öffnen fehlgeschlagen: {0}", [(e as Error).message]), 'error', { ms: 6000 });
    return false;
  }
}

/** null: nicht angemeldet (der Grund wurde bereits gemeldet) */
export async function listDriveProjects() {
  if (!(await ensureSignedIn())) return null;
  return new RestDrive(true).listProjects();
}

/* ------------------------------------------------------------------ */
/* Teilen                                                              */
/* ------------------------------------------------------------------ */

export function projectShareLink(fileId: string): string {
  return `${appUrl()}#drive=${encodeURIComponent(fileId)}`;
}

export async function listPermissions(): Promise<DrivePermission[]> {
  const link = useDrive.getState().link;
  if (!link || !(await ensureSignedIn())) return [];
  return new RestDrive(true).listPermissions(link.fileId);
}

export async function shareProject(email: string, role: ShareRole, note: string): Promise<boolean> {
  const link = useDrive.getState().link;
  const project = useStore.getState().project;
  if (!link || !project || !(await ensureSignedIn())) return false;
  const message = [
    note.trim(),
    t('Projekt „{0}“ in QualiCode öffnen: {1}', [project.name, projectShareLink(link.fileId)]),
    t('Beim ersten Öffnen bitte mit Google anmelden und die Datei in der Google-Dateiauswahl bestätigen.'),
  ]
    .filter(Boolean)
    .join('\n\n');
  try {
    await new RestDrive(true).share(link.fileId, email.trim(), role, message);
    toast(t("Freigegeben für {0} ({1})", [email.trim(), role === 'writer' ? 'Bearbeiten' : 'Lesen']), 'success');
    return true;
  } catch (e) {
    toast(t("Freigabe fehlgeschlagen: {0}", [(e as Error).message]), 'error', { ms: 6000 });
    return false;
  }
}

export async function removePermission(permissionId: string): Promise<boolean> {
  const link = useDrive.getState().link;
  if (!link || !(await ensureSignedIn())) return false;
  try {
    await new RestDrive(true).unshare(link.fileId, permissionId);
    return true;
  } catch (e) {
    toast(t("Entfernen fehlgeschlagen: {0}", [(e as Error).message]), 'error');
    return false;
  }
}

export function driveConfigSummary() {
  const c = getGoogleConfig();
  return { clientId: c.clientId, hasPicker: !!c.apiKey && !!c.appId };
}
