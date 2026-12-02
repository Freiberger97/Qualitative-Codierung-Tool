import type { ID } from '../model/types';
import { deleteProject, lastProjectId, listProjects, loadProject, rememberLastProject } from '../io/persistence';
import { deleteAllBackups } from '../io/backups';
import { removeStoredHandle, unlinkFile } from '../io/fileBackup';
import { clearFolderData, dirHandleKey, webdavConfigKey } from '../io/folderStore';
import { removeSync } from '../io/google/syncStore';
import { forgetKeys } from '../io/keystore';

/**
 * Entfernt ein Projekt vollständig aus diesem Browser – nicht nur das Projekt selbst,
 * sondern auch alle Kopien und Zugangsdaten, die daran hängen:
 *  - Sicherungspunkte, verknüpfte Sicherungsdatei,
 *  - Abgleichstände des gemeinsamen Ordners (vollständige Projektfassungen der anderen),
 *    der Ordnerzugriff und das Nextcloud-App-Passwort,
 *  - Verknüpfung und Abgleichstände von Google Drive,
 *  - der gemerkte Schlüssel der Verschlüsselung (sofern kein anderes Projekt ihn nutzt),
 *  - Entwürfe (Transkription) und Einstellungen im localStorage.
 * Aufnahmen und Original-PDFs entfernt bereits deleteProject.
 */
export async function purgeProject(id: ID): Promise<void> {
  const project = await loadProject(id).catch(() => null);
  await deleteProject(id);
  await Promise.allSettled([
    deleteAllBackups(id),
    unlinkFile(id),
    clearFolderData(id),
    removeSync(id),
    removeStoredHandle(dirHandleKey(id)),
    removeStoredHandle(webdavConfigKey(id)),
  ]);
  const keyId = project?.encryption?.keyId;
  if (keyId) {
    let used = false;
    for (const m of await listProjects()) {
      const other = await loadProject(m.id).catch(() => null);
      if (other?.encryption?.keyId === keyId) used = true;
    }
    if (!used) await forgetKeys(keyId);
  }
  try {
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(`qualicode:${id}:`) || k.startsWith(`qualicode:transcribeDraft:${id}:`))) doomed.push(k);
    }
    for (const k of doomed) localStorage.removeItem(k);
  } catch {
    /* localStorage nicht verfügbar */
  }
  if (lastProjectId() === id) rememberLastProject(null);
}
