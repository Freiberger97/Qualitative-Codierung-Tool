import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import type { ID, Project } from '../model/types';
import { getChildren } from '../model/codeTree';
import { createEmptyProject, addDocument, addDocumentGroup, sanitizeProject } from '../model/projectOps';
import { normalizeHex, nextRootColor } from '../model/colors';
import { nowIso, uid } from '../model/ids';
import { segmentAdder } from '../model/segments';
import { composeCodeDescription, splitCodeDescription } from '../model/codeText';
import { ensureCoder } from '../model/coders';
import { t as tr, tn } from '../i18n';

/**
 * REFI-QDA-Austauschformate (https://www.qdasoftware.org):
 *  - .qdc  Codebuch (urn:QDA-XML:codebook:1.0)
 *  - .qdpx Projekt (ZIP mit project.qde + sources/), urn:QDA-XML:project:1.0
 * Unterstützt von MAXQDA, ATLAS.ti, NVivo, f4analyse, QDA Miner u. a.
 * Positionen werden in Unicode-Codepoints angegeben (nicht UTF-16).
 */

const ORIGIN = `QualiCode ${__APP_VERSION__}`;

/** Text → Bytes; als Uint8Array dieses Realms (wichtig für fflate-Typprüfungen). */
const u8 = (s: string) => new Uint8Array(strToU8(s));
const NS_CODEBOOK = 'urn:QDA-XML:codebook:1.0';
const NS_PROJECT = 'urn:QDA-XML:project:1.0';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // in XML 1.0 unzulässige Steuerzeichen entfernen
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    // ebenso einzelne Hälften von Zeichenpaaren (z. B. ein beim Kürzen zerschnittenes Emoji)
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
}

const GUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
/** Liefert für jede interne ID eine gültige GUID. */
function guidMapper() {
  const map = new Map<string, string>();
  return (id: string) => {
    let g = map.get(id);
    if (!g) map.set(id, (g = GUID_RE.test(id) ? id : uid()));
    return g;
  };
}

/**
 * Umrechnung für viele Positionen desselben Textes. Ohne Zeichen außerhalb der Grundebene (Emojis)
 * sind beide Zählweisen gleich; sonst wird einmal gezählt statt für jede Position von vorn.
 */
export function codePointIndex(text: string) {
  if (!/[\ud800-\udbff]/.test(text)) return { toCodePoint: (i: number) => Math.min(i, text.length), toUtf16: (i: number) => Math.min(i, text.length) };
  const toCp = new Int32Array(text.length + 1);
  const toU16: number[] = [];
  for (let i = 0; i < text.length; ) {
    const len = text.codePointAt(i)! > 0xffff ? 2 : 1;
    toCp[i] = toU16.length;
    // mitten im Zeichenpaar: wie bisher hinter das Zeichen
    if (len === 2) toCp[i + 1] = toU16.length + 1;
    toU16.push(i);
    i += len;
  }
  toCp[text.length] = toU16.length;
  toU16.push(text.length);
  return {
    toCodePoint: (i: number) => toCp[Math.min(i, text.length)],
    toUtf16: (i: number) => toU16[Math.min(i, toU16.length - 1)],
  };
}

function codesXml(project: Project, guid: (id: string) => string, indent: string, withNotes = false): string {
  const walk = (parentId: ID | null, ind: string): string =>
    getChildren(project.codes, parentId)
      .map((c) => {
        const desc = composeCodeDescription(c);
        const kids = walk(c.id, ind + '  ');
        const note = withNotes && c.memo.trim() ? `${ind}  <NoteRef targetGUID="${guid(`memo:${c.id}`)}"/>\n` : '';
        // Reihenfolge laut Schema: Description, NoteRef, Code
        const inner = (desc ? `${ind}  <Description>${esc(desc)}</Description>\n` : '') + note + kids;
        const attrs = `guid="${guid(c.id)}" name="${esc(c.name)}" isCodable="true" color="${normalizeHex(c.color).toUpperCase()}"`;
        return inner ? `${ind}<Code ${attrs}>\n${inner}${ind}</Code>\n` : `${ind}<Code ${attrs}/>\n`;
      })
      .join('');
  return walk(null, indent);
}

