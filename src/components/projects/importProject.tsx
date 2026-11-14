import { pickFiles } from '../../io/download';
import { PROJECT_ACCEPT, readProjectFile } from '../../io/openFile';
import { listProjects, saveProject } from '../../io/persistence';
import { openProject, toast } from '../../store/store';
import { choiceDialog } from '../common/modal';
import { uid } from '../../model/ids';
import { readTaguetteFile } from './TaguetteImport';
import { withUnlock } from '../security/unlock';

export const IMPORT_ACCEPT = `${PROJECT_ACCEPT},.sqlite3,.sqlite,.db`;

/**
 * Öffnet eine Projektdatei (QualiCode, REFI-QDA oder Taguette) als Projekt im
 * Browser. Gibt true zurück, wenn ein Projekt geöffnet wurde.
 */
export async function importProjectInteractive(file?: File): Promise<boolean> {
  const f = file ?? (await pickFiles(IMPORT_ACCEPT))[0];
  if (!f) return false;
  try {
    const isTaguette = /\.(sqlite3?|db)$/i.test(f.name);
    const res = isTaguette ? await readTaguetteFile(f) : await withUnlock(() => readProjectFile(f), `„${f.name}“ ist verschlüsselt.`);
    if (!res) return false;
    const { project, warnings } = res;
    const existing = (await listProjects()).find((m) => m.id === project.id);
    if (existing) {
      const choice = await choiceDialog<'replace' | 'copy'>(
        'Projekt existiert bereits',
        `„${existing.name}“ ist bereits in diesem Browser gespeichert (zuletzt geändert ${new Date(existing.updatedAt).toLocaleString('de-DE')}).`,
        [
          { value: 'copy', label: 'Als Kopie importieren', description: 'Beide Versionen bleiben erhalten.' },
          { value: 'replace', label: 'Gespeicherte Version ersetzen', description: 'Die Version im Browser wird überschrieben.', danger: true },
        ],
      );
      if (!choice) return false;
      if (choice === 'copy') {
        project.id = uid();
        project.name = `${project.name} (Kopie)`;
      }
    }
    await saveProject(project);
    openProject(project);
    for (const w of warnings) toast(w, 'info', { ms: 8000 });
    return true;
  } catch (e) {
    console.error(e);
    toast((e as Error).message || 'Datei konnte nicht gelesen werden.', 'error', { ms: 6000 });
    return false;
  }
}
