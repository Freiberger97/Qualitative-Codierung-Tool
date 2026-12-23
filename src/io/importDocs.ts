import { pdfToText } from './pdf'; // lädt pdf.js selbst erst bei Bedarf
import { t as tr } from '../i18n';
import { cuesToTranscript, looksLikeSubtitles, MEDIA_EXTENSIONS, parseSubtitles } from '../model/timecodes';
/**
 * Import von Textdokumenten (TXT, Markdown, DOCX, RTF, HTML, PDF) als Klartext.
 * Jeder Absatz wird zu einer Zeile, damit Absatznummern stimmen.
 */

export const TEXT_ACCEPT = '.txt,.md,.markdown,.text,.docx,.rtf,.html,.htm,.csv,.pdf,.vtt,.srt';
export const MEDIA_ACCEPT = `audio/*,video/*,${MEDIA_EXTENSIONS.map((e) => `.${e}`).join(',')}`;
export const DOCUMENT_ACCEPT = `${TEXT_ACCEPT},${MEDIA_ACCEPT}`;

export interface ImportedDocument {
  name: string;
  text: string;
  /** Seitenzahl bei PDF */
  pages?: number;
}

export function baseName(filename: string): string {
  return filename.replace(/\.[^.]+$/, '');
}

export function normalizeText(text: string, removeEmptyLines = true): string {
  let t = text.replace(/\r\n?/g, '\n').replace(/ /g, ' ').replace(/[ \t]+$/gm, '');
  if (removeEmptyLines) t = t.replace(/\n\s*\n+/g, '\n');
  return t.replace(/^\n+|\n+$/g, '');
}

/** `fallback`: Kodierung, falls der Text kein UTF-8 ist (Standard: westeuropäisches Windows) */
export function decodeText(buffer: ArrayBuffer, fallback = 'windows-1252'): string {
  const b = new Uint8Array(buffer, 0, Math.min(3, buffer.byteLength));
  // UTF-16 mit Kennung am Dateianfang (Word/Excel „Unicode-Text“)
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer).replace(/^\uFEFF/, '');
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer).replace(/^\uFEFF/, '');
  try {
    // streng lesen: nur wirklich ungültiges UTF-8 gilt als alte Windows-Kodierung (ein „�“ im Text ist gültiges UTF-8)
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, '');
  } catch {
    try {
      return new TextDecoder(fallback).decode(buffer);
    } catch {
      return new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, '');
    }
  }
}

/* ------------------------------------------------------------------ */
/* RTF                                                                 */
/* ------------------------------------------------------------------ */

/** Windows-Zeichensatz einer Schrift (\\fcharset) → Kodierung */
const RTF_CHARSETS: Record<number, string> = {
  0: 'windows-1252', 77: 'macintosh', 128: 'shift_jis', 129: 'euc-kr', 134: 'gbk', 136: 'big5', 161: 'windows-1253', 162: 'windows-1254',
  163: 'windows-1258', 177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257', 204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250',
};
/** Kodierung des Dokuments (\\ansicpg) */
const RTF_CODEPAGES: Record<number, string> = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 10000: 'macintosh', 65001: 'utf-8' };

const decoders = new Map<string, TextDecoder>();
function decodeBytes(bytes: number[], encoding: string): string {
  let d = decoders.get(encoding);
  if (!d) decoders.set(encoding, (d = new TextDecoder(encoding)));
  return d.decode(Uint8Array.from(bytes));
}

const RTF_SKIP_DESTINATIONS = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr',
  'footnote', 'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'themedata', 'colorschememapping',
  'latentstyles', 'datastore', 'xmlnstbl', 'pgdsctbl', 'object', 'fldinst', 'filetbl', 'revtbl', 'mmathPr',
]);

