import { listBackups, type BackupInfo } from '../../io/backups';
import { listProjects, loadProject } from '../../io/persistence';
import { openProject, toast } from '../../store/store';
import { openBackupAsCopy } from '../../store/backupService';
import { choiceDialog } from '../common/modal';
import { t, locale } from '../../i18n';

/**
 * Öffnet ein im Browser gespeichertes Projekt. Lässt es sich nicht lesen, führt ein Dialog weiter:
 * noch einmal versuchen oder den letzten Sicherungspunkt als eigenes Projekt öffnen. Das nicht
 * lesbare Projekt bleibt dabei unangetastet – der Lesefehler kann vorübergehend sein.
 *
 * `quiet`: beim Programmstart; ein inzwischen gelöschtes Projekt ist dann keine Meldung wert.
 */
export async function openStoredProject(id: string, opts: { quiet?: boolean } = {}): Promise<void> {
  try {
    const p = await loadProject(id);
    if (p) return openProject(p);
    if (opts.quiet) {
      const known = await listProjects().catch(() => []);
      if (!known.some((m) => m.id === id)) return;
    }
  } catch (e) {
    console.error(e);
  }
  if (asking) return; // der Dialog steht schon
  asking = true;
  void recover(id).finally(() => (asking = false));
}

let asking = false;

async function recover(id: string) {
  const name = (await listProjects().catch(() => [])).find((m) => m.id === id)?.name ?? '';
  const backups = await listBackups(id).catch((): BackupInfo[] => []);
  const when = (b: BackupInfo) => new Date(b.time).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
  const title = t("Projekt lässt sich nicht öffnen");
  const message = t("„{0}“ konnte nicht aus dem Browserspeicher gelesen werden. Das kann vorübergehend sein. Das gespeicherte Projekt bleibt unverändert.", [name]);
  const choice = await choiceDialog<string>(title, message, [
    { value: 'retry', label: t("Noch einmal versuchen"), description: t("Hilft das nicht: Browser ganz schließen und neu starten.") },
    ...backups.slice(0, 3).map((b) => ({
      value: b.key,
      label: t("Sicherungspunkt vom {0} öffnen", [when(b)]),
      description: t("{0} Dokumente, {1} Codes, {2} Segmente – wird als eigenes Projekt geöffnet.", [b.documents, b.codes, b.segments]),
    })),
  ]);
  if (!choice) return;
  if (choice === 'retry') {
    asking = false;
    return openStoredProject(id);
  }
  try {
    await openBackupAsCopy(choice);
  } catch (e) {
    console.error(e);
    toast(t("Der Sicherungspunkt konnte nicht geöffnet werden: {0}", [(e as Error).message]), 'error', { ms: 0 });
  }
}