export function exportQdc(project: Project): string {
  const guid = guidMapper();
  return (
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<CodeBook xmlns="${NS_CODEBOOK}" origin="${ORIGIN}">\n` +
    `  <Codes>\n${codesXml(project, guid, '    ')}  </Codes>\n` +
    `</CodeBook>\n`
  );
}

export function exportQdpx(project: Project): Uint8Array {
  const guid = guidMapper();
  const userGuid = guid(`user:${project.author || 'default'}`);
  // Codierende Personen als REFI-Benutzer (MAXQDA/ATLAS.ti werten creatingUser aus)
  const coderList = Object.values(project.coders ?? {});
  const userOf = (coderId?: string) => (coderId && project.coders?.[coderId] ? guid(`coder:${coderId}`) : userGuid);
  const files: Record<string, Uint8Array> = {};
  const sources: string[] = [];
  const notes: string[] = [];
  const now = nowIso();
  const docs = Object.values(project.documents).sort((a, b) => a.order - b.order);

  for (const d of docs) {
    const g = guid(d.id);
    files[`sources/${g}.txt`] = u8(d.text);
    const segs = Object.values(project.segments)
      .filter((s) => s.documentId === d.id && project.codes[s.codeId])
      .sort((a, b) => a.start - b.start);
    const pos = codePointIndex(d.text);
    const sel = segs
      .map((s) => {
        const start = pos.toCodePoint(s.start);
        const end = pos.toCodePoint(s.end);
        const name = esc(d.text.slice(s.start, Math.min(s.end, s.start + 60)).replace(/\s+/g, ' '));
        const desc = s.comment.trim() ? `        <Description>${esc(s.comment.trim())}</Description>\n` : '';
        return (
          `      <PlainTextSelection guid="${guid(s.id)}" name="${name}" startPosition="${start}" endPosition="${end}" creatingUser="${userOf(s.coderId)}" creationDateTime="${s.createdAt || now}">\n` +
          desc +
          `        <Coding guid="${uid()}" creatingUser="${userOf(s.coderId)}" creationDateTime="${s.createdAt || now}">\n` +
          `          <CodeRef targetGUID="${guid(s.codeId)}"/>\n` +
          `        </Coding>\n` +
          `      </PlainTextSelection>\n`
        );
      })
      .join('');
    const varValues = project.variableNames
      .filter((v) => d.variables[v] !== undefined && d.variables[v] !== '')
      .map(
        (v) =>
          `      <VariableValue>\n        <VariableRef targetGUID="${guid(`var:${v}`)}"/>\n        <TextValue>${esc(d.variables[v])}</TextValue>\n      </VariableValue>\n`,
      )
      .join('');
    const noteRef = d.memo.trim() ? `      <NoteRef targetGUID="${guid(`memo:${d.id}`)}"/>\n` : '';
    if (d.memo.trim()) notes.push(noteXml(guid(`memo:${d.id}`), `Memo: ${d.name}`, d.memo, userGuid, now));
    sources.push(
      `    <TextSource guid="${g}" name="${esc(d.name)}" plainTextPath="internal://${g}.txt" creatingUser="${userGuid}" creationDateTime="${d.createdAt || now}">\n` +
        // Reihenfolge laut Schema: PlainTextSelection, NoteRef, VariableValue
        sel +
        noteRef +
        varValues +
        `    </TextSource>\n`,
    );
  }
  for (const c of Object.values(project.codes)) {
    if (c.memo.trim()) notes.push(noteXml(guid(`memo:${c.id}`), `Code-Memo: ${c.name}`, c.memo, userGuid, now));
  }
  if (project.memo.trim()) notes.push(noteXml(guid('memo:project'), 'Projektmemo', project.memo, userGuid, now));

  const variables = project.variableNames.length
    ? `  <Variables>\n${project.variableNames.map((v) => `    <Variable guid="${guid(`var:${v}`)}" name="${esc(v)}" typeOfVariable="Text"/>\n`).join('')}  </Variables>\n`
    : '';
  // Dokumentgruppen als REFI-Sets (Quellen-Sets in MAXQDA/ATLAS.ti/NVivo)
  const sets = Object.values(project.documentGroups ?? {})
    .sort((a, b) => a.order - b.order)
    .map((g) => {
      const members = docs.filter((d) => d.groupId === g.id);
      if (!members.length) return '';
      return (
        `    <Set guid="${guid(`set:${g.id}`)}" name="${esc(g.name)}">\n` +
        members.map((d) => `      <MemberSource targetGUID="${guid(d.id)}"/>\n`).join('') +
        `    </Set>\n`
      );
    })
    .join('');

  const xml =
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<Project xmlns="${NS_PROJECT}" name="${esc(project.name)}" origin="${ORIGIN}" creatingUserGUID="${userGuid}" creationDateTime="${project.createdAt}" modifiedDateTime="${project.updatedAt}">\n` +
    `  <Users>\n    <User guid="${userGuid}" name="${esc(project.author || 'QualiCode')}"/>\n` +
    coderList.map((c) => `    <User guid="${guid(`coder:${c.id}`)}" name="${esc(c.name)}"/>\n`).join('') +
    `  </Users>\n` +
    (Object.keys(project.codes).length ? `  <CodeBook>\n    <Codes>\n${codesXml(project, guid, '      ', true)}    </Codes>\n  </CodeBook>\n` : '') +
    variables +
    (sources.length ? `  <Sources>\n${sources.join('')}  </Sources>\n` : '') +
    (notes.length ? `  <Notes>\n${notes.join('')}  </Notes>\n` : '') +
    (sets ? `  <Sets>\n${sets}  </Sets>\n` : '') +
    (project.memo.trim() ? `  <Description>${esc(project.memo.trim())}</Description>\n` : '') +
    `</Project>\n`;
  files['project.qde'] = u8(xml);
  return zipSync(files, { level: 6 });
}

function noteXml(guid: string, name: string, text: string, user: string, time: string): string {
  return `    <Note guid="${guid}" name="${esc(name)}" creatingUser="${user}" creationDateTime="${time}">\n      <PlainTextContent>${esc(text)}</PlainTextContent>\n    </Note>\n`;
}

/* ------------------------------------------------------------------ */
/* Import                                                              */
/* ------------------------------------------------------------------ */

function children(el: Element, localName: string): Element[] {
  return Array.from(el.children).filter((c) => c.localName === localName);
}
function child(el: Element, localName: string): Element | undefined {
  return children(el, localName)[0];
}
function textOf(el: Element | undefined): string {
  return el?.textContent?.trim() ?? '';
}

function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml.replace(/^﻿/, ''), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error(tr("Die XML-Datei ist fehlerhaft."));
  return doc;
}

