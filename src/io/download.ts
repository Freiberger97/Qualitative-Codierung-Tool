import { t } from '../i18n';
import { isNativeApp } from '../native/platform';

/**
 * Speichert eine Datei beim Nutzer: im Browser als Download, in der Android-App im Ordner
 * „Dokumente/QualiCode“ (mit Angebot zum Teilen).
 */
export function downloadBlob(blob: Blob, filename: string) {
  if (isNativeApp()) {
    // erst bei Bedarf laden: Im Browser wird dieser Teil nie gebraucht
    void import('../native/saveNotice').then((m) => m.saveWithNotice(blob, filename));
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadText(text: string, filename: string, mime = 'text/plain;charset=utf-8') {
  downloadBlob(new Blob([text], { type: mime }), filename);
}

/** Dateiname ohne problematische Zeichen. */
export function safeFilename(name: string): string {
  return (
    name
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 80) || 'export'
  );
}

/** Dateiname „Bezeichnung_Projekt“ in der Sprache der Oberfläche, ohne Umlaute */
export function exportName(label: string, projectName: string): string {
  const plain = t(label).replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss');
  return `${safeFilename(plain)}_${safeFilename(projectName)}`;
}

/**
 * Für exportierte und gedruckte HTML-Dokumente: kein Skript, keine Nachladungen. Die Inhalte
 * (Interviewtexte, Codenamen, Kommentare) stammen oft aus fremden Dateien; selbst wenn etwas
 * unmaskiert durchrutschte, liefe es beim Öffnen der Datei bzw. im Druckfenster nicht.
 */
export const EXPORT_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`;

export function dateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Dateitypen für die Dateiauswahl. Die Android-App reicht nur Typen durch, die das System kennt –
 * eigene Endungen wie „.qcproj“ wären dort nicht wählbar (oder die Auswahl öffnete sich gar nicht).
 * Sobald eine Endung dabei ist, zeigt die App deshalb alle Dateien; geprüft wird nach der Auswahl.
 */
export function acceptFor(accept: string, native = isNativeApp()): string {
  if (!native) return accept;
  return accept.split(',').some((part) => part.trim().startsWith('.')) ? '' : accept;
}

/** Öffnet einen Dateiauswahldialog. Abbruch ergibt eine leere Liste. */
export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    const types = acceptFor(accept);
    if (types) input.accept = types;
    input.multiple = multiple;
    input.style.display = 'none';
    const done = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.onchange = () => done(Array.from(input.files ?? []));
    input.addEventListener('cancel', () => done([]));
    document.body.appendChild(input);
    input.click();
  });
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
