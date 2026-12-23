import { strFromU8, unzipSync } from 'fflate';
import { hex as dingbat } from 'dingbat-to-unicode';
import { t as tr } from '../i18n';

/**
 * Text aus Word-Dateien (.docx). Gelesen wird direkt das Dokument-XML: Ein Absatz wird eine Zeile,
 * manuelle Umbrüche (Umschalt+Enter, Seitenwechsel) ebenso – in Transkripten trennen sie oft
 * Sprecherwechsel. Tabellenzellen werden mit Tabulator verbunden („I:“ | „Frage?“ → eine Zeile).
 * Nachverfolgte Änderungen gelten als angenommen: Gelöschtes fehlt, Eingefügtes ist enthalten.
 */

/** Zeigt der Inhalt, dass es eine Word-Datei ist? (ZIP mit Ordner „word/“) */
export function isDocx(bytes: Uint8Array): boolean {
  let found = false;
  try {
    unzipSync(bytes, {
      filter: (f) => {
        if (/^\/?word\//i.test(f.name)) found = true;
        return false;
      },
    });
  } catch {
    return false;
  }
  return found;
}

export function docxToText(bytes: Uint8Array): string {
  let xml: Document;
  try {
    const rels = part(bytes, '_rels/.rels');
    // meist word/document.xml, manche Programme nennen es anders (z. B. document2.xml)
    const main = rels
      ? Array.from(rels.getElementsByTagName('*'))
          .find((r) => r.localName === 'Relationship' && /\/officeDocument$/.test(r.getAttribute('Type') ?? ''))
          ?.getAttribute('Target')
      : null;
    const doc = (main && part(bytes, main)) || part(bytes, 'word/document.xml');
    if (!doc) throw new Error('kein Dokument');
    xml = doc;
  } catch (e) {
    console.warn(e);
    throw new Error(tr("Die Word-Datei ist beschädigt oder keine gültige DOCX-Datei."));
  }
  const body = Array.from(xml.documentElement.children).find((c) => c.localName === 'body');
  return body ? blocks(body).join('\n') : '';
}

function part(bytes: Uint8Array, path: string): Document | null {
  const name = path.replace(/^\/+/, '').toLowerCase();
  const files = unzipSync(bytes, { filter: (f) => f.name.replace(/^\/+/, '').toLowerCase() === name });
  const data = Object.values(files)[0];
  if (!data) return null;
  const doc = new DOMParser().parseFromString(strFromU8(data).replace(/^\uFEFF/, ''), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error(`XML fehlerhaft: ${path}`);
  return doc;
}

const child = (el: Element | undefined, name: string) => el && Array.from(el.children).find((c) => c.localName === name);

/** Eigenschaften, Feldanweisungen, Gelöschtes und Verschobenes (steht am neuen Ort noch einmal) */
const SKIP = new Set(['pPr', 'rPr', 'sectPr', 'tblPr', 'tblGrid', 'trPr', 'tcPr', 'sdtPr', 'del', 'moveFrom', 'delText', 'instrText', 'delInstrText']);

/** Absätze und Tabellen eines Bereichs (Dokument, Zelle, Textfeld) als Zeilen */
function blocks(parent: Element): string[] {
  const out: string[] = [];
  let join = false; // Absatzmarke gelöscht: der nächste Absatz schließt an
  const add = (line: string) => {
    if (join && out.length) out[out.length - 1] += line;
    else out.push(line);
    join = false;
  };
  const walk = (el: Element) => {
    if (el.localName === 'p') {
      add(inline(el));
      join = !!child(child(child(el, 'pPr'), 'rPr'), 'del');
    } else if (el.localName === 'tbl') {
      join = false;
      for (const line of rows(el)) out.push(line);
    } else if (el.localName === 'AlternateContent') {
      const chosen = pickAlternative(el);
      if (chosen) Array.from(chosen.children).forEach(walk);
    } else if (!SKIP.has(el.localName)) Array.from(el.children).forEach(walk);
  };
  Array.from(parent.children).forEach(walk);
  return out;
}

function rows(table: Element): string[] {
  const out: string[] = [];
  const each = (parent: Element, name: string, run: (el: Element) => void) => {
    for (const el of Array.from(parent.children)) {
      if (el.localName === name) run(el);
      // Inhaltssteuerelemente und Änderungsmarken können um Zeilen und Zellen liegen
      else if (!SKIP.has(el.localName)) each(el, name, run);
    }
  };
  each(table, 'tr', (tr) => {
    if (child(child(tr, 'trPr'), 'del')) return;
    const cells: string[] = [];
    each(tr, 'tc', (tc) => cells.push(blocks(tc).join('\n').replace(/^\s+|\s+$/g, '')));
    out.push(cells.join('\t').replace(/^\t+/, ''));
  });
  return out;
}

/** Textfelder liegen doppelt vor (neue und alte Zeichentechnik): nur eine Fassung lesen */
function pickAlternative(el: Element): Element | undefined {
  const choice = child(el, 'Choice');
  const hasText = choice && Array.from(choice.getElementsByTagName('*')).some((c) => c.localName === 'txbxContent' || c.localName === 't');
  return hasText ? choice : (child(el, 'Fallback') ?? choice);
}

function inline(parent: Element): string {
  let out = '';
  for (const el of Array.from(parent.children)) {
    const ns = el.namespaceURI ?? '';
    const word = ns.includes('wordprocessingml');
    switch (el.localName) {
      case 't': // auch Formeln (m:t), aber keine Beschriftungen in Grafiken (a:t)
        if (word || ns.endsWith('/math')) out += el.textContent ?? '';
        continue;
      case 'tab':
      case 'ptab':
        out += '\t';
        continue;
      case 'br':
      case 'cr':
        out += '\n';
        continue;
      case 'noBreakHyphen':
        out += '-';
        continue;
      case 'sym':
        out += symbol(el);
        continue;
      case 'txbxContent':
        out += `\n${blocks(el).join('\n')}\n`;
        continue;
      case 'AlternateContent': {
        const chosen = pickAlternative(el);
        if (chosen) out += inline(chosen);
        continue;
      }
    }
    if (!SKIP.has(el.localName)) out += inline(el);
  }
  return out;
}

/** Sonderzeichen aus Symbolschriften, z. B. „→“, das Word beim Tippen aus „-->“ macht */
function symbol(el: Element): string {
  const attr = (name: string) => Array.from(el.attributes).find((a) => a.localName === name)?.value ?? '';
  const font = attr('font');
  const code = attr('char').toUpperCase();
  const found = dingbat(font, code) ?? (/^F0..$/.test(code) ? dingbat(font, code.slice(2)) : undefined);
  return found?.string ?? '';
}
