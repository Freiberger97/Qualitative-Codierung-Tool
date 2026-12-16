import type { ID, Project } from '../../model/types';
import { mergeProjects, sameContent, type MergeConflict } from '../../model/merge';
import { parseProjectFile, serializeProject } from '../projectFile';
import type { DriveApi, DriveFileMeta } from './drive';
import { DriveError } from './drive';
import { acceptsPlaintext, openSealed, sealForProject } from '../secure';
import { isEnvelope } from '../crypto';
import { carryTombstones, sameTombstones } from '../../model/tombstones';
import { uid } from '../../model/ids';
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
  /** Kennung der zuletzt gesehenen Drive-Fassung und ihrer Vorgänger (siehe RemoteLineage) */
  remoteRev?: string | null;
  remoteAncestors?: string[];
}

/**
 * Abstammung einer Drive-Fassung. Drive kennt keine bedingten Schreibzugriffe: Laden
 * zwei Personen fast gleichzeitig hoch, überschreibt die zweite die erste. Jede
 * Fassung trägt deshalb eine Kennung und die Kennungen ihrer Vorgänger. Fehlt die
 * eigene zuletzt hochgeladene Fassung unter den Vorgängern, wurde sie überschrieben –
 * dann wird nicht einfach übernommen, sondern mit dem früheren Ausgangsstand vereinigt.
 */
export interface RemoteLineage {
  rev: string;
  ancestors: string[];
}

/** Früherer Ausgangsstand (vor dem letzten eigenen Hochladen) samt Kennung der Drive-Fassung, zu der er gehört */
export interface PrevBase {
  rev: string;
  project: Project;
}

/** Länge der Abstammungskette: bei minütlichem Abgleich die Arbeit mehrerer Tage */
const MAX_ANCESTORS = 2000;
/** kurze Kennung einer Fassung (64 Bit genügen; hält die Kette klein) */
const newRev = () => uid().replace(/-/g, '').slice(0, 16);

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
  /** früherer Ausgangsstand für den nächsten Abgleich (`undefined`: unverändert lassen) */
  prevBase?: PrevBase | null;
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
  return (await readRemote(text, localId)).project;
}

/** Die Drive-Datei ist lesbar (ggf. entschlüsselt), enthält aber kein gültiges Projekt. */
export class DamagedRemoteError extends Error {}

/** Wie parseRemote, dazu Abstammung und ob die Datei unverschlüsselt vorlag. */
export async function readRemote(text: string, localId: ID): Promise<{ project: Project; lineage: RemoteLineage | null; plain: boolean }> {
  const plainText = await openSealed(text); // fehlendes Passwort u. Ä. weiterreichen
  let p: Project;
  try {
    p = parseProjectFile(plainText, false);
  } catch (e) {
    throw new DamagedRemoteError((e as Error).message);
  }
  p.id = localId;
  let lineage: RemoteLineage | null = null;
  try {
    const sync = (JSON.parse(plainText) as { sync?: Partial<RemoteLineage> }).sync;
    if (sync && typeof sync.rev === 'string')
      lineage = { rev: sync.rev, ancestors: Array.isArray(sync.ancestors) ? sync.ancestors.filter((x): x is string => typeof x === 'string') : [] };
  } catch {
    /* parseProjectFile hätte bereits geworfen */
  }
  return { project: p, lineage, plain: !isEnvelope(text) };
}

/** Inhalt für Drive – verschlüsselt, wenn das Projekt verschlüsselt ist. */
export async function remoteContent(project: Project, lineage?: RemoteLineage): Promise<string> {
  let plain = serializeProject(project);
  if (lineage) plain = JSON.stringify({ ...JSON.parse(plain), sync: lineage });
  return sealForProject(project, plain);
}

