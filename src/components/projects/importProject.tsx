import { pickFiles } from '../../io/download';
import { PROJECT_ACCEPT, readProjectFile } from '../../io/openFile';
import { listProjects, loadProject, saveProject } from '../../io/persistence';
import { createBackup } from '../../io/backups';
import { getStoredHandle } from '../../io/fileBackup';
import { dirHandleKey } from '../../io/folderStore';
import { openElsewhere } from '../../io/projectLock';
import { restoreKeepingNewer } from '../../model/merge';
import type { ID, Project } from '../../model/types';
import { leaveProject } from '../../store/exportActions';
import { openProject, toast } from '../../store/store';
import { choiceDialog } from '../common/modal';
import { uid } from '../../model/ids';
import { readTaguetteFile } from './TaguetteImport';
import { withUnlock } from '../security/unlock';
import { t, locale } from '../../i18n';

export const IMPORT_ACCEPT = `${PROJECT_ACCEPT},.sqlite3,.sqlite,.db`;

/**
 * Der gespeicherte Stand wird durch eine Datei ersetzt. Vorher entsteht ein Sicherungspunkt.
 * Verschlüsselung und Sperre gehören zum Projekt, nicht zur Datei. In einem geteilten Projekt bleibt
 * erhalten, was es in der Datei noch nicht gibt – sonst gälte es beim nächsten Abgleich bei allen als gelöscht.
 */
async function replacing(id: ID, imported: Project, shared: boolean): Promise<Project> {
  let stored: Project | null = null;
  try {
    stored = await loadProject(id);
  } catch (e) {
    console.error(e); // nicht lesbar: dann ist die Datei die Rettung
  }
  if (!stored) return imported;
  await createBackup(stored, 'before-import');
  if (shared) return restoreKeepingNewer(stored, imported);
  const decided = stored.encryption || stored.encryptionOff ? stored : imported;
  return { ...imported, encryption: decided.encryption, encryptionOff: decided.encryptionOff, codebookLock: stored.codebookLock };
}

/**
 * Öffnet eine Projektdatei (QualiCode, REFI-QDA oder Taguette) als Projekt im
 * Browser. Gibt true zurück, wenn ein Projekt geöffnet wurde.
 */
export async function importProjectInteractive(file?: File): Promise<boolean> {
  const f = file ?? (await pickFiles(IMPORT_ACCEPT))[0];
  if (!f) return false;
  try {
    const isTaguette = /\.(sqlite3?|db)$/i.test(f.name);
    const res = isTaguette ? await readTaguetteFile(f) : await withUnlock(() => readProjectFile(f), t("„{0}“ ist verschlüsselt.", [f.name]));
    if (!res) return false;
    const { project, warnings } = res;
    const existing = (await listProjects()).find((m) => m.id === project.id);
    let result = project;
    if (existing) {
      const shared = !!(await getStoredHandle(dirHandleKey(existing.id)).catch(() => null));
      const choice = await choiceDialog<'replace' | 'copy'>(
        t("Projekt existiert bereits"),
        t("„{0}“ ist bereits in diesem Browser gespeichert (zuletzt geändert {1}).", [existing.name, new Date(existing.updatedAt).toLocaleString(locale())]),
        [
          { value: 'copy', label: t("Als Kopie importieren"), description: t("Beide Versionen bleiben erhalten.") },
          {
            value: 'replace',
            label: t("Gespeicherte Version ersetzen"),
            description: shared
              ? t("Es gilt der Stand der Datei. Was im gemeinsamen Ordner oder hier neu hinzugekommen ist, bleibt erhalten.")
              : t("Es gilt der Stand der Datei. Die bisherige Version bleibt als Sicherungspunkt erhalten."),
            danger: true,
          },
        ],
      );
      if (!choice) return false;
      if (choice === 'copy') {
        project.id = uid();
        project.name = t("{0} (Kopie)", [project.name]);
      } else {
        if (await openElsewhere(existing.id)) {
          toast(t("„{0}“ ist in einem anderen Tab geöffnet. Bitte dort schließen und dann noch einmal importieren.", [existing.name]), 'error', { ms: 7000 });
          return false;
        }
        if (!(await leaveProject())) return false;
        result = await replacing(existing.id, project, shared);
      }
    }
    if (!(await leaveProject())) return false;
    await saveProject(result);
    openProject(result);
    for (const w of warnings) toast(w, 'info', { ms: 8000 });
    return true;
  } catch (e) {
    console.error(e);
    toast((e as Error).message || t("Datei konnte nicht gelesen werden."), 'error', { ms: 6000 });
    return false;
  }
}
