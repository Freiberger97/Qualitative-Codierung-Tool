import { useStore, toast, closeProject } from './store';
import { downloadBlob, downloadText, safeFilename, dateStamp, pickFiles, exportName } from '../io/download';
import { serializeProject, PROJECT_FILE_EXT } from '../io/projectFile';
import { codebookCsv, codebookHtml, codebookMarkdown, codebookOutline } from '../io/exportCodebook';
import { codedDocumentHtml } from '../io/exportCodedDocument';
import { viewProjectNow } from './derived';
import { saveEverythingNow } from './autosave';
import { runBackup } from './backupService';
import { sealForProject } from '../io/secure';
import { withUnlock } from '../components/security/unlock';
import { update } from './store';
import * as tree from '../model/codeTree';
import { getChildren } from '../model/codeTree';
import { composeCodeDescription } from '../model/codeText';
import type { Code, ID } from '../model/types';
import { pickCode, ROOT_CHOICE } from '../components/common/CodePicker';
import { choiceDialog, hasUnsavedEditor } from '../components/common/modal';
import { uid } from '../model/ids';
import { t, getLang, setLang } from '../i18n';
import { isNativeApp } from '../native/platform';

const project = () => useStore.getState().project!;
const base = () => `${safeFilename(project().name)}_${dateStamp()}`;

export async function exportProjectFile() {
  const p = project();
  const content = await withUnlock(() => sealForProject(p, serializeProject(p)));
  if (content === null) return;
  downloadText(content, `${base()}${PROJECT_FILE_EXT}`, 'application/json');
  toast(p.encryption ? t("Projektdatei verschlüsselt gespeichert") : t("Projektdatei gespeichert"), 'success');
}

/**
 * Ein Dokument mit seinen Codierungen als Word- oder HTML-Dokument: Text mit farbig
 * hinterlegten Stellen, daneben die Codes. Es gilt der eingestellte Filter der Codierenden.
 */
export function exportCodedDocument(documentId: ID | null | undefined, format: 'word' | 'html') {
  const p = viewProjectNow() ?? project();
  const doc = documentId ? p.documents[documentId] : undefined;
  if (!doc) {
    toast(t("Bitte zuerst ein Dokument öffnen."), 'info');
    return;
  }
  const name = `${safeFilename(doc.name)}_${t("codiert")}_${dateStamp()}`;
  const html = codedDocumentHtml(p, doc.id, { forWord: format === 'word' });
  if (format === 'word') downloadText(html, `${name}.doc`, 'application/msword');
  else downloadText(html, `${name}.html`, 'text/html;charset=utf-8');
  const n = Object.values(p.segments).filter((s) => s.documentId === doc.id).length;
  toast(t("„{0}“ mit {1} Codierungen exportiert", [doc.name, n]), 'success');
}

/** REFI-QDA-Modul (inkl. ZIP) erst bei Bedarf laden */
const refi = () => import('../io/refi');

