import type { ID, Project } from './types';

/**
 * Anonymisierung / Pseudonymisierung: Namen, Orte, Kontaktdaten usw. werden
 * in allen Dokumenten durch Pseudonyme ersetzt. Codierungen bleiben an der
 * richtigen Stelle (jede Ersetzung wird einzeln in die Positionen eingerechnet).
 */

export interface Replacement {
  find: string;
  replace: string;
  /** nur ganze Wörter (Standard) */
  wholeWord?: boolean;
  caseSensitive?: boolean;
  /** `find` ist ein regulärer Ausdruck */
  regex?: boolean;
}

export interface Hit {
  start: number;
  end: number;
  replace: string;
  rule: number;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function ruleRegex(r: Replacement): RegExp | null {
  if (!r.find.trim()) return null;
  let src = r.regex ? r.find : escapeRe(r.find.trim());
  if (r.wholeWord !== false) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
  try {
    return new RegExp(src, `gu${r.caseSensitive ? '' : 'i'}`);
  } catch {
    return null;
  }
}

/** Alle Fundstellen ohne Überlappung (früherer Beginn, dann längerer Treffer gewinnt). */
export function findHits(text: string, rules: Replacement[]): Hit[] {
  const all: Hit[] = [];
  rules.forEach((r, i) => {
    const re = ruleRegex(r);
    if (!re) return;
    for (const m of text.matchAll(re)) {
      if (!m[0]) continue;
      all.push({ start: m.index!, end: m.index! + m[0].length, replace: r.replace, rule: i });
    }
  });
  all.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Hit[] = [];
  let last = -1;
  for (const h of all) {
    if (h.start < last) continue;
    out.push(h);
    last = h.end;
  }
  return out;
}

export function applyHits(text: string, hits: Hit[]): string {
  let out = '';
  let pos = 0;
  for (const h of hits) {
    out += text.slice(pos, h.start) + h.replace;
    pos = h.end;
  }
  return out + text.slice(pos);
}

/**
 * Rechnet eine Position durch die Ersetzungen. Liegt sie innerhalb einer
 * ersetzten Stelle, rückt ein Segmentanfang an deren Beginn, ein Segmentende
 * an deren Ende – das Pseudonym gehört dann ganz zum Segment.
 */
export function mapPosition(pos: number, hits: Hit[], isEnd: boolean): number {
  let shift = 0;
  for (const h of hits) {
    if (h.end <= pos) {
      shift += h.replace.length - (h.end - h.start);
      continue;
    }
    if (h.start < pos) return h.start + shift + (isEnd ? h.replace.length : 0); // pos liegt in der ersetzten Stelle
    break;
  }
  return pos + shift;
}

export interface AnonymizeOptions {
  documentIds?: ID[];
  /** auch Dokumentnamen, Memos, Kommentare, Zusammenfassungen und Codedefinitionen */
  includeNotes?: boolean;
}

export interface AnonymizeResult {
  /** Ersetzungen je Regel */
  counts: number[];
  documents: number;
  /** durch die Ersetzung leer gewordene Segmente (sollte nicht vorkommen) */
  removedSegments: number;
}

/** Zählt die Fundstellen je Regel (Vorschau). */
export function countHits(project: Project, rules: Replacement[], opts: AnonymizeOptions = {}): { counts: number[]; documents: number } {
  const counts = rules.map(() => 0);
  let documents = 0;
  for (const d of Object.values(project.documents)) {
    if (opts.documentIds && !opts.documentIds.includes(d.id)) continue;
    const hits = findHits(d.text, rules);
    if (hits.length) documents++;
    for (const h of hits) counts[h.rule]++;
    if (opts.includeNotes) for (const t of [d.name, d.memo]) for (const h of findHits(t, rules)) counts[h.rule]++;
  }
  if (opts.includeNotes) for (const t of noteTexts(project)) for (const h of findHits(t, rules)) counts[h.rule]++;
  return { counts, documents };
}

function noteTexts(p: Project): string[] {
  return [
    p.memo,
    ...Object.values(p.segments).map((s) => s.comment),
    ...Object.values(p.summaries ?? {}).map((s) => s.text),
    ...Object.values(p.codes).flatMap((c) => [c.description, c.anchorExamples, c.codingRules, c.memo]),
  ];
}

/** Führt die Ersetzungen aus (für Immer-Drafts). */
export function anonymizeProject(p: Project, rules: Replacement[], opts: AnonymizeOptions = {}): AnonymizeResult {
  const counts = rules.map(() => 0);
  let documents = 0;
  let removedSegments = 0;
  const replaceIn = (t: string) => {
    const hits = findHits(t, rules);
    for (const h of hits) counts[h.rule]++;
    return hits.length ? applyHits(t, hits) : t;
  };
  for (const d of Object.values(p.documents)) {
    if (opts.documentIds && !opts.documentIds.includes(d.id)) continue;
    const hits = findHits(d.text, rules);
    if (hits.length) {
      documents++;
      for (const h of hits) counts[h.rule]++;
      for (const s of Object.values(p.segments)) {
        if (s.documentId !== d.id) continue;
        const start = mapPosition(s.start, hits, false);
        const end = mapPosition(s.end, hits, true);
        if (end <= start) {
          delete p.segments[s.id];
          removedSegments++;
        } else {
          if (start !== s.start) s.start = start;
          if (end !== s.end) s.end = end;
        }
      }
      d.text = applyHits(d.text, hits);
      d.updatedAt = new Date().toISOString();
    }
    if (opts.includeNotes) {
      d.name = replaceIn(d.name);
      d.memo = replaceIn(d.memo);
    }
  }
  if (opts.includeNotes) {
    p.memo = replaceIn(p.memo);
    for (const s of Object.values(p.segments)) s.comment = replaceIn(s.comment);
    for (const s of Object.values(p.summaries ?? {})) s.text = replaceIn(s.text);
    for (const c of Object.values(p.codes)) {
      c.description = replaceIn(c.description);
      c.anchorExamples = replaceIn(c.anchorExamples);
      c.codingRules = replaceIn(c.codingRules);
      c.memo = replaceIn(c.memo);
    }
  }
  return { counts, documents, removedSegments };
}

/* ------------------------------------------------------------------ */
/* Vorschläge                                                          */
/* ------------------------------------------------------------------ */

export interface Suggestion {
  text: string;
  kind: 'Person' | 'E-Mail' | 'Telefon' | 'Internetadresse' | 'Adresse' | 'Ort';
  count: number;
  /** vorgeschlagenes Pseudonym */
  replace: string;
}

const PATTERNS: { kind: Suggestion['kind']; re: RegExp }[] = [
  { kind: 'E-Mail', re: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g },
  { kind: 'Internetadresse', re: /\b(?:https?:\/\/|www\.)[^\s<>()]+[^\s<>().,;:!?]/g },
  { kind: 'Telefon', re: /(?<![\d/])(?:\+\d{2}[\s/-]?|0)\d{2,5}[\s/-]?\d{3,}(?:[\s-]?\d+)*(?![\d/])/g },
  { kind: 'Adresse', re: /\b[A-ZÄÖÜ][\wäöüß-]*(?:straße|strasse|str\.|weg|platz|allee|gasse|ring|damm)\s+\d+[a-z]?\b/gu },
  { kind: 'Ort', re: /\b\d{5}\s+[A-ZÄÖÜ][\wäöüß-]+(?:\s+[A-ZÄÖÜ][\wäöüß-]+)?/gu },
  {
    kind: 'Person',
    re: /\b(?:Herrn?|Frau|Dr\.|Prof\.|Kollegin|Kollege|Chefin|Chef)\s+((?:Dr\.\s+)?[A-ZÄÖÜ][\wäöüß-]+(?:\s+[A-ZÄÖÜ][\wäöüß-]+)?)/gu,
  },
];

/** Findet typische personenbezogene Angaben (ohne Gewähr – immer selbst prüfen). */
export function suggestReplacements(project: Project, existing: Replacement[] = []): Suggestion[] {
  const found = new Map<string, Suggestion>();
  const counters: Record<string, number> = {};
  const known = new Set(existing.map((r) => r.find.trim().toLowerCase()));
  for (const d of Object.values(project.documents)) {
    for (const { kind, re } of PATTERNS) {
      for (const m of d.text.matchAll(re)) {
        const text = (kind === 'Person' ? m[1] : m[0]).trim();
        if (text.length < 3 || known.has(text.toLowerCase())) continue;
        const cur = found.get(text);
        if (cur) cur.count++;
        else found.set(text, { text, kind, count: 1, replace: '' });
      }
    }
  }
  const list = [...found.values()].sort((a, b) => a.kind.localeCompare(b.kind) || b.count - a.count || a.text.localeCompare(b.text));
  for (const s of list) {
    counters[s.kind] = (counters[s.kind] ?? 0) + 1;
    const n = counters[s.kind];
    s.replace =
      s.kind === 'Person' ? `[Person ${String.fromCharCode(64 + ((n - 1) % 26) + 1)}${n > 26 ? Math.ceil(n / 26) : ''}]` : `[${s.kind}${n > 1 ? ` ${n}` : ''}]`;
  }
  return list;
}

/** Zuordnungsliste als CSV (getrennt vom Projekt aufbewahren!). */
export function mappingCsv(rules: Replacement[], counts?: number[]): string {
  const esc = (s: string) => (/[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const rows = [['Original', 'Pseudonym', 'Treffer', 'Regulärer Ausdruck'].join(';')];
  rules.forEach((r, i) => rows.push([esc(r.find), esc(r.replace), String(counts?.[i] ?? ''), r.regex ? 'ja' : ''].join(';')));
  return '﻿' + rows.join('\r\n');
}

/** Liest eine Zuordnungsliste (CSV mit ; , oder Tab) wieder ein. */
export function parseMappingCsv(text: string): Replacement[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ';' || ch === ',' || ch === '\t') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]);
  const body = rows.filter((r) => r.some((c) => c.trim()));
  if (body[0] && /original/i.test(body[0][0])) body.shift();
  return body.filter((r) => r[0]?.trim()).map((r) => ({ find: r[0].trim(), replace: r[1] ?? '', regex: /^ja$/i.test(r[3] ?? '') }));
}