/** Einfacher RTF-zu-Text-Konverter (ausreichend für Transkripte, z. B. aus f4transkript). */
export function rtfToText(rtf: string): string {
  let out = '';
  let i = 0;
  type State = { skip: boolean; deleted: boolean; uc: number; font: number; fontTable: boolean };
  const stack: State[] = [];
  let st: State = { skip: false, deleted: false, uc: 1, font: -1, fontTable: false };
  let pendingSkip = 0; // nach \u zu überspringende Ersatzzeichen
  // Zeichen als Bytes (\'xx): Welche Buchstaben gemeint sind, hängt von der Kodierung der Schrift bzw. des Dokuments ab
  let codepage = 'windows-1252';
  const fonts = new Map<number, string>();
  let bytes: number[] = [];
  const flushBytes = () => {
    if (!bytes.length) return;
    out += decodeBytes(bytes, fonts.get(st.font) ?? codepage);
    bytes = [];
  };
  const emit = (s: string) => {
    if (st.skip || st.deleted) return;
    if (pendingSkip > 0) {
      pendingSkip--;
      return;
    }
    out += s;
  };
  while (i < rtf.length) {
    const ch = rtf[i];
    if (!(ch === '\\' && rtf[i + 1] === "'") && ch !== '\r' && ch !== '\n') flushBytes();
    if (ch === '{') {
      stack.push({ ...st });
      i++;
      if (rtf.startsWith('\\*', i)) st.skip = true;
      continue;
    }
    if (ch === '}') {
      st = stack.pop() ?? st;
      i++;
      continue;
    }
    if (ch === '\\') {
      const next = rtf[i + 1];
      if (next === '\\' || next === '{' || next === '}') {
        emit(next);
        i += 2;
        continue;
      }
      if (next === "'") {
        const code = parseInt(rtf.slice(i + 2, i + 4), 16);
        if (pendingSkip > 0) pendingSkip--;
        else if (!st.skip && !st.deleted && !Number.isNaN(code)) bytes.push(code);
        i += 4;
        continue;
      }
      if (next === '~') {
        emit(' ');
        i += 2;
        continue;
      }
      if (next === '-' || next === '_') {
        i += 2;
        continue;
      }
      if (next === '\n' || next === '\r') {
        emit('\n');
        i += 2;
        continue;
      }
      const m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.slice(i, i + 40));
      if (!m) {
        i++;
        continue;
      }
      const word = m[1];
      const param = m[2] !== undefined ? parseInt(m[2], 10) : undefined;
      i += m[0].length;
      if (RTF_SKIP_DESTINATIONS.has(word)) {
        st.skip = true;
        if (word === 'fonttbl') st.fontTable = true;
        continue;
      }
      switch (word) {
        case 'par':
        case 'line':
        case 'sect':
        case 'page':
          emit('\n');
          break;
        case 'tab':
        case 'cell': // Tabellenzelle (z. B. Sprecher | Text)
        case 'nestcell':
          emit('\t');
          break;
        case 'row': // Tabellenzeile
        case 'nestrow':
          emit('\n');
          break;
        case 'emdash':
          emit('—');
          break;
        case 'endash':
          emit('–');
          break;
        case 'lquote':
          emit('‘');
          break;
        case 'rquote':
          emit('’');
          break;
        case 'ldblquote':
          emit('“');
          break;
        case 'rdblquote':
          emit('”');
          break;
        case 'bullet':
          emit('•');
          break;
        case 'ansicpg':
          codepage = RTF_CODEPAGES[param ?? 0] ?? (param && param >= 1250 && param <= 1258 ? `windows-${param}` : 'windows-1252');
          break;
        case 'mac':
          codepage = 'macintosh';
          break;
        case 'f':
          st.font = param ?? 0;
          break;
        case 'fcharset':
          if (st.fontTable && RTF_CHARSETS[param ?? 0]) fonts.set(st.font, RTF_CHARSETS[param ?? 0]);
          break;
        case 'deleted': // nachverfolgte Löschung
          st.deleted = param !== 0;
          break;
        case 'uc':
          st.uc = param ?? 1;
          break;
        case 'u': {
          let code = param ?? 0;
          if (code < 0) code += 65536;
          emit(String.fromCharCode(code));
          pendingSkip = st.skip || st.deleted ? 0 : st.uc;
          break;
        }
        default:
          break;
      }
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    emit(ch);
    i++;
  }
  flushBytes();
  return out;
}

/* ------------------------------------------------------------------ */
/* HTML                                                                */
/* ------------------------------------------------------------------ */

export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, noscript, template').forEach((n) => n.remove());
  const blocks = new Set(
    'P,DIV,LI,H1,H2,H3,H4,H5,H6,TR,BLOCKQUOTE,PRE,SECTION,ARTICLE,HEADER,FOOTER,TABLE,CAPTION,DL,DT,DD,UL,OL,FIGCAPTION,ADDRESS,ASIDE,MAIN,NAV,HR'.split(','),
  );
  let out = '';
  let inPre = 0;
  let cellStart = -1; // Anfang der laufenden Tabellenzelle, solange noch nichts darin steht
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const data = node.textContent ?? '';
      // <pre>: Zeilen und Leerraum bleiben, wie sie sind (Transkripte aus Textdateien)
      if (inPre) out += data.replace(/\r\n?/g, '\n');
      else out += out.length === cellStart ? data.replace(/\s+/g, ' ').trimStart() : data.replace(/\s+/g, ' ');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (el.tagName === 'BR') {
      out += '\n';
      return;
    }
    const isBlock = blocks.has(el.tagName);
    // Tabellenzellen: Inhalt nicht zusammenkleben („I:“ | „Wie geht es?“ → „I: Wie geht es?“)
    const isCell = el.tagName === 'TD' || el.tagName === 'TH';
    if (isCell && out && !/\s$/.test(out)) out += ' ';
    if (isCell) cellStart = out.length;
    // Word und LibreOffice setzen <p> in jede Zelle: der erste Absatz beginnt keine neue Zeile
    if (isBlock && out.length !== cellStart) out += '\n';
    const start = out.length;
    if (el.tagName === 'PRE') inPre++;
    el.childNodes.forEach(walk);
    if (el.tagName === 'PRE') inPre--;
    if (isCell) out = `${out.slice(0, start)}${out.slice(start).replace(/\s+$/, '')} `;
    else if (isBlock) out += '\n';
  };
  walk(doc.body);
  return out.replace(/[ \t]*\n[ \t]*/g, '\n');
}