export async function exportProjectQdpx() {
  const { exportQdpx, qdpxLosses } = await refi();
  const data = exportQdpx(project());
  downloadBlob(new Blob([data as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), `${base()}.qdpx`);
  // wie beim Taguette-Export: sagen, was das Austauschformat nicht abbildet
  const lost = qdpxLosses(project());
  toast(
    lost.length ? t("REFI-QDA-Projekt (.qdpx) exportiert. Nicht übertragbar: {0}.", [lost.join(', ')]) : t("REFI-QDA-Projekt (.qdpx) exportiert"),
    'success',
    { ms: lost.length ? 9000 : 2500 },
  );
}

export type CodebookFormat = 'word' | 'html' | 'md' | 'csv' | 'qdc' | 'txt';

export async function exportCodebook(format: CodebookFormat) {
  // wie im Codebuch angezeigt: Häufigkeiten und Beispiele nach dem eingestellten Filter der Codierenden
  const p = viewProjectNow() ?? project();
  const name = exportName('Codierleitfaden', p.name);
  switch (format) {
    case 'word':
      downloadText(codebookHtml(p, { forWord: true }), `${name}.doc`, 'application/msword');
      break;
    case 'html':
      downloadText(codebookHtml(p), `${name}.html`, 'text/html;charset=utf-8');
      break;
    case 'md':
      downloadText(codebookMarkdown(p), `${name}.md`, 'text/markdown;charset=utf-8');
      break;
    case 'csv':
      downloadText(codebookCsv(p), `${name}.csv`, 'text/csv;charset=utf-8');
      break;
    case 'qdc':
      // ein Codebuch ohne Codes lässt das Schema nicht zu
      if (!Object.keys(p.codes).length) toast(t("Das Projekt enthält noch keine Codes."), 'info', { ms: 5000 });
      else downloadText((await refi()).exportQdc(p), `${name}.qdc`, 'application/xml');
      break;
    case 'txt':
      downloadText(codebookOutline(p, true), `${name}.txt`);
      break;
  }
}

export function printCodebook() {
  // Android-App: Die WebView öffnet kein zweites Fenster und kann nicht drucken. window.open() liefert
  // dort das Fenster der App selbst – document.write() würde die Oberfläche ersetzen. Deshalb als Datei.
  if (isNativeApp()) {
    void exportCodebook('html');
    return;
  }
  const w = window.open('', '_blank');
  if (!w) {
    toast(t("Pop-up wurde blockiert. Bitte als HTML exportieren und drucken."), 'error');
    return;
  }
  // codebookHtml enthält EXPORT_CSP: im Druckfenster (gleicher Ursprung wie die App) läuft kein Skript
  w.document.write(codebookHtml(viewProjectNow() ?? project()));
  w.document.close();
  setTimeout(() => w.print(), 300);
}

/** Importiert ein REFI-QDA-Codebuch (.qdc) in das aktuelle Projekt. */
export async function importCodebookQdc() {
  const [file] = await pickFiles('.qdc,.xml');
  if (!file) return;
  let imported;
  try {
    imported = (await refi()).importQdc(await file.text());
  } catch (e) {
    toast((e as Error).message, 'error');
    return;
  }
  const target = await pickCode({
    title: t("{0} Codes importieren unter …", [imported.count]),
    hint: t("Gleichnamige Codes auf derselben Ebene werden zusammengeführt."),
    allowRoot: true,
    rootLabel: t("Oberste Ebene"),
    confirmLabel: t("Importieren"),
  });
  if (!target) return;
  const parentId = target === ROOT_CHOICE ? null : target;
  let created = 0;
  let completed = 0;
  const differing: string[] = [];
  update(t("Codebuch „{0}“ importiert", [file.name]), (p) => {
    const src = imported.project.codes;
    const walk = (srcParent: ID | null, dstParent: ID | null) => {
      for (const c of getChildren(src, srcParent)) {
        let dst: Code | undefined = tree.findSibling(p.codes, dstParent, c.name);
        if (!dst) {
          dst = { ...c, id: uid(), parentId: dstParent };
          tree.placeCode(p.codes, dst, dstParent);
          created++;
        } else {
          // vorhandener Code: Definition aus dem Codebuch übernehmen, wenn noch keine da ist – Eigenes nie überschreiben
          const [own, theirs] = [composeCodeDescription(dst), composeCodeDescription(c)];
          if (!own.trim() && theirs.trim()) {
            const { description, anchorExamples, codingRules } = c;
            Object.assign(dst, { description, anchorExamples, codingRules });
            completed++;
          } else if (theirs.trim() && theirs !== own) differing.push(c.name);
        }
        walk(c.id, dst.id);
      }
    };
    walk(null, parentId);
  });
  if (created || completed)
    toast(completed ? t("{0} Codes importiert, {1} Definitionen ergänzt", [created, completed]) : t("{0} Codes importiert", [created]), 'success', { undo: true });
  else toast(t("Alle Codes der Datei sind bereits vorhanden."), 'info', { ms: 5000 });
  if (differing.length)
    toast(t("Abweichende Definitionen wurden nicht übernommen (Ihre bleiben): {0}", [differing.slice(0, 8).join(', ') + (differing.length > 8 ? ' …' : '')]), 'info', { ms: 12000 });
}

/**
 * Das geöffnete Projekt verlassen (schließen oder ein anderes öffnen): alles speichern und die
 * Sicherungen – auch die verknüpfte Datei – auf den letzten Stand bringen. `false`: hierbleiben.
 */
export async function leaveProject(): Promise<boolean> {
  if (!useStore.getState().project) return true;
  if (hasUnsavedEditor()) {
    toast(t("Bitte zuerst den offenen Text speichern oder verwerfen."), 'info', { ms: 5000 });
    return false;
  }
  if (!(await saveEverythingNow())) {
    const c = await choiceDialog<'close'>(t("Speichern fehlgeschlagen"), t("Das Projekt konnte nicht gespeichert werden. Wenn Sie es jetzt verlassen, gehen die letzten Änderungen verloren. Sichern Sie es vorher über das Projektmenü als Projektdatei."), [
      { value: 'close', label: t("Ohne Speichern verlassen"), danger: true },
    ]);
    if (!c) return false;
  }
  // ein hängender Datenträger (Netzlaufwerk) soll das Schließen nicht aufhalten
  await Promise.race([runBackup('close'), new Promise((r) => setTimeout(r, 8000))]);
  return true;
}

export async function closeProjectSafely() {
  if (await leaveProject()) closeProject();
}

/** Sprache wechseln: vorher speichern, dann neu laden – nicht, solange Änderungen ungespeichert sind */
export async function switchLanguage() {
  if (!(await saveEverythingNow())) return;
  setLang(getLang() === 'de' ? 'en' : 'de');
}
