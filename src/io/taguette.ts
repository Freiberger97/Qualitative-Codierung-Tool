import type { Database, SqlJsStatic, SqlValue } from 'sql.js';
import type { ID, Project } from '../model/types';
import { createEmptyProject, addDocument, sanitizeProject, allDocumentsOrdered } from '../model/projectOps';
import { getAncestors, getChildren, preorder } from '../model/codeTree';
import { nextRootColor } from '../model/colors';
import { segmentAdder, trimRange } from '../model/segments';
import { nowIso, uid } from '../model/ids';
import { composeCodeDescription, splitCodeDescription } from '../model/codeText';
import { t as tr, tn } from '../i18n';

/**
 * Kompatibilität mit Taguette (https://www.taguette.org), Schema-Version
 * `db5e31a0233d` (Taguette 1.x). Taguette speichert:
 *  - Dokumente als HTML (`documents.contents`)
 *  - Markierungen (`highlights`) als UTF-8-Byte-Positionen im Textinhalt des
 *    HTML (ohne Tags, inkl. Leerraum-Textknoten)
 *  - Tags mit Pfad (`tags.path`); Hierarchie per Konvention über ein
 *    Trennzeichen, meist einen Punkt („Arbeit.Zeit“).
 */

export const TAGUETTE_SCHEMA_REVISION = 'db5e31a0233d';
const TAGUETTE_APPLICATION_ID = 0x54677474; // 'Tgtt'

/** Ersatzzeichen für das Trennzeichen innerhalb eines Codenamens (sieht aus wie ein Punkt). */
const DOT_SUBSTITUTE = '․';

/* ------------------------------------------------------------------ */
/* HTML ↔ Text mit Byte-Positionen                                     */
/* ------------------------------------------------------------------ */

function utf8Length(cp: number): number {
  return cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
}

/** UTF-8-Byte-Länge eines Strings. */
export function utf8ByteLength(s: string): number {
  let n = 0;
  for (const ch of s) n += utf8Length(ch.codePointAt(0)!);
  return n;
}

const BLOCK_TAGS = new Set([
  'P', 'DIV', 'LI', 'UL', 'OL', 'DL', 'DT', 'DD', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TR', 'TABLE', 'THEAD',
  'TBODY', 'TFOOT', 'BLOCKQUOTE', 'PRE', 'CAPTION', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'FIGURE', 'HR',
]);
const CELL_TAGS = new Set(['TD', 'TH']);
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'HEAD', 'TITLE']);

export interface HtmlText {
  text: string;
  /** Byte-Position im Taguette-Text → Zeichenposition in `text` (für Anfänge) */
  map: (bytePos: number) => number;
  /** Byte-Position → Zeichenposition für Bereichsenden (hinter dem vorherigen Zeichen) */
  mapEnd: (bytePos: number) => number;
  totalBytes: number;
}

/**
 * Wandelt Taguette-HTML in Klartext (ein Absatz pro Zeile) um und liefert eine
 * Abbildung der Taguette-Byte-Positionen auf Positionen im Klartext.
 */