/** Liest <Codes> rekursiv in das Projekt ein. Gibt Map GUID → Code-ID zurück. */
function readCodes(project: Project, codesEl: Element | undefined, notes: Map<string, string>): Map<string, ID> {
  const map = new Map<string, ID>();
  if (!codesEl) return map;
  const t = nowIso();
  const walk = (parent: Element, parentId: ID | null) => {
    children(parent, 'Code').forEach((el, i) => {
      const guid = el.getAttribute('guid') ?? uid();
      const id = GUID_RE.test(guid) && !project.codes[guid] ? guid : uid();
      const parentColor = parentId ? project.codes[parentId].color : undefined;
      const color = el.getAttribute('color')
        ? normalizeHex(el.getAttribute('color'))
        : parentColor ?? nextRootColor(getChildren(project.codes, null).map((c) => c.color));
      const memo = children(el, 'NoteRef')
        .map((n) => notes.get(n.getAttribute('targetGUID') ?? '') ?? '')
        .filter(Boolean)
        .join('\n\n');
      project.codes[id] = {
        id,
        name: el.getAttribute('name') || 'Code',
        parentId,
        order: i,
        color,
        ...splitCodeDescription(textOf(child(el, 'Description'))),
        memo,
        createdAt: t,
        updatedAt: t,
      };
      map.set(guid, id);
      walk(el, id);
    });
  };
  walk(codesEl, null);
  return map;
}

