import type { ID, MediaRef } from '../../model/types';
import { findTimeMarks, formatClock, mediaKindOf, segmentTimeRange } from '../../model/timecodes';
import { useStore, toast, showSegment } from '../../store/store';
import { seekMedia } from '../../store/mediaService';
import * as A from '../../store/actions';
import { saveMedia, saveMediaLink, removeMedia } from '../../io/mediaStore';
import { largeMediaBytes, linkInPlaceSupported, pickMediaHandle, type MediaFileHandle } from '../../io/mediaHandles';
import { pickFiles } from '../../io/download';
import { MEDIA_ACCEPT, TEXT_ACCEPT, importDocumentFile } from '../../io/importDocs';
import { confirmDialog } from '../common/modal';
import { t, decimal } from '../../i18n';

export function mediaRefOf(file: File): MediaRef | null {
  const kind = mediaKindOf(file.name, file.type);
  return kind ? { name: file.name, type: file.type, size: file.size, kind } : null;
}

const sizeLabel = (n: number) => (n >= 1e9 ? `${decimal(n / 1e9, 1)} GB` : `${decimal(Math.max(0.1, n / 1e6), 1)} MB`);

/**
 * Datei für dieses Gerät hinterlegen und dem Dokument die Verknüpfung eintragen.
 * Mit `handle` (große Datei, Chrome/Edge) wird nur ein Verweis gespeichert, keine Kopie.
 */
export async function attachMedia(docId: ID, file: File, handle?: MediaFileHandle | null): Promise<boolean> {
  const ref = mediaRefOf(file);
  if (!ref) {
    toast(t("„{0}“ ist keine Audio- oder Videodatei.", [file.name]), 'error');
    return false;
  }
  try {
    if (handle && file.size >= largeMediaBytes()) await saveMediaLink(docId, handle, file);
    else await saveMedia(docId, file);
  } catch (e) {
    toast(t("Die Mediendatei konnte im Browser nicht gespeichert werden: {0}", [(e as Error).message]), 'error', { ms: 8000 });
    return false;
  }
  const cur = useStore.getState().project?.documents[docId]?.media;
  if (!cur || cur.name !== ref.name || cur.size !== ref.size || cur.kind !== ref.kind) A.setDocumentMedia(docId, ref);
  return true;
}

export async function linkMediaInteractive(docId: ID, given?: File, givenHandle?: MediaFileHandle | null) {
  const doc = useStore.getState().project?.documents[docId];
  if (!doc) return;
  const file = given ?? (await pickFiles(MEDIA_ACCEPT))[0];
  const handle = givenHandle ?? null;
  if (!file) return;
  if (doc.media && (doc.media.name !== file.name || doc.media.size !== file.size)) {
    const ok = await confirmDialog({
      title: t("Andere Datei verknüpfen?"),
      message: t("Mit dem Dokument ist „{0}“ ({1}) verknüpft, ausgewählt wurde „{2}“ ({3}). Passen die Zeitmarken nicht zur Aufnahme, springt die Wiedergabe an falsche Stellen.", [
        doc.media.name,
        sizeLabel(doc.media.size),
        file.name,
        sizeLabel(file.size),
      ]),
      confirmLabel: t("Trotzdem verknüpfen"),
    });
    if (!ok) return;
  }
  // große Datei ohne Verweis (Dateiauswahl): wo möglich ohne Kopie verknüpfen
  if (!handle && (await offerLinkInPlace(docId, file))) {
    toast(t("„{0}“ ohne Kopie verknüpft (die Datei bleibt auf dem Rechner)", [file.name]), 'success');
    return;
  }
  if (await attachMedia(docId, file, handle))
    toast(
      handle && file.size >= largeMediaBytes() ? t("„{0}“ ohne Kopie verknüpft (die Datei bleibt auf dem Rechner)", [file.name]) : t("„{0}“ verknüpft", [file.name]),
      'success',
    );
}

/**
 * Nach dem Import: große Aufnahmen nicht in den Browser kopieren, sondern (wo möglich) nur
 * verknüpfen. Die Auswahl im Importfenster liefert keinen Verweis, daher wird die Datei
 * einmal im Dateidialog bestätigt.
 */