/* ------------------------------------------------------------------ */
/* Einstieg                                                            */
/* ------------------------------------------------------------------ */

/**
 * Binärdatei statt Text? (Per Drag & Drop kommen auch Formate an, die die Dateiauswahl
 * ausfiltert: Word 97–2003, LibreOffice, Excel, ZIP, Bilder …) Sie würden sonst als
 * Zeichensalat importiert. UTF-16-Text (mit BOM) ist erlaubt.
 */
function binaryKind(bytes: Uint8Array): 'zip' | 'ole' | 'binary' | null {
  const at = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (at(0x50, 0x4b, 0x03, 0x04)) return 'zip';
  if (at(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return 'ole';
  if (at(0xff, 0xfe) || at(0xfe, 0xff)) return null;
  const n = Math.min(bytes.length, 8192);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return 'binary';
  return null;
}

/** Wie die Datei zu lesen ist. Der Inhalt zählt mehr als die Endung: „.doc“ ist oft HTML oder RTF. */
async function readerFor(ext: string, buf: ArrayBuffer): Promise<'docx' | 'rtf' | 'html' | 'pdf' | 'subtitles' | 'text'> {
  const unsupported = () => new Error(tr("Dieses Format wird nicht unterstützt. Bitte in Word oder LibreOffice als DOCX (oder als PDF/RTF) speichern und dann importieren."));
  const bytes = new Uint8Array(buf);
  if (!bytes.length) throw new Error(tr("Die Datei ist leer."));
  const start = String.fromCharCode(...bytes.slice(0, 1024)).replace(/^\u00ef\u00bb\u00bf/, '').trimStart();
  if (/%PDF-\d/.test(start)) return 'pdf';
  if (start.startsWith('{\\rtf')) return 'rtf';
  const kind = binaryKind(bytes);
  if (kind === 'zip') {
    if ((await import('./docx')).isDocx(bytes)) return 'docx';
    throw ext === 'docx' ? new Error(tr("Die Word-Datei ist beschädigt oder keine gültige DOCX-Datei.")) : unsupported();
  }
  if (kind === 'ole')
    throw ext === 'docx' ? new Error(tr("Die Word-Datei ist mit einem Kennwort geschützt. Bitte in Word ohne Kennwort speichern und dann importieren.")) : unsupported();
  if (kind) throw new Error(tr("Keine Textdatei – kann nicht importiert werden. Unterstützt werden DOCX, PDF, RTF, TXT, Markdown, HTML sowie VTT/SRT."));
  if (ext === 'docx') throw new Error(tr("Die Word-Datei ist beschädigt oder keine gültige DOCX-Datei."));
  if (ext === 'pdf') throw new Error(tr("Die PDF-Datei ist beschädigt und kann nicht gelesen werden."));
  if (/^mime-version:/i.test(start)) throw unsupported(); // „Einzelnes Webarchiv“
  if (ext === 'html' || ext === 'htm' || /^(?:<\?xml[^>]*\?>\s*)?(?:<!doctype html|<html[\s>])/i.test(start)) return 'html';
  if (ext === 'vtt' || ext === 'srt' || looksLikeSubtitles(decodeText(buf))) return 'subtitles';
  return 'text';
}

export async function importDocumentFile(file: File, removeEmptyLines = true): Promise<ImportedDocument> {
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  const name = baseName(file.name);
  const buf = await file.arrayBuffer();
  let text: string;
  let pages: number | undefined;
  switch (await readerFor(ext, buf)) {
    case 'docx':
      text = (await import('./docx')).docxToText(new Uint8Array(buf));
      break;
    case 'rtf':
      text = rtfToText(decodeText(buf));
      break;
    case 'html': {
      const charset = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(String.fromCharCode(...new Uint8Array(buf.slice(0, 2048))))?.[1];
      text = htmlToText(decodeText(buf, charset));
      break;
    }
    case 'subtitles':
      text = cuesToTranscript(parseSubtitles(decodeText(buf)));
      break;
    case 'pdf': {
      let res;
      try {
        res = await pdfToText(buf.slice(0)); // pdf.js übernimmt den Puffer
      } catch (e) {
        console.warn(e);
        throw new Error(
          (e as Error).name === 'PasswordException'
            ? tr("Die PDF-Datei ist mit einem Kennwort geschützt. Bitte ohne Kennwort speichern und dann importieren.")
            : tr("Die PDF-Datei ist beschädigt und kann nicht gelesen werden."),
        );
      }
      text = res.text;
      pages = res.pages;
      if (!text.trim())
        throw new Error(tr("Die PDF-Datei enthält keinen auslesbaren Text (vermutlich ein Scan). Bitte zuerst mit Texterkennung (OCR) umwandeln."));
      break;
    }
    default:
      text = decodeText(buf);
  }
  // NFC: „ü“ als ein Zeichen – macOS-Dateinamen und manche PDFs liefern „u“ + Trema, was Suche und Anonymisierung verfehlen würden
  return { name: name.normalize('NFC'), text: normalizeText(text, removeEmptyLines).normalize('NFC'), ...(pages ? { pages } : {}) };
}
