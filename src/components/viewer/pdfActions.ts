import type { ID } from '../../model/types';
import { useStore, toast } from '../../store/store';
import * as A from '../../store/actions';
import { saveOriginal, removeOriginal } from '../../io/mediaStore';
import { pickFiles } from '../../io/download';
import { confirmDialog } from '../common/modal';
import { t } from '../../i18n';

/** Original-PDF eines Dokuments in diesem Browser hinterlegen (z. B. auf einem anderen Gerät). */
export async function linkOriginalInteractive(docId: ID, given?: File) {
  const doc = useStore.getState().project?.documents[docId];
  if (!doc) return;
  const file = given ?? (await pickFiles('.pdf,application/pdf'))[0];
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    toast(t("„{0}“ ist keine PDF-Datei.", [file.name]), 'error');
    return;
  }
  if (doc.original && (doc.original.name !== file.name || doc.original.size !== file.size)) {
    const ok = await confirmDialog({
      title: t("Andere Datei verknüpfen?"),
      message: t("Mit dem Dokument ist „{0}“ verknüpft, ausgewählt wurde „{1}“. Stimmt das PDF nicht mit dem Text überein, lassen sich Stellen nur teilweise zuordnen.", [
        doc.original.name,
        file.name,
      ]),
      confirmLabel: t("Trotzdem verknüpfen"),
    });
    if (!ok) return;
  }
  try {
    await saveOriginal(docId, file);
  } catch (e) {
    toast(t("Das PDF konnte im Browser nicht gespeichert werden: {0}", [(e as Error).message]), 'error', { ms: 8000 });
    return;
  }
  if (!doc.original || doc.original.name !== file.name || doc.original.size !== file.size)
    A.setDocumentOriginal(docId, { kind: 'pdf', name: file.name, size: file.size, pages: doc.original?.pages });
  toast(t("„{0}“ verknüpft", [file.name]), 'success');
}

export async function unlinkOriginalInteractive(docId: ID) {
  const doc = useStore.getState().project?.documents[docId];
  if (!doc?.original) return;
  const ok = await confirmDialog({
    title: t("Original-PDF entfernen?"),
    message: t("Die Ansicht im Originallayout entfällt für alle Beteiligten, und das PDF wird aus diesem Browser gelöscht. Text und Codierungen bleiben erhalten."),
    confirmLabel: t("Entfernen"),
    danger: true,
  });
  if (!ok) return;
  A.setDocumentOriginal(docId, undefined);
  await removeOriginal(docId).catch(() => undefined);
}
