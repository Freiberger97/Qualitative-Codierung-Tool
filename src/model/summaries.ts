import type { CaseSummary, ID, Project, Segment } from './types';
import { getDescendantIds, buildIndex } from './codeTree';
import { nowIso } from './ids';

/**
 * Themenmatrix (Kuckartz): Fälle (Dokumente) × Kategorien. Jede Zelle hält die
 * codierten Segmente und eine fallbezogene thematische Zusammenfassung.
 */

export const CASE_COLUMN = '*';

export const summaryKey = (documentId: ID, codeId: ID | null) => `${documentId}|${codeId ?? CASE_COLUMN}`;

export function getSummary(project: Project, documentId: ID, codeId: ID | null): string {
  return project.summaries?.[summaryKey(documentId, codeId)]?.text ?? '';
}

/** Setzt (oder entfernt bei leerem Text) eine Zusammenfassung – für Immer-Drafts. */
export function setSummary(project: Project, documentId: ID, codeId: ID | null, text: string): void {
  project.summaries ??= {};
  const id = summaryKey(documentId, codeId);
  if (!text.trim()) {
    delete project.summaries[id];
    return;
  }
  const cur = project.summaries[id];
  if (cur) {
    if (cur.text === text) return;
    cur.text = text;
    cur.updatedAt = nowIso();
  } else project.summaries[id] = { id, documentId, codeId, text, updatedAt: nowIso() } satisfies CaseSummary;
}

/** Zusammenfassungen eines Codes beim Zusammenführen an den Zielcode anhängen. */
export function moveSummaries(project: Project, fromCodeId: ID, toCodeId: ID, label: string): void {
  for (const s of Object.values(project.summaries ?? {})) {
    if (s.codeId !== fromCodeId) continue;
    const existing = getSummary(project, s.documentId, toCodeId);
    setSummary(project, s.documentId, toCodeId, existing.trim() ? `${existing}\n\n[${label}] ${s.text}` : s.text);
    delete project.summaries[s.id];
  }
}

/** Entfernt Zusammenfassungen gelöschter Codes oder Dokumente. */
export function pruneSummaries(project: Project): void {
  for (const s of Object.values(project.summaries ?? {})) {
    if (!project.documents[s.documentId] || (s.codeId && !project.codes[s.codeId]) || !s.text.trim()) delete project.summaries[s.id];
  }
}

export interface MatrixCell {
  segments: Segment[];
  summary: string;
}

/**
 * Segmente je Fall und Kategorie. Mit `includeSubcodes` zählen Codierungen mit
 * Subcodes zur Kategorie (wie bei der kategorienbasierten Auswertung üblich).
 */
export function thematicCells(
  project: Project,
  documentIds: ID[],
  codeIds: ID[],
  includeSubcodes: boolean,
): Map<string, MatrixCell> {
  const idx = buildIndex(project.codes);
  const columnOf = new Map<ID, ID[]>();
  for (const c of codeIds) {
    const members = includeSubcodes ? [c, ...getDescendantIds(project.codes, c, idx)] : [c];
    for (const m of members) {
      const arr = columnOf.get(m) ?? [];
      arr.push(c);
      columnOf.set(m, arr);
    }
  }
  const docs = new Set(documentIds);
  const cells = new Map<string, MatrixCell>();
  for (const d of documentIds) {
    for (const c of codeIds) cells.set(summaryKey(d, c), { segments: [], summary: getSummary(project, d, c) });
    cells.set(summaryKey(d, null), { segments: [], summary: getSummary(project, d, null) });
  }
  for (const s of Object.values(project.segments)) {
    if (!docs.has(s.documentId)) continue;
    for (const col of columnOf.get(s.codeId) ?? []) cells.get(summaryKey(s.documentId, col))!.segments.push(s);
  }
  for (const cell of cells.values()) cell.segments.sort((a, b) => a.start - b.start || a.end - b.end);
  return cells;
}
