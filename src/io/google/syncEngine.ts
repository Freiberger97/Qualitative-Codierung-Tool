import type { ID, Project } from '../../model/types';
import { mergeProjects, sameContent, type MergeConflict } from '../../model/merge';
import { parseProjectFile, serializeProject } from '../projectFile';
import type { DriveApi, DriveFileMeta } from './drive';
import { DriveError } from './drive';
import { openSealed, sealForProject } from '../secure';
import { t } from '../../i18n';

/**
 * Synchronisation eines Projekts mit einer Datei in Google Drive.
 *
 * Gemeinsamer Ausgangsstand („Basis“) ist der Stand der letzten erfolgreichen
 * Synchronisation. Hat sich nur eine Seite geändert, wird übernommen bzw.
 * hochgeladen; haben sich beide geändert, wird per Drei-Wege-Zusammenführung
 * vereinigt und das Ergebnis hochgeladen.
 */

export interface SyncLink {
  projectId: ID;
  fileId: string;
  fileName: string;
  /** Fingerabdruck (MD5 bzw. Version) der zuletzt gesehenen Drive-Fassung */
  remoteFingerprint: string | null;
  lastSyncAt: number | null;
  canEdit: boolean;
  webViewLink?: string;
  owner?: string;
  lastModifiedBy?: string;
}

export type SyncStatus = 'unchanged' | 'pushed' | 'pulled' | 'merged' | 'readonly-local-changes';

export interface SyncOutcome {
  status: SyncStatus;
  /** Neuer lokaler Stand (identisch mit der Eingabe, wenn nichts zu übernehmen war) */
  project: Project;
  /** Neue Basis für die nächste Synchronisation */
  base: Project;
  link: SyncLink;
  conflicts: MergeConflict[];
  remoteChanges: number;
}

export function fingerprint(meta: Pick<DriveFileMeta, 'md5Checksum' | 'version'>): string {
  return meta.md5Checksum ? `md5:${meta.md5Checksum}` : `v:${meta.version}`;
}

function linkFromMeta(link: SyncLink, meta: DriveFileMeta): SyncLink {
  return {
    ...link,
    fileName: meta.name,
    remoteFingerprint: fingerprint(meta),
    canEdit: meta.capabilities?.canEdit !== false,
    webViewLink: meta.webViewLink ?? link.webViewLink,
    owner: meta.owners?.[0]?.displayName ?? meta.owners?.[0]?.emailAddress ?? link.owner,
    lastModifiedBy: meta.lastModifyingUser?.displayName ?? meta.lastModifyingUser?.emailAddress ?? link.lastModifiedBy,
  };
}

/** Liest die Drive-Datei (entschlüsselt sie bei Bedarf; LockedError ohne Passwort). */
export async function parseRemote(text: string, localId: ID): Promise<Project> {
  const p = parseProjectFile(await openSealed(text), false);
  p.id = localId;
  return p;
}

/** Inhalt für Drive – verschlüsselt, wenn das Projekt verschlüsselt ist. */
export async function remoteContent(project: Project): Promise<string> {
  return sealForProject(project, serializeProject(project));
}

export async function syncOnce(api: DriveApi, local: Project, link: SyncLink, base: Project | null, maxAttempts = 3): Promise<SyncOutcome> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const meta = await api.getMeta(link.fileId);
    if (meta.trashed) throw new DriveError(t("Die Datei liegt im Papierkorb von Google Drive."), 410);
    const fp = fingerprint(meta);
    const remoteChanged = fp !== link.remoteFingerprint;
    const localChanged = !base || !sameContent(local, base);
    let next = linkFromMeta(link, meta);

    if (!remoteChanged && !localChanged) {
      return { status: 'unchanged', project: local, base: base ?? local, link: { ...next, lastSyncAt: Date.now() }, conflicts: [], remoteChanges: 0 };
    }

    let result = local;
    let remote: Project | null = null;
    let conflicts: MergeConflict[] = [];
    let remoteChanges = 0;
    if (remoteChanged) {
      remote = await parseRemote(await api.download(link.fileId), local.id);
      if (!localChanged) {
        result = remote;
        remoteChanges = 1;
      } else {
        const m = mergeProjects(base, local, remote);
        result = m.merged;
        conflicts = m.conflicts;
        remoteChanges = m.remoteChanges;
      }
    }

    const needUpload = !remote || !sameContent(result, remote);
    if (needUpload) {
      if (!next.canEdit) {
        // Nur Lesezugriff: entfernte Änderungen übernehmen, lokale bleiben lokal
        return {
          status: 'readonly-local-changes',
          project: result,
          base: remote ?? base ?? local,
          link: { ...next, lastSyncAt: Date.now() },
          conflicts,
          remoteChanges,
        };
      }
      // Kurz vor dem Hochladen prüfen, ob inzwischen jemand anderes gespeichert hat
      // (Drive v3 bietet keine bedingten Schreibzugriffe – das Zeitfenster bleibt so minimal)
      const content = await remoteContent(result); // vor der letzten Prüfung: kann nach dem Passwort fragen
      const again = await api.getMeta(link.fileId);
      if (fingerprint(again) !== fp) continue; // neu zusammenführen
      const after = await api.update(link.fileId, content);
      next = linkFromMeta(next, after);
    }
    return {
      status: !remote ? 'pushed' : needUpload ? 'merged' : 'pulled',
      project: result,
      base: result,
      link: { ...next, lastSyncAt: Date.now() },
      conflicts,
      remoteChanges,
    };
  }
  throw new DriveError(t("Die Datei wird gerade gleichzeitig von jemand anderem gespeichert. Bitte gleich noch einmal versuchen."), 409);
}

/** Legt eine neue Projektdatei in Drive an. */
export async function createRemote(api: DriveApi, project: Project): Promise<SyncLink> {
  const meta = await api.create(`${project.name}.qcproj`, await remoteContent(project), { qualicode: '1', projectId: project.id });
  return linkFromMeta(
    { projectId: project.id, fileId: meta.id, fileName: meta.name, remoteFingerprint: null, lastSyncAt: Date.now(), canEdit: true },
    meta,
  );
}