export interface QdcImport {
  project: Project;
  count: number;
}

/** Liest ein REFI-Codebuch (.qdc) in ein temporäres Projekt (nur Codes). */
export function importQdc(xml: string): QdcImport {
  const doc = parseXml(xml);
  const root = doc.documentElement;
  const codes = root.localName === 'CodeBook' ? child(root, 'Codes') : child(child(root, 'CodeBook') ?? root, 'Codes');
  if (!codes) throw new Error(tr("Kein Codebuch (<Codes>) in der Datei gefunden."));
  const p = createEmptyProject('Codebuch');
  const map = readCodes(p, codes, new Map());
  return { project: p, count: map.size };
}

/** Was der REFI-QDA-Austausch nicht abbildet (für den Hinweis nach dem Export) */
export function qdpxLosses(project: Project): string[] {
  const lost: string[] = [];
  const segs = Object.values(project.segments);
  if (segs.some((s) => s.weight !== undefined)) lost.push(tr('Gewichtungen'));
  if (segs.some((s) => s.paraphrase || s.generalization || s.reduction)) lost.push(tr('Paraphrasen, Generalisierungen und Reduktionen'));
  if (Object.values(project.summaries ?? {}).some((s) => s.text.trim())) lost.push(tr('Fallzusammenfassungen (Themenmatrix)'));
  if (Object.keys(project.logbook ?? {}).length) lost.push(tr('Projektlogbuch'));
  if (Object.keys(project.progress ?? {}).length) lost.push(tr('Codierfortschritt („fertig codiert“)'));
  if (Object.values(project.documents).some((d) => d.media || d.original)) lost.push(tr('verknüpfte Aufnahmen und Original-PDFs'));
  return lost;
}

