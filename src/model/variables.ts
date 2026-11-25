import type { ID, Project } from './types';
import { allDocumentsOrdered } from './projectOps';
import { nowIso } from './ids';
import { fold } from './palette';

/**
 * Dokumentvariablen (Fallmerkmale wie Alter, Geschlecht, Gruppe) als Tabelle:
 * Zeilen = Dokumente, Spalten = Variablen. Import aus einer Tabellenkalkulation.
 */

/** Tabelle für den Export: Kopfzeile, dann je Dokument eine Zeile */
export function variablesRows(project: Project, documentLabel: string): string[][] {
  return [[documentLabel, ...project.variableNames], ...allDocumentsOrdered(project).map((d) => [d.name, ...project.variableNames.map((v) => d.variables[v] ?? '')])];
}

export interface VariableImportPlan {
  /** je zugeordnetem Dokument die Werte, die sich ändern */
  updates: { documentId: ID; values: Record<string, string> }[];
  /** Variablen aus der Kopfzeile, die es im Projekt noch nicht gibt */
  newVariables: string[];
  /** Namen aus der ersten Spalte, zu denen kein Dokument gefunden wurde */
  unmatched: string[];
  /** Zahl der Dokumente, die in der Datei vorkommen */
  matchedDocuments: number;
  /** Zahl der Werte, die gesetzt oder geändert werden */
  changes: number;
}

const key = (s: string) =>
  fold(s)
    .replace(/\.(docx?|pdf|rtf|txt|md|html?|vtt|srt|mp3|mp4|m4a|wav)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Import planen: erste Zeile = Kopf (erste Spalte: Dokumentname, weitere Spalten:
 * Variablen), jede weitere Zeile ein Dokument. Dokumente werden am Namen erkannt
 * (ohne Groß-/Kleinschreibung, Umlaute und Dateiendung). Leere Zellen ändern nichts.
 */
export function planVariableImport(project: Project, rows: string[][]): VariableImportPlan {
  const plan: VariableImportPlan = { updates: [], newVariables: [], unmatched: [], matchedDocuments: 0, changes: 0 };
  if (rows.length < 2) return plan;
  const names = rows[0].slice(1).map((h) => h.trim());
  const cols = names.map((n, i) => ({ name: n, col: i + 1 })).filter((c) => c.name);
  // Variablen ohne Rücksicht auf Groß-/Kleinschreibung den vorhandenen zuordnen
  const existing = new Map(project.variableNames.map((v) => [fold(v), v]));
  for (const c of cols) {
    const hit = existing.get(fold(c.name));
    if (hit) c.name = hit;
    else if (!plan.newVariables.some((v) => fold(v) === fold(c.name))) plan.newVariables.push(c.name);
    else c.name = plan.newVariables.find((v) => fold(v) === fold(c.name))!;
  }
  const byName = new Map<string, ID[]>();
  for (const d of Object.values(project.documents)) {
    const k = key(d.name);
    byName.set(k, [...(byName.get(k) ?? []), d.id]);
  }
  const seen = new Set<ID>();
  for (const row of rows.slice(1)) {
    const label = (row[0] ?? '').trim();
    if (!label) continue;
    const ids = byName.get(key(label));
    if (!ids) {
      plan.unmatched.push(label);
      continue;
    }
    for (const id of ids) {
      seen.add(id);
      const doc = project.documents[id];
      const values: Record<string, string> = {};
      for (const c of cols) {
        const v = (row[c.col] ?? '').trim();
        if (v && (doc.variables[c.name] ?? '') !== v) values[c.name] = v;
      }
      const n = Object.keys(values).length;
      if (n) {
        plan.updates.push({ documentId: id, values });
        plan.changes += n;
      }
    }
  }
  plan.matchedDocuments = seen.size;
  return plan;
}

/** Plan anwenden – für Immer-Drafts. */
export function applyVariableImport(project: Project, plan: VariableImportPlan): void {
  for (const v of plan.newVariables) if (!project.variableNames.includes(v)) project.variableNames.push(v);
  for (const u of plan.updates) {
    const d = project.documents[u.documentId];
    if (!d) continue;
    d.variables = { ...d.variables, ...u.values };
    d.updatedAt = nowIso();
  }
}

/**
 * Eingefügte Zellen (z. B. eine aus Excel kopierte Spalte) ab einer Zelle der
 * Tabelle eintragen. Gibt die Änderungen zurück; Zellen außerhalb der Tabelle entfallen.
 */
export function planPaste(documentIds: ID[], variableNames: string[], startRow: number, startCol: number, block: string[][]): { documentId: ID; name: string; value: string }[] {
  const out: { documentId: ID; name: string; value: string }[] = [];
  block.forEach((cells, r) => {
    const documentId = documentIds[startRow + r];
    if (!documentId) return;
    cells.forEach((value, c) => {
      const name = variableNames[startCol + c];
      if (name !== undefined) out.push({ documentId, name, value: value.trim() });
    });
  });
  return out;
}

/** Variable umbenennen (Werte aller Dokumente wandern mit) – für Immer-Drafts. false: Name vergeben oder leer. */
export function renameVariable(project: Project, from: string, to: string): boolean {
  const name = to.trim();
  if (!name || name === from || project.variableNames.includes(name) || !project.variableNames.includes(from)) return false;
  project.variableNames = project.variableNames.map((v) => (v === from ? name : v));
  for (const d of Object.values(project.documents)) {
    if (!(from in d.variables)) continue;
    const { [from]: value, ...rest } = d.variables;
    d.variables = { ...rest, [name]: value };
  }
  return true;
}
