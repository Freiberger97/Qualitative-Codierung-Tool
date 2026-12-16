import { t } from '../i18n';
import { toast } from '../store/store';
import { EXPORT_FOLDER, saveToDocuments, shareFile, StoragePermissionError } from './saveFile';

/** Android-App: Datei in „Dokumente/QualiCode“ ablegen und den Ort melden – von dort lässt sie sich teilen. */
export async function saveWithNotice(blob: Blob, filename: string): Promise<void> {
  try {
    const saved = await saveToDocuments(blob, filename);
    toast(t("Gespeichert unter „Dokumente/{0}“: {1}", [EXPORT_FOLDER, saved.name]), 'success', {
      action: {
        label: t("Teilen …"),
        run: () => void shareFile(saved, t("Datei teilen")).catch(() => toast(t("Die Datei konnte nicht geteilt werden."), 'error')),
      },
    });
  } catch (e) {
    if (e instanceof StoragePermissionError) {
      toast(e.message, 'error', { ms: 8000 });
    } else {
      console.error('Speichern fehlgeschlagen', e);
      toast(t("Die Datei konnte nicht gespeichert werden: {0}", [(e as Error)?.message ?? String(e)]), 'error', { ms: 8000 });
    }
  }
}