export function taguetteHtmlToText(html: string): HtmlText {
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
  const out: string[] = [];
  let outLen = 0;
  const byteMap: number[] = [];
  const byteEnd: number[] = [];
  let pendingSpace = false;
  let inPre = 0;

  const last = () => (out.length ? out[out.length - 1] : '');
  const push = (s: string) => {
    out.push(s);
    outLen += s.length;
  };
  const lineBreak = () => {
    pendingSpace = false;
    if (outLen > 0 && last() !== '\n') push('\n');
  };

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const data = (node as Text).data;
      for (const ch of data) {
        const bytes = utf8Length(ch.codePointAt(0)!);
        let pos: number;
        if (inPre) {
          pos = outLen;
          push(ch === '\r' ? '' : ch);
        } else if (/\s/.test(ch)) {
          pos = outLen;
          if (outLen > 0 && last() !== '\n') pendingSpace = true;
        } else {
          if (pendingSpace) {
            push(' ');
            pendingSpace = false;
          }
          pos = outLen;
          push(ch);
        }
        for (let i = 0; i < bytes; i++) {
          byteMap.push(pos);
          byteEnd.push(outLen);
        }
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName;
    if (SKIP_TAGS.has(tag)) {
      // Taguette zählt auch deren Text mit – Positionen erhalten, Text aber nicht übernehmen
      const len = utf8ByteLength(el.textContent ?? '');
      for (let i = 0; i < len; i++) {
        byteMap.push(outLen);
        byteEnd.push(outLen);
      }
      return;
    }
    if (tag === 'BR') {
      lineBreak();
      return;
    }
    const block = BLOCK_TAGS.has(tag);
    const cell = CELL_TAGS.has(tag);
    if (block) lineBreak();
    if (cell && outLen > 0 && last() !== '\n') pendingSpace = true;
    if (tag === 'PRE') inPre++;
    el.childNodes.forEach(walk);
    if (tag === 'PRE') inPre--;
    if (block) lineBreak();
    if (cell) pendingSpace = true;
  };
  doc.body.childNodes.forEach(walk);

  let text = out.join('');
  // abschließende Zeilenumbrüche entfernen
  while (text.endsWith('\n')) text = text.slice(0, -1);
  const totalBytes = byteMap.length;
  const map = (bytePos: number) => {
    if (bytePos >= totalBytes) return text.length;
    if (bytePos <= 0) return 0;
    return Math.min(byteMap[bytePos], text.length);
  };
  const mapEnd = (bytePos: number) => {
    if (bytePos <= 0) return 0;
    if (bytePos > totalBytes) return text.length;
    return Math.min(byteEnd[bytePos - 1], text.length);
  };
  return { text, map, mapEnd, totalBytes };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Klartext → Taguette-HTML. Der Textinhalt des HTML ist identisch mit dem Klartext. */
export function textToTaguetteHtml(text: string): string {
  return text
    .split('\n')
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('\n');
}

/** HTML-Ausschnitt für `highlights.snippet`. */
function snippetHtml(text: string): string {
  return text
    .split('\n')
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');
}

/* ------------------------------------------------------------------ */
/* Import                                                              */
/* ------------------------------------------------------------------ */

export interface TaguetteProjectInfo {
  id: number;
  name: string;
  documents: number;
  tags: number;
  highlights: number;
}

function openDb(SQL: SqlJsStatic, bytes: Uint8Array): Database {
  let db: Database;
  try {
    db = new SQL.Database(bytes);
    db.exec('PRAGMA trusted_schema=OFF');
  } catch {
    throw new Error(tr("Die Datei ist keine gültige SQLite-Datenbank."));
  }
  const tables = new Set(
    (db.exec("SELECT name FROM sqlite_master WHERE type='table'")[0]?.values ?? []).map((r) => String(r[0])),
  );
  for (const t of ['projects', 'documents', 'tags', 'highlights', 'highlight_tags']) {
    if (!tables.has(t)) {
      db.close();
      throw new Error(tr("Dies ist keine Taguette-Projektdatei (Tabelle „{0}“ fehlt).", [t]));
    }
  }
  return db;
}

function rows(db: Database, sql: string, params: SqlValue[] = []): Record<string, SqlValue>[] {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const out: Record<string, SqlValue>[] = [];
  while (stmt.step()) out.push(stmt.getAsObject());
  stmt.free();
  return out;
}

/** Listet die Projekte einer Taguette-Datenbank (eine exportierte Datei enthält meist genau eines). */
export function listTaguetteProjects(SQL: SqlJsStatic, bytes: Uint8Array): TaguetteProjectInfo[] {
  const db = openDb(SQL, bytes);
  try {
    return rows(
      db,
      `SELECT p.id AS id, p.name AS name,
        (SELECT COUNT(*) FROM documents d WHERE d.project_id = p.id) AS documents,
        (SELECT COUNT(*) FROM tags t WHERE t.project_id = p.id) AS tags,
        (SELECT COUNT(*) FROM highlights h JOIN documents d ON d.id = h.document_id WHERE d.project_id = p.id) AS highlights
       FROM projects p ORDER BY p.id`,
    ).map((r) => ({
      id: Number(r.id),
      name: String(r.name ?? ''),
      documents: Number(r.documents),
      tags: Number(r.tags),
      highlights: Number(r.highlights),
    }));
  } finally {
    db.close();
  }
}

export interface TaguetteImportOptions {
  /** Projekt in der Datei (Standard: erstes) */
  projectId?: number;
  /** Trennzeichen für Tag-Hierarchien, null = keine Hierarchie */
  separator?: string | null;
}

function parseDate(v: SqlValue): string {
  if (typeof v !== 'string' || !v) return nowIso();
  const d = new Date(v.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? nowIso() : d.toISOString();
}

export function importTaguette(
  SQL: SqlJsStatic,
  bytes: Uint8Array,
  options: TaguetteImportOptions = {},
): { project: Project; warnings: string[] } {
  const db = openDb(SQL, bytes);
  const warnings: string[] = [];
  try {
    const separator = options.separator === undefined ? '.' : options.separator;
    const projects = rows(db, 'SELECT id, name, description, created FROM projects ORDER BY id');
    if (!projects.length) throw new Error(tr("Die Taguette-Datei enthält kein Projekt."));
    const src = options.projectId !== undefined ? projects.find((p) => Number(p.id) === options.projectId) : projects[0];
    if (!src) throw new Error(tr("Projekt nicht gefunden."));
    const pid = Number(src.id);

    const project = createEmptyProject(String(src.name || tr('Taguette-Projekt')));
    project.memo = String(src.description ?? '');
    project.createdAt = parseDate(src.created);

    /* ---- Tags → Codes ---- */
    // Taguette kennt keine Reihenfolge – die Anlage-Reihenfolge (ID) kommt ihr am nächsten
    const tagRows = rows(db, 'SELECT id, path, description FROM tags WHERE project_id = ? ORDER BY id', [pid]);
    const tagToCode = new Map<number, ID>();
    const pathToCode = new Map<string, ID>();
    const t = nowIso();
    const ensurePath = (parts: string[]): ID => {
      let parentId: ID | null = null;
      let key = '';
      for (const part of parts) {
        key = key ? `${key}\u0000${part}` : part;
        let id = pathToCode.get(key);
        if (!id) {
          id = uid();
          const color: string = parentId
            ? project.codes[parentId].color
            : nextRootColor(getChildren(project.codes, null).map((c) => c.color));
          project.codes[id] = {
            id,
            name: part,
            parentId,
            order: getChildren(project.codes, parentId).length,
            color,
            description: '',
            anchorExamples: '',
            codingRules: '',
            memo: '',
            createdAt: t,
            updatedAt: t,
          };
          pathToCode.set(key, id);
        }
        parentId = id;
      }
      return parentId!;
    };
    for (const r of tagRows) {
      const path = String(r.path ?? '').trim() || 'Tag';
      const parts = (separator ? path.split(separator) : [path])
        .map((p) => p.trim().split(DOT_SUBSTITUTE).join('.'))
        .filter(Boolean);
      const id = ensurePath(parts.length ? parts : [path]);
      let desc = String(r.description ?? '');
      // Von QualiCode exportierte Memos wieder abtrennen
      const memoIdx = desc.startsWith('Memo:\n') ? 0 : desc.indexOf('\n\nMemo:\n');
      if (memoIdx >= 0) {
        project.codes[id].memo = desc.slice(memoIdx).replace(/^\s*Memo:\n/, '').trim();
        desc = desc.slice(0, memoIdx);
      }
      if (desc.trim()) Object.assign(project.codes[id], splitCodeDescription(desc));
      tagToCode.set(Number(r.id), id);
    }

    /* ---- Dokumente ---- */
    const docRows = rows(db, 'SELECT id, name, description, filename, created, contents FROM documents WHERE project_id = ? ORDER BY id', [pid]);
    const docMap = new Map<number, { id: ID; html: HtmlText }>();
    for (const r of docRows) {
      const html = taguetteHtmlToText(String(r.contents ?? ''));
      const d = addDocument(project, String(r.name || r.filename || tr('Dokument')), html.text);
      // addDocument normalisiert nur \r\n; der Text enthält keine \r
      d.memo = String(r.description ?? '');
      d.createdAt = d.updatedAt = parseDate(r.created);
      docMap.set(Number(r.id), { id: d.id, html });
    }

    /* ---- Markierungen ---- */
    const hlRows = rows(
      db,
      `SELECT h.id AS id, h.document_id AS document_id, h.start_offset AS s, h.end_offset AS e
       FROM highlights h JOIN documents d ON d.id = h.document_id WHERE d.project_id = ? ORDER BY h.id`,
      [pid],
    );
    const hlTags = new Map<number, number[]>();
    for (const r of rows(
      db,
      `SELECT ht.highlight_id AS h, ht.tag_id AS t FROM highlight_tags ht
       JOIN highlights h ON h.id = ht.highlight_id JOIN documents d ON d.id = h.document_id WHERE d.project_id = ?`,
      [pid],
    )) {
      const arr = hlTags.get(Number(r.h)) ?? [];
      arr.push(Number(r.t));
      hlTags.set(Number(r.h), arr);
    }
    let untagged = 0;
    let skipped = 0;
    const add = segmentAdder(project.segments);
    for (const r of hlRows) {
      const doc = docMap.get(Number(r.document_id));
      if (!doc) continue;
      const text = project.documents[doc.id].text;
      const [s, e] = trimRange(text, doc.html.map(Number(r.s)), doc.html.mapEnd(Number(r.e)));
      if (e <= s) {
        skipped++;
        continue;
      }
      let codes = (hlTags.get(Number(r.id)) ?? []).map((tid) => tagToCode.get(tid)).filter(Boolean) as ID[];
      if (!codes.length) {
        codes = [ensurePath([tr('(ohne Tag)')])];
        untagged++;
      }
      for (const c of codes) add(doc.id, c, s, e);
    }
    if (untagged) warnings.push(tn("{0} Markierung ohne Tag wurde dem Code „(ohne Tag)“ zugeordnet.", "{0} Markierungen ohne Tag wurden dem Code „(ohne Tag)“ zugeordnet.", untagged));
    if (skipped) warnings.push(tn("{0} leere Markierung wurde übersprungen.", "{0} leere Markierungen wurden übersprungen.", skipped));
    if (projects.length > 1 && options.projectId === undefined)
      warnings.push(tr("Die Datei enthält {0} Projekte; importiert wurde „{1}“.", [projects.length, project.name]));
    return { project: sanitizeProject(project), warnings };
  } finally {
    db.close();
  }
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

/** Schema exakt wie von Taguette 1.5 (SQLAlchemy `create_all`) erzeugt. */
const SCHEMA = `
CREATE TABLE users (
	login VARCHAR(30) NOT NULL,
	created DATETIME NOT NULL,
	hashed_password VARCHAR(192),
	disabled BOOLEAN NOT NULL,
	password_set_date DATETIME,
	language VARCHAR(10),
	email VARCHAR(256),
	email_sent DATETIME,
	CONSTRAINT pk_users PRIMARY KEY (login)
);
CREATE UNIQUE INDEX ix_users_email ON users (email);
CREATE TABLE projects (
	id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
	name VARCHAR(200) NOT NULL,
	description TEXT NOT NULL,
	created DATETIME NOT NULL
);
CREATE TABLE project_members (
	project_id INTEGER NOT NULL,
	user_login VARCHAR(30) NOT NULL,
	privileges VARCHAR(11) NOT NULL,
	CONSTRAINT pk_project_members PRIMARY KEY (project_id, user_login),
	CONSTRAINT fk_project_members_project_id_projects FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE,
	CONSTRAINT fk_project_members_user_login_users FOREIGN KEY(user_login) REFERENCES users (login) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX ix_project_members_project_id ON project_members (project_id);
CREATE INDEX ix_project_members_user_login ON project_members (user_login);
CREATE TABLE documents (
	id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
	name VARCHAR(200) NOT NULL,
	description TEXT NOT NULL,
	filename VARCHAR(200) NOT NULL,
	created DATETIME NOT NULL,
	project_id INTEGER NOT NULL,
	text_direction VARCHAR(13) NOT NULL,
	contents TEXT NOT NULL,
	CONSTRAINT fk_documents_project_id_projects FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE
);
CREATE INDEX ix_documents_project_id ON documents (project_id);
CREATE TABLE commands (
	id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
	date DATETIME NOT NULL,
	user_login VARCHAR(30) NOT NULL,
	project_id INTEGER NOT NULL,
	document_id INTEGER,
	payload TEXT NOT NULL,
	CONSTRAINT fk_commands_user_login_users FOREIGN KEY(user_login) REFERENCES users (login) ON UPDATE CASCADE,
	CONSTRAINT fk_commands_project_id_projects FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE
);
CREATE INDEX ix_commands_document_id ON commands (document_id);
CREATE INDEX idx_project_id ON commands (project_id, id);
CREATE INDEX idx_project_document ON commands (project_id, document_id);
CREATE INDEX ix_commands_user_login ON commands (user_login);
CREATE INDEX ix_commands_project_id ON commands (project_id);
CREATE INDEX ix_commands_date ON commands (date);
CREATE TABLE tags (
	id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
	project_id INTEGER NOT NULL,
	path VARCHAR(200) NOT NULL,
	description TEXT NOT NULL,
	CONSTRAINT uq_tags_project_id UNIQUE (project_id, path),
	CONSTRAINT fk_tags_project_id_projects FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE
);
CREATE INDEX ix_tags_project_id ON tags (project_id);
CREATE INDEX ix_tags_path ON tags (path);
CREATE TABLE highlights (
	id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
	document_id INTEGER NOT NULL,
	start_offset INTEGER NOT NULL,
	end_offset INTEGER NOT NULL,
	snippet TEXT NOT NULL,
	CONSTRAINT fk_highlights_document_id_documents FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE CASCADE
);
CREATE INDEX ix_highlights_document_id ON highlights (document_id);
CREATE TABLE highlight_tags (
	highlight_id INTEGER NOT NULL,
	tag_id INTEGER NOT NULL,
	CONSTRAINT pk_highlight_tags PRIMARY KEY (highlight_id, tag_id),
	CONSTRAINT fk_highlight_tags_highlight_id_highlights FOREIGN KEY(highlight_id) REFERENCES highlights (id) ON DELETE CASCADE,
	CONSTRAINT fk_highlight_tags_tag_id_tags FOREIGN KEY(tag_id) REFERENCES tags (id) ON DELETE CASCADE
);
CREATE INDEX ix_highlight_tags_highlight_id ON highlight_tags (highlight_id);
CREATE INDEX ix_highlight_tags_tag_id ON highlight_tags (tag_id);
CREATE TABLE alembic_version (
	version_num VARCHAR(32) NOT NULL,
	CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num)
);
`;

/** Datumsformat von SQLAlchemy für SQLite: "YYYY-MM-DD HH:MM:SS.ffffff" (UTC). */
function sqlDate(iso: string): string {
  const d = new Date(iso);
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  return valid.toISOString().replace('T', ' ').replace('Z', '').replace(/\.(\d{3})$/, '.$1000');
}

function clip(s: string, max: number): string {
  return Array.from(s).length > max ? Array.from(s).slice(0, max - 1).join('') + '…' : s;
}

export interface TaguetteExportResult {
  bytes: Uint8Array;
  /** Informationen, die Taguette nicht abbilden kann */
  lost: string[];
}

/**
 * Exportiert ein Projekt als Taguette-Datenbank, die sich in Taguette über
 * „Projekt importieren“ öffnen lässt.
 */
export function exportTaguette(SQL: SqlJsStatic, project: Project, separator = '.'): TaguetteExportResult {
  const db = new SQL.Database();
  const lost = new Set<string>();
  try {
    db.exec('PRAGMA auto_vacuum=1;');
    db.exec(SCHEMA);
    db.exec(`PRAGMA application_id=${TAGUETTE_APPLICATION_ID};`);
    db.run('INSERT INTO alembic_version (version_num) VALUES (?)', [TAGUETTE_SCHEMA_REVISION]);
    const now = sqlDate(nowIso());
    db.run('INSERT INTO users (login, created, disabled) VALUES (?, ?, 0)', ['admin', now]);
    db.run('INSERT INTO projects (id, name, description, created) VALUES (1, ?, ?, ?)', [
      clip(project.name.trim() || 'Projekt', 50),
      project.memo,
      sqlDate(project.createdAt),
    ]);
    db.run("INSERT INTO project_members (project_id, user_login, privileges) VALUES (1, 'admin', 'ADMIN')");

    /* ---- Codes → Tags ---- */
    const tagIds = new Map<ID, number>();
    const usedPaths = new Set<string>();
    let tagId = 0;
    for (const r of preorder(project.codes)) {
      const names = [...getAncestors(project.codes, r.code.id), r.code].map((c) =>
        (separator ? c.name.split(separator).join(DOT_SUBSTITUTE) : c.name).trim() || 'Code',
      );
      let path = clip(names.join(separator || ' '), 200);
      let n = 2;
      while (usedPaths.has(path.toLowerCase())) path = clip(`${names.join(separator || ' ')} (${n++})`, 200);
      usedPaths.add(path.toLowerCase());
      const description = [composeCodeDescription(r.code), r.code.memo.trim() ? `Memo:\n${r.code.memo.trim()}` : '']
        .filter(Boolean)
        .join('\n\n');
      tagIds.set(r.code.id, ++tagId);
      db.run('INSERT INTO tags (id, project_id, path, description) VALUES (?, 1, ?, ?)', [tagId, path, description]);
    }
    if (Object.values(project.codes).some((c) => c.color)) lost.add(tr("Codefarben"));

    /* ---- Dokumente & Markierungen ---- */
    let docId = 0;
    let hlId = 0;
    for (const d of allDocumentsOrdered(project)) {
      docId++;
      const name = clip(d.name.trim() || `Dokument ${docId}`, 50);
      const filename = clip(`${name.replace(/[\\/:*?"<>|\u0000]+/g, '_')}.txt`, 100);
      db.run(
        `INSERT INTO documents (id, name, description, filename, created, project_id, text_direction, contents)
         VALUES (?, ?, ?, ?, ?, 1, 'LEFT_TO_RIGHT', ?)`,
        [docId, name, d.memo, filename, sqlDate(d.createdAt), textToTaguetteHtml(d.text)],
      );
      if (Object.values(d.variables).some((v) => v)) lost.add(tr("Dokumentvariablen"));
      if (d.groupId) lost.add(tr("Dokumentgruppen"));

      // Segmente mit identischem Bereich werden zu einer Markierung mit mehreren Tags
      const groups = new Map<string, { start: number; end: number; codes: Set<ID> }>();
      for (const s of Object.values(project.segments)) {
        if (s.documentId !== d.id || !tagIds.has(s.codeId)) continue;
        if (s.comment.trim()) lost.add(tr("Segment-Kommentare"));
        const key = `${s.start}:${s.end}`;
        const g = groups.get(key) ?? { start: s.start, end: s.end, codes: new Set<ID>() };
        g.codes.add(s.codeId);
        groups.set(key, g);
      }
      const sorted = Array.from(groups.values()).sort((a, b) => a.start - b.start || a.end - b.end);
      for (const g of sorted) {
        const start = utf8ByteLength(d.text.slice(0, g.start));
        const end = start + utf8ByteLength(d.text.slice(g.start, g.end));
        hlId++;
        db.run('INSERT INTO highlights (id, document_id, start_offset, end_offset, snippet) VALUES (?, ?, ?, ?, ?)', [
          hlId,
          docId,
          start,
          end,
          snippetHtml(d.text.slice(g.start, g.end)),
        ]);
        for (const c of g.codes) db.run('INSERT INTO highlight_tags (highlight_id, tag_id) VALUES (?, ?)', [hlId, tagIds.get(c)!]);
      }
    }
    if (project.documentGroups && Object.keys(project.documentGroups).length) lost.add(tr("Dokumentgruppen"));
    if (new Set(Object.values(project.segments).map((x) => x.coderId ?? '')).size > 1) lost.add(tr("Zuordnung zu codierenden Personen"));
    if (Object.values(project.segments).some((x) => x.weight !== undefined)) lost.add(tr("Gewichtungen"));
    if (Object.keys(project.summaries ?? {}).length) lost.add(tr("Fallzusammenfassungen (Themenmatrix)"));
    return { bytes: db.export(), lost: Array.from(lost) };
  } finally {
    db.close();
  }
}