export async function syncOnce(
  api: DriveApi,
  localIn: Project,
  link: SyncLink,
  base: Project | null,
  maxAttempts = 3,
  prev: PrevBase | null = null,
): Promise<SyncOutcome> {
  // Sicherheitsnetz: was seit dem letzten Abgleich verschwunden ist, bekommt eine Löschmarke
  const local = base ? carryTombstones(base, localIn) : localIn;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const meta = await api.getMeta(link.fileId);
    if (meta.trashed) throw new DriveError(t("Die Datei liegt im Papierkorb von Google Drive."), 410);
    const fp = fingerprint(meta);
    const remoteChanged = fp !== link.remoteFingerprint;
    const localChanged = !base || !sameContent(local, base);
    let next = linkFromMeta(link, meta);

    if (!remoteChanged && !localChanged) {
      return { status: 'unchanged', project: localIn, base: base ?? local, link: { ...next, lastSyncAt: Date.now() }, conflicts: [], remoteChanges: 0 };
    }

    let result = local;
    let remote: Project | null = null;
    let conflicts: MergeConflict[] = [];
    let remoteChanges = 0;
    /** Abstammung der Fassung, auf der das Ergebnis aufbaut */
    let parent: RemoteLineage | null = link.remoteRev ? { rev: link.remoteRev, ancestors: link.remoteAncestors ?? [] } : null;
    /** Kennung der eben heruntergeladenen (und übernommenen) Drive-Fassung */
    let downloaded: RemoteLineage | null = null;
    if (remoteChanged) {
      const got = await readRemote(await api.download(link.fileId), local.id).catch((e: unknown) => {
        if (e instanceof DamagedRemoteError) return e;
        throw e;
      });
      if (got instanceof DamagedRemoteError) {
        // Beschädigt (z. B. von Hand bearbeitet oder unvollständig hochgeladen): nicht übernehmen, sondern
        // durch den eigenen Stand ersetzen – sonst bliebe der Abgleich daran dauerhaft hängen. Die Fassung
        // bleibt im Versionsverlauf von Drive; wer sie hochgeladen hat, führt beim nächsten Abgleich zusammen,
        // weil ihre Kennung in der Abstammung des neuen Stands fehlt.
        conflicts = [
          {
            kind: 'project',
            label: t("Google Drive"),
            message: t("Die Datei in Drive war nicht lesbar und wurde durch Ihren Stand ersetzt; die vorige Fassung bleibt im Versionsverlauf von Google Drive. Grund: {0}", [got.message]),
          },
        ];
      } else if (got.plain && !(await acceptsPlaintext(local, got.project))) {
        // Unverschlüsselt, obwohl das Projekt verschlüsselt ist (z. B. eine alte Version in Drive
        // wiederhergestellt): nicht übernehmen, sondern durch den verschlüsselten Stand ersetzen.
        conflicts = [
          {
            kind: 'project',
            label: t("Google Drive"),
            message: t("Die Datei in Drive war unverschlüsselt, obwohl das Projekt verschlüsselt ist. Sie wurde nicht übernommen und durch den verschlüsselten Stand ersetzt."),
          },
        ];
      } else {
        remote = got.project;
        const lineage = got.lineage;
        // Baut die Drive-Fassung auf der zuletzt hier bekannten auf? (Dateien ohne Kennung: ja, wie bisher)
        // Ist die Kette voll und die eigene Kennung nicht (mehr) darin, lässt sich „überschrieben“ nicht von
        // „lange abwesend“ unterscheiden – dann gilt wie früher der gespeicherte Ausgangsstand.
        const truncated = !!lineage && lineage.ancestors.length >= MAX_ANCESTORS - 1;
        const known =
          !lineage || !link.remoteRev || lineage.rev === link.remoteRev || lineage.ancestors.includes(link.remoteRev) || truncated;
        if (lineage) parent = downloaded = lineage;
        if (known && !localChanged) {
          result = remote;
          remoteChanges = 1;
        } else {
          let mergeBase = base;
          if (!known) {
            // Die eigene letzte Fassung wurde überschrieben. Gemeinsamer Vorgänger ist – soweit bekannt –
            // der frühere Ausgangsstand; sonst wird ohne Ausgangsstand vereinigt (Löschmarken gelten weiter).
            const chain = lineage ? [lineage.rev, ...lineage.ancestors] : [];
            mergeBase = prev && chain.includes(prev.rev) ? prev.project : null;
          }
          const m = mergeProjects(mergeBase, local, remote);
          result = m.merged;
          conflicts = m.conflicts;
          remoteChanges = m.remoteChanges;
          if (!known)
            conflicts = [
              ...conflicts,
              {
                kind: 'project',
                label: t("Google Drive"),
                message: t("Ihre zuletzt gespeicherte Fassung wurde in Drive von einer gleichzeitig gespeicherten überschrieben – beide Stände wurden zusammengeführt"),
              },
            ];
        }
      }
    }

    const needUpload = !remote || !sameContent(result, remote) || !sameTombstones(result.deleted, remote.deleted);
    if (needUpload) {
      if (!next.canEdit) {
        // Nur Lesezugriff: entfernte Änderungen übernehmen, lokale bleiben lokal
        return {
          status: 'readonly-local-changes',
          project: result,
          base: remote ?? base ?? local,
          link: { ...next, remoteRev: parent?.rev ?? next.remoteRev, remoteAncestors: parent?.ancestors ?? next.remoteAncestors, lastSyncAt: Date.now() },
          conflicts,
          remoteChanges,
        };
      }
      // Kurz vor dem Hochladen prüfen, ob inzwischen jemand anderes gespeichert hat
      // (Drive v3 bietet keine bedingten Schreibzugriffe – das Zeitfenster bleibt so minimal;
      // was trotzdem überschrieben wird, fängt die Abstammung beim nächsten Abgleich auf)
      const mine: RemoteLineage = { rev: newRev(), ancestors: parent ? [parent.rev, ...parent.ancestors].slice(0, MAX_ANCESTORS) : [] };
      const content = await remoteContent(result, mine); // vor der letzten Prüfung: kann nach dem Passwort fragen
      const again = await api.getMeta(link.fileId);
      if (fingerprint(again) !== fp) continue; // neu zusammenführen
      const after = await api.update(link.fileId, content);
      next = { ...linkFromMeta(next, after), remoteRev: mine.rev, remoteAncestors: mine.ancestors };
      return {
        status: !remote ? 'pushed' : 'merged',
        project: result,
        base: result,
        link: { ...next, lastSyncAt: Date.now() },
        conflicts,
        remoteChanges,
        // der Stand, auf dem eine gleichzeitig gespeicherte Fassung aufbauen würde: die eben
        // heruntergeladene Drive-Fassung bzw. – ohne Download – der bisherige Ausgangsstand
        prevBase: downloaded && remote ? { rev: downloaded.rev, project: remote } : parent && base ? { rev: parent.rev, project: base } : (prev ?? null),
      };
    }
    return {
      status: 'pulled',
      project: result,
      base: result,
      link: { ...next, remoteRev: parent?.rev ?? next.remoteRev, remoteAncestors: parent?.ancestors ?? next.remoteAncestors, lastSyncAt: Date.now() },
      conflicts,
      remoteChanges,
    };
  }
  throw new DriveError(t("Die Datei wird gerade gleichzeitig von jemand anderem gespeichert. Bitte gleich noch einmal versuchen."), 409);
}

/** Legt eine neue Projektdatei in Drive an. */
export async function createRemote(api: DriveApi, project: Project): Promise<SyncLink> {
  const first: RemoteLineage = { rev: newRev(), ancestors: [] };
  const meta = await api.create(`${project.name}.qcproj`, await remoteContent(project, first), { qualicode: '1', projectId: project.id });
  return linkFromMeta(
    { projectId: project.id, fileId: meta.id, fileName: meta.name, remoteFingerprint: null, lastSyncAt: Date.now(), canEdit: true, remoteRev: first.rev, remoteAncestors: [] },
    meta,
  );
}