/** Importiert ein REFI-QDA-Projekt (.qdpx). Unterstützt Textquellen. */
export function importQdpx(data: Uint8Array): { project: Project; warnings: string[] } {
  // Nur Projektbeschreibung und Textquellen entpacken: Projekte aus MAXQDA, ATLAS.ti oder NVivo
  // enthalten oft Aufnahmen und PDFs (hunderte MB) – sie würden sonst vollständig in den Speicher
  // entpackt, und ein Eintrag in einem nicht unterstützten Verfahren (Deflate64) brach den Import ab.
  const files = unzipSync(data, { filter: (f) => /\.(qde|txt)$/i.test(f.name) });
  const qdeName = Object.keys(files).find((n) => n.toLowerCase().endsWith('.qde'));
  if (!qdeName) throw new Error(tr("Die QDPX-Datei enthält keine project.qde."));
  const doc = parseXml(strFromU8(files[qdeName]));
  const root = doc.documentElement;
  if (root.localName !== 'Project') throw new Error(tr("Unbekanntes Format (kein <Project>)."));
  const warnings: string[] = [];
  const project = createEmptyProject(root.getAttribute('name') || tr('Importiertes Projekt'));

  const fileByPath = (path: string): Uint8Array | undefined => {
    const rel = path.replace(/^internal:\/\//, '');
    const candidates = [rel, `sources/${rel}`, `Sources/${rel}`];
    for (const c of candidates) if (files[c]) return files[c];
    const lower = rel.toLowerCase();
    const key = Object.keys(files).find((k) => k.toLowerCase().endsWith(lower));
    return key ? files[key] : undefined;
  };

  // Notizen: Text direkt in der Datei oder – wie bei den Quellen – als eigene Textdatei
  const notes = new Map<string, string>();
  const notesEl = child(root, 'Notes');
  let emptyNotes = 0;
  for (const n of notesEl ? children(notesEl, 'Note') : []) {
    const path = n.getAttribute('plainTextPath');
    const file = path ? fileByPath(path) : undefined;
    const content = textOf(child(n, 'PlainTextContent')) || (file ? strFromU8(file).replace(/^\uFEFF/, '').trim() : '') || textOf(child(n, 'Description'));
    if (!content) emptyNotes++;
    notes.set(n.getAttribute('guid') ?? '', content);
  }
  const notesOf = (el: Element) =>
    children(el, 'NoteRef')
      .map((n) => notes.get(n.getAttribute('targetGUID') ?? '') ?? '')
      .filter(Boolean);

  const codeMap = readCodes(project, child(child(root, 'CodeBook') ?? root, 'Codes'), notes);

  // Benutzer → codierende Personen (nur wenn mehr als eine Person codiert hat oder Namen bekannt sind)
  const users = new Map<string, string>();
  const usersEl = child(root, 'Users');
  if (usersEl) for (const u of children(usersEl, 'User')) users.set(u.getAttribute('guid') ?? '', u.getAttribute('name') ?? '');
  // eigene Dateien: Codierungen ohne Person tragen den Standardbenutzer des Projekts – beim Einlesen wieder „ohne Zuordnung“
  const unassignedUser = root.getAttribute('origin')?.startsWith('QualiCode ') ? root.getAttribute('creatingUserGUID') : null;
  const coderFor = (userGuid: string | null): string | undefined => {
    if (!userGuid || userGuid === unassignedUser) return undefined;
    const id = GUID_RE.test(userGuid) ? userGuid : uid();
    if (!project.coders[id]) ensureCoder(project, { id, name: users.get(userGuid) || `Person ${userGuid.slice(0, 4)}` });
    return id;
  };

  const varNames = new Map<string, string>();
  const varsEl = child(root, 'Variables');
  if (varsEl)
    for (const v of children(varsEl, 'Variable')) {
      const name = v.getAttribute('name') ?? 'Variable';
      varNames.set(v.getAttribute('guid') ?? '', name);
      if (!project.variableNames.includes(name)) project.variableNames.push(name);
    }

  const docByGuid = new Map<string, ID>();
  const sourcesEl = child(root, 'Sources');
  let skipped = 0;
  let wholeDocument = 0;
  if (sourcesEl) {
    const add = segmentAdder(project.segments);
    for (const src of Array.from(sourcesEl.children)) {
      if (src.localName !== 'TextSource') {
        skipped++;
        continue;
      }
      // nicht kürzen: die Positionen der Codierungen zählen ab dem ersten Zeichen, auch wenn es Leerraum ist
      let text = (child(src, 'PlainTextContent')?.textContent ?? '').replace(/^\uFEFF/, '');
      if (!text.trim()) text = '';
      const path = src.getAttribute('plainTextPath');
      if (!text && path) {
        const f = fileByPath(path);
        if (f) text = strFromU8(f).replace(/^﻿/, '');
      }
      if (!text) {
        warnings.push(tr("Quelle „{0}“ ohne lesbaren Text übersprungen.", [src.getAttribute('name')]));
        continue;
      }
      // Positionen beziehen sich auf den Originaltext → Zeilenumbrüche erst nach Umrechnung normalisieren
      const original = text;
      const d = addDocument(project, src.getAttribute('name') || tr('Dokument'), '');
      docByGuid.set(src.getAttribute('guid') ?? '', d.id);
      d.memo = [textOf(child(src, 'Description')), ...notesOf(src)].filter(Boolean).join('\n\n');
      wholeDocument += children(src, 'Coding').length;
      for (const vv of children(src, 'VariableValue')) {
        const name = varNames.get(child(vv, 'VariableRef')?.getAttribute('targetGUID') ?? '');
        if (!name) continue;
        const valEl = Array.from(vv.children).find((c) => c.localName.endsWith('Value'));
        d.variables[name] = textOf(valEl);
      }
      // \r\n → \n mit Positionsabbildung
      const { normalized, map } = normalizeNewlines(original);
      d.text = normalized;
      const pos = codePointIndex(original);
      for (const sel of children(src, 'PlainTextSelection')) {
        const s16 = pos.toUtf16(Math.max(0, Number(sel.getAttribute('startPosition')) || 0));
        const e16 = pos.toUtf16(Math.max(0, Number(sel.getAttribute('endPosition')) || 0));
        const start = map(s16);
        const end = map(e16);
        const selComment = [textOf(child(sel, 'Description')), ...notesOf(sel)];
        for (const coding of children(sel, 'Coding')) {
          const comment = [...selComment, ...notesOf(coding)].filter(Boolean).join('\n\n');
          const ref = child(coding, 'CodeRef')?.getAttribute('targetGUID') ?? '';
          const codeId = codeMap.get(ref);
          const coderId = coderFor(coding.getAttribute('creatingUser') ?? sel.getAttribute('creatingUser'));
          if (codeId && end > start) add(d.id, codeId, start, end, comment, coderId);
        }
      }
    }
  }
  if (wholeDocument) warnings.push(tn("{0} Codierung eines ganzen Dokuments wurde nicht übernommen – QualiCode codiert Textstellen.", "{0} Codierungen ganzer Dokumente wurden nicht übernommen – QualiCode codiert Textstellen.", wholeDocument));
  if (emptyNotes) warnings.push(tn("{0} Notiz ohne lesbaren Text wurde übersprungen.", "{0} Notizen ohne lesbaren Text wurden übersprungen.", emptyNotes));
  if (skipped) warnings.push(tn("{0} Quelle ohne Text (z. B. PDF, Bild, Audio) wurde übersprungen.", "{0} Quellen ohne Text (z. B. PDF, Bild, Audio) wurden übersprungen.", skipped));
  // Quellen-Sets → Dokumentgruppen (ein Dokument gehört zur ersten Gruppe, in der es vorkommt)
  const setsEl = child(root, 'Sets');
  for (const set of setsEl ? children(setsEl, 'Set') : []) {
    const members = children(set, 'MemberSource')
      .map((m) => docByGuid.get(m.getAttribute('targetGUID') ?? ''))
      .filter((id): id is ID => !!id && !project.documents[id].groupId);
    if (!members.length) continue;
    const g = addDocumentGroup(project, set.getAttribute('name') || tr('Gruppe'));
    for (const id of members) project.documents[id].groupId = g.id;
  }
  const projDesc = textOf(child(root, 'Description'));
  if (projDesc) project.memo = projDesc;
  return { project: sanitizeProject(project), warnings };
}

function normalizeNewlines(text: string): { normalized: string; map: (i: number) => number } {
  if (!text.includes('\r')) return { normalized: text, map: (i) => i };
  const offsets = new Int32Array(text.length + 1);
  let out = '';
  let removed = 0;
  for (let i = 0; i < text.length; i++) {
    offsets[i] = i - removed;
    const c = text[i];
    if (c === '\r') {
      if (text[i + 1] === '\n') {
        removed++;
        continue;
      }
      out += '\n';
      continue;
    }
    out += c;
  }
  offsets[text.length] = text.length - removed;
  return { normalized: out, map: (i) => offsets[Math.max(0, Math.min(i, text.length))] };
}
