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

export function decodeText(buffer: ArrayBuffer): string {
  const b = new Uint8Array(buffer, 0, Math.min(3, buffer.byteLength));
  // UTF-16 mit Kennung am Dateianfang (Word/Excel „Unicode-Text“)
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer).replace(/^\uFEFF/, '');
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer).replace(/^\uFEFF/, '');
  try {
    // streng lesen: nur wirklich ungültiges UTF-8 gilt als alte Windows-Kodierung (ein „�“ im Text ist gültiges UTF-8)
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, '');
  } catch {
    try {
      return new TextDecoder('windows-1252').decode(buffer);
    } catch {
      return new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, '');
    }
  }
}

/* ------------------------------------------------------------------ */
/* RTF                                                                 */
/* ------------------------------------------------------------------ */

const CP1252: Record<number, string> = {
  0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š',
  0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—',
  0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ',
};

const RTF_SKIP_DESTINATIONS = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr',
  'footnote', 'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'themedata', 'colorschememapping',
  'latentstyles', 'datastore', 'xmlnstbl', 'pgdsctbl', 'object', 'fldinst', 'filetbl', 'revtbl', 'mmathPr',
]);

/** Einfacher RTF-zu-Text-Konverter (ausreichend für Transkripte, z. B. aus f4transkript). */
export function rtfToText(rtf: string): string {
  let out = '';
  let i = 0;
  const stack: { skip: boolean; uc: number }[] = [];
  let skip = false;
  let uc = 1;
  let pendingSkip = 0; // nach \u zu überspringende Ersatzzeichen
  const emit = (s: string) => {
    if (skip) return;
    if (pendingSkip > 0) {
      pendingSkip--;
      return;
    }
    out += s;
  };
  while (i < rtf.length) {
    const ch = rtf[i];
    if (ch === '{') {
      stack.push({ skip, uc });
      i++;
      if (rtf.startsWith('\\*', i)) skip = true;
      continue;
    }
    if (ch === '}') {
      const s = stack.pop();
      if (s) {
        skip = s.skip;
        uc = s.uc;
      }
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
        const code = parseInt(rtf.substr(i + 2, 2), 16);
        emit(CP1252[code] ?? String.fromCharCode(code));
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
        skip = true;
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
        case 'uc':
          uc = param ?? 1;
          break;
        case 'u': {
          let code = param ?? 0;
          if (code < 0) code += 65536;
          emit(String.fromCharCode(code));
          pendingSkip = skip ? 0 : uc;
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
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const data = node.textContent ?? '';
      // <pre>: Zeilen und Leerraum bleiben, wie sie sind (Transkripte aus Textdateien)
      out += inPre ? data.replace(/\r\n?/g, '\n') : data.replace(/\s+/g, ' ');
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
    if (isBlock) out += '\n';
    if (isCell && out && !/\s$/.test(out)) out += ' ';
    if (el.tagName === 'PRE') inPre++;
    el.childNodes.forEach(walk);
    if (el.tagName === 'PRE') inPre--;
    if (isCell && !/\s$/.test(out)) out += ' ';
    if (isBlock) out += '\n';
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

export async function importDocumentFile(file: File, removeEmptyLines = true): Promise<ImportedDocument> {
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  const name = baseName(file.name);
  const buf = await file.arrayBuffer();
  let text: string;
  let pages: number | undefined;
  switch (ext) {
    case 'docx': {
      const mammoth = await import('mammoth');
      const res = await mammoth.extractRawText({ arrayBuffer: buf });
      text = res.value;
      break;
    }
    case 'rtf':
      text = rtfToText(decodeText(buf));
      break;
    case 'html':
    case 'htm':
      text = htmlToText(decodeText(buf));
      break;
    case 'vtt':
    case 'srt':
      text = cuesToTranscript(parseSubtitles(decodeText(buf)));
      break;
    case 'pdf': {
      const { pdfToText } = await import('./pdf');
      const res = await pdfToText(buf);
      text = res.text;
      pages = res.pages;
      if (!text.trim())
        throw new Error(tr("Die PDF-Datei enthält keinen auslesbaren Text (vermutlich ein Scan). Bitte zuerst mit Texterkennung (OCR) umwandeln."));
      break;
    }
    default: {
      const kind = binaryKind(new Uint8Array(buf));
      if (kind)
        throw new Error(
          kind === 'binary'
            ? tr("Keine Textdatei – kann nicht importiert werden. Unterstützt werden DOCX, PDF, RTF, TXT, Markdown, HTML sowie VTT/SRT.")
            : tr("Dieses Format wird nicht unterstützt. Bitte in Word oder LibreOffice als DOCX (oder als PDF/RTF) speichern und dann importieren."),
        );
      text = decodeText(buf);
      if (looksLikeSubtitles(text)) text = cuesToTranscript(parseSubtitles(text));
    }
  }
  // NFC: „ü“ als ein Zeichen – macOS-Dateinamen und manche PDFs liefern „u“ + Trema, was Suche und Anonymisierung verfehlen würden
  return { name: name.normalize('NFC'), text: normalizeText(text, removeEmptyLines).normalize('NFC'), ...(pages ? { pages } : {}) };
}