export async function offerLinkInPlace(docId: ID, file: File): Promise<boolean> {
  if (!linkInPlaceSupported() || file.size < largeMediaBytes()) return false;
  const ok = await confirmDialog({
    title: t("Große Aufnahme ohne Kopie verknüpfen?"),
    message: t("„{0}“ ist {1} groß. Statt sie in den Browser zu kopieren, kann QualiCode die Datei auf Ihrem Rechner verwenden – dafür wählen Sie sie gleich noch einmal aus. Verschieben Sie die Datei danach nicht; nach einem Neustart des Browsers wird der Zugriff einmal per Klick bestätigt.", [file.name, sizeLabel(file.size)]),
    confirmLabel: t("Ohne Kopie verknüpfen"),
    cancelLabel: t("In den Browser kopieren"),
  });
  if (!ok) return false;
  const picked = await pickMediaHandle();
  if (!picked) return false;
  if (picked.file.name !== file.name || picked.file.size !== file.size) {
    toast(t("Andere Datei ausgewählt – die Aufnahme wird stattdessen kopiert."), 'info', { ms: 6000 });
    return false;
  }
  return attachMedia(docId, picked.file, picked.handle);
}

export async function unlinkMediaInteractive(docId: ID) {
  const doc = useStore.getState().project?.documents[docId];
  if (!doc?.media) return;
  const ok = await confirmDialog({
    title: t("Mediendatei entfernen?"),
    message: t("Die Verknüpfung mit „{0}“ wird für alle Beteiligten entfernt und die Datei aus diesem Browser gelöscht. Text und Zeitmarken bleiben erhalten.", [doc.media.name]),
    confirmLabel: t("Entfernen"),
    danger: true,
  });
  if (!ok) return;
  A.setDocumentMedia(docId, undefined);
  await removeMedia(docId).catch(() => undefined);
}

/** Transkript (VTT, SRT, DOCX, TXT …) in ein bestehendes Dokument einlesen. */
export async function importTranscriptInteractive(docId: ID) {
  const doc = useStore.getState().project?.documents[docId];
  if (!doc) return;
  const [file] = await pickFiles(TEXT_ACCEPT);
  if (!file) return;
  try {
    const { text } = await importDocumentFile(file);
    if (!text.trim()) {
      toast(t("„{0}“ enthält keinen Text.", [file.name]), 'error');
      return;
    }
    if (doc.text.trim()) {
      const ok = await confirmDialog({
        title: t("Text ersetzen?"),
        message: t("Der bisherige Text von „{0}“ wird durch das Transkript ersetzt. Codierungen in geänderten Passagen können entfallen.", [doc.name]),
        confirmLabel: t("Ersetzen"),
        danger: true,
      });
      if (!ok) return;
    }
    A.setDocumentText(docId, text);
  } catch (e) {
    toast(`${file.name}: ${(e as Error).message}`, 'error', { ms: 6000 });
  }
}

/** Zeitspanne eines Segments, falls das Dokument Zeitmarken hat */
export function segmentTimes(docText: string, start: number, end: number): { from: number; to: number | null; label: string } | null {
  const marks = findTimeMarks(docText);
  if (!marks.length) return null;
  const r = segmentTimeRange(marks, start, end);
  return { ...r, label: r.to !== null ? `${formatClock(r.from)}–${formatClock(r.to)}` : t("ab {0}", [formatClock(r.from)]) };
}

/** Segment im Dokument zeigen und seine Stelle der Aufnahme abspielen (hält am Ende an). */
export function playSegment(segmentId: ID) {
  const p = useStore.getState().project;
  const seg = p?.segments[segmentId];
  const doc = seg && p?.documents[seg.documentId];
  if (!seg || !doc?.media) return;
  const r = segmentTimes(doc.text, seg.start, seg.end);
  showSegment(segmentId);
  seekMedia(doc.id, r?.from ?? 0, true, r?.to ?? null);
}
