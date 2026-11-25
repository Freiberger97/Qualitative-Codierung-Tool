import type { Code, ID, Project, Segment } from './types';
import { adjustSegmentsForEdit, normalizeSegments } from './segments';
import { sanitizeProject } from './projectOps';
import { t } from '../i18n';

/**
 * Drei-Wege-Zusammenführung zweier Projektstände (lokal / entfernt) auf Basis
 * des gemeinsamen Ausgangsstands (letzte Synchronisation).
 *
 * Gearbeitet wird auf Ebene einzelner Objekte (Codes, Dokumente, Gruppen,
 * Segmente) und – bei beidseitiger Änderung desselben Objekts – auf Ebene
 * einzelner Felder. Grundsatz: Es geht keine Codierarbeit verloren.
 *  - Nur eine Seite hat geändert → diese Änderung gilt.
 *  - Beide Seiten ändern unterschiedliche Felder → beide Änderungen gelten.
 *  - Beide ändern dasselbe Feld → die zuletzt geänderte Version (updatedAt)
 *    gilt, bei Gleichstand die lokale; der Konflikt wird gemeldet.
 *  - Gelöscht vs. geändert → die geänderte Version bleibt erhalten.
 *  - Codes, die auf einer Seite gelöscht wurden, auf der anderen aber neu
 *    verwendet werden, bleiben erhalten.
 */

export interface MergeConflict {
  kind: 'code' | 'document' | 'group' | 'segment' | 'project' | 'coder' | 'summary' | 'log' | 'change' | 'progress';
  id?: ID;
  label: string;
  message: string;
}

export interface MergeResult {
  merged: Project;
  conflicts: MergeConflict[];
  /** Anzahl der von der Gegenseite übernommenen Änderungen (grob) */
  remoteChanges: number;
  localChanges: number;
}

type Entity = object;

function stableEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a === null || b === null) return false;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((x, i) => stableEqual(x, bb[i]));
  }
  const ka = Object.keys(a as object).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b as object).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => stableEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Für die Änderungserkennung irrelevante Felder */
const VOLATILE = new Set(['updatedAt']);

function contentEqual(a: Entity | undefined, b: Entity | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (VOLATILE.has(k)) continue;
    if (!stableEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  }
  return true;
}

function newer(l: Entity, r: Entity): 'local' | 'remote' {
  const lu = (l as { updatedAt?: string }).updatedAt ?? '';
  const ru = (r as { updatedAt?: string }).updatedAt ?? '';
  return ru > lu ? 'remote' : 'local';
}

type Origin = 'local' | 'remote' | 'both';

interface CollectionResult<T> {
  items: Record<ID, T>;
  origin: Map<ID, Origin>;
  remoteChanges: number;
  localChanges: number;
}

function mergeCollection<T extends Entity & { id: ID }>(
  kind: MergeConflict['kind'],
  base: Record<ID, T>,
  local: Record<ID, T>,
  remote: Record<ID, T>,
  label: (e: T) => string,
  conflicts: MergeConflict[],
): CollectionResult<T> {
  const items: Record<ID, T> = {};
  const origin = new Map<ID, Origin>();
  let remoteChanges = 0;
  let localChanges = 0;
  const ids = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
  for (const id of ids) {
    const b = base[id];
    const l = local[id];
    const r = remote[id];
    if (contentEqual(l, r)) {
      if (l) {
        items[id] = l;
        origin.set(id, 'both');
      }
      continue;
    }
    if (contentEqual(l, b)) {
      // nur entfernt geändert (oder gelöscht / neu)
      remoteChanges++;
      if (r) {
        items[id] = r;
        origin.set(id, 'remote');
      }
      continue;
    }
    if (contentEqual(r, b)) {
      localChanges++;
      if (l) {
        items[id] = l;
        origin.set(id, 'local');
      }
      continue;
    }
    // beide Seiten haben geändert
    localChanges++;
    remoteChanges++;
    if (!l || !r) {
      const kept = (l ?? r)!;
      items[id] = kept;
      origin.set(id, l ? 'local' : 'remote');
      conflicts.push({
        kind,
        id,
        label: label(kept),
        message: l
          ? t("wurde in der gemeinsamen Version gelöscht, hier aber geändert – bleibt erhalten")
          : t("wurde hier gelöscht, in der gemeinsamen Version aber geändert – bleibt erhalten"),
      });
      continue;
    }
    // Feldweise zusammenführen
    const winner = newer(l, r);
    const out: Record<string, unknown> = {};
    const fields = new Set([...Object.keys(l), ...Object.keys(r)]);
    const clashing: string[] = [];
    for (const f of fields) {
      const lv = (l as Record<string, unknown>)[f];
      const rv = (r as Record<string, unknown>)[f];
      const bv = b ? (b as Record<string, unknown>)[f] : undefined;
      if (stableEqual(lv, rv)) out[f] = lv;
      else if (b && stableEqual(lv, bv)) out[f] = rv;
      else if (b && stableEqual(rv, bv)) out[f] = lv;
      else {
        out[f] = winner === 'local' ? lv : rv;
        if (!VOLATILE.has(f)) clashing.push(f);
      }
    }
    items[id] = out as T;
    origin.set(id, 'both');
    if (clashing.length)
      conflicts.push({
        kind,
        id,
        label: label(l),
        message: t("{0} auf beiden Seiten geändert – {1} (neuere) Fassung übernommen", [clashing.map(fieldLabel).join(', '), winner === 'local' ? 'lokale' : 'entfernte']),
      });
  }
  return { items, origin, remoteChanges, localChanges };
}

const FIELD_LABELS: Record<string, string> = {
  name: t("Name"),
  description: t("Definition"),
  anchorExamples: t("Ankerbeispiele"),
  codingRules: t("Kodierregeln"),
  memo: t("Memo"),
  color: t("Farbe"),
  parentId: t("Position"),
  order: t("Reihenfolge"),
  text: t("Text"),
  comment: t("Kommentar"),
  start: t("Grenzen"),
  end: t("Grenzen"),
  codeId: t("Code"),
  groupId: t("Gruppe"),
  variables: t("Variablen"),
  weight: t("Gewicht"),
  paraphrase: t("Paraphrase"),
  generalization: t("Generalisierung"),
  reduction: t("Reduktion"),
  date: t("Datum"),
  category: t("Kategorie"),
};

function fieldLabel(f: string): string {
  return FIELD_LABELS[f] ?? f;
}

function mergeScalar<T>(field: string, b: T, l: T, r: T, conflicts: MergeConflict[], preferLocal = true): T {
  if (stableEqual(l, r)) return l;
  if (stableEqual(l, b)) return r;
  if (stableEqual(r, b)) return l;
  conflicts.push({ kind: 'project', label: t("Projekt"), message: t("{0} auf beiden Seiten geändert – {1} Fassung übernommen", [field, preferLocal ? 'lokale' : 'entfernte']) });
  return preferLocal ? l : r;
}

/**
 * Verschlüsselung: Die geänderte Seite gewinnt. Haben beide geändert, gilt
 * die eingeschaltete bzw. zuletzt gesetzte Verschlüsselung (sicherer Fall).
 */
function mergeEncryption(
  b: Project['encryption'],
  l: Project['encryption'],
  r: Project['encryption'],
  conflicts: MergeConflict[],
): Project['encryption'] {
  if (stableEqual(l, r)) return l;
  if (stableEqual(l, b)) return r;
  if (stableEqual(r, b)) return l;
  const pick = !l ? r : !r ? l : (l.since ?? '') >= (r.since ?? '') ? l : r;
  conflicts.push({ kind: 'project', label: t("Verschlüsselung"), message: t("auf beiden Seiten geändert – die zuletzt gesetzte Verschlüsselung gilt") });
  return pick;
}

/** Variablenliste: Reihenfolge der Gegenseite, ergänzt um lokale Neuzugänge; beidseitige Löschungen gelten. */
function mergeList(b: string[], l: string[], r: string[]): string[] {
  const removedLocal = b.filter((x) => !l.includes(x));
  const removedRemote = b.filter((x) => !r.includes(x));
  const out = r.filter((x) => !removedLocal.includes(x));
  for (const x of l) if (!out.includes(x) && !removedRemote.includes(x)) out.push(x);
  return out;
}

export function mergeProjects(base: Project | null, local: Project, remote: Project): MergeResult {
  const conflicts: MergeConflict[] = [];
  const b: Project =
    base ??
    ({
      ...local,
      codes: {},
      documents: {},
      documentGroups: {},
      segments: {},
      coders: {},
      summaries: {},
      logbook: {},
      changelog: {},
      progress: {},
      variableNames: [],
      name: local.name,
      memo: '',
      // erster Kontakt: keine gemeinsame Einstellung → eine eingeschaltete Verschlüsselung bleibt erhalten
      encryption: undefined,
      speakerRoles: undefined,
      abstractionLevel: undefined,
      codebookLock: undefined,
    } as Project);

  const codes = mergeCollection('code', b.codes, local.codes, remote.codes, (c) => `Code „${c.name}“`, conflicts);
  const docs = mergeCollection('document', b.documents, local.documents, remote.documents, (d) => `Dokument „${d.name}“`, conflicts);
  const groups = mergeCollection('group', b.documentGroups, local.documentGroups, remote.documentGroups, (g) => `Gruppe „${g.name}“`, conflicts);
  const segs = mergeCollection('segment', b.segments, local.segments, remote.segments, () => 'Codierung', conflicts);
  const coders = mergeCollection('coder', b.coders ?? {}, local.coders ?? {}, remote.coders ?? {}, (c) => `Person „${c.name}“`, conflicts);
  const changelog = mergeCollection('change', b.changelog ?? {}, local.changelog ?? {}, remote.changelog ?? {}, () => 'Verlaufseintrag', []);
  const logbook = mergeCollection('log', b.logbook ?? {}, local.logbook ?? {}, remote.logbook ?? {}, (e) => `Logbuch-Eintrag vom ${e.date}`, conflicts);
  // „fertig codiert“: je Person und Dokument ein eigener Eintrag – verschiedene Personen stoßen nie zusammen
  const progress = mergeCollection('progress', b.progress ?? {}, local.progress ?? {}, remote.progress ?? {}, () => 'Codierfortschritt', []);
  const summaries = mergeCollection(
    'summary',
    b.summaries ?? {},
    local.summaries ?? {},
    remote.summaries ?? {},
    (s) => `Zusammenfassung „${local.documents[s.documentId]?.name ?? remote.documents[s.documentId]?.name ?? 'Dokument'}“`,
    conflicts,
  );

  const merged: Project = {
    ...local,
    name: mergeScalar('Projektname', b.name, local.name, remote.name, conflicts),
    memo: mergeScalar('Projektmemo', b.memo, local.memo, remote.memo, conflicts),
    author: mergeScalar('Autor', b.author, local.author, remote.author, conflicts),
    variableNames: mergeList(b.variableNames, local.variableNames, remote.variableNames),
    encryption: mergeEncryption(b.encryption, local.encryption, remote.encryption, conflicts),
    speakerRoles: mergeScalar('Sprecherrollen', b.speakerRoles, local.speakerRoles, remote.speakerRoles, conflicts),
    abstractionLevel: mergeScalar('Abstraktionsniveau', b.abstractionLevel, local.abstractionLevel, remote.abstractionLevel, conflicts),
    codebookLock: mergeScalar('Sperre des Kategoriensystems', b.codebookLock, local.codebookLock, remote.codebookLock, conflicts, false),
    codes: { ...codes.items },
    documents: { ...docs.items },
    documentGroups: { ...groups.items },
    coders: { ...coders.items },
    summaries: { ...summaries.items },
    logbook: { ...logbook.items },
    changelog: { ...changelog.items },
    progress: { ...progress.items },
    segments: {},
    updatedAt: local.updatedAt > remote.updatedAt ? local.updatedAt : remote.updatedAt,
  };

  // Segmente an geänderte Dokumenttexte anpassen: Ein Segment wurde gegen den
  // Text seiner Herkunftsseite gesetzt; weicht der zusammengeführte Text davon ab,
  // werden die Positionen verschoben.
  const segItems: Record<ID, Segment> = {};
  for (const [id, s] of Object.entries(segs.items)) segItems[id] = { ...s };
  for (const doc of Object.values(merged.documents)) {
    for (const side of ['local', 'remote'] as const) {
      const srcText = (side === 'local' ? local : remote).documents[doc.id]?.text;
      if (srcText === undefined || srcText === doc.text) continue;
      const subset: Record<ID, Segment> = {};
      for (const [id, s] of Object.entries(segItems))
        if (s.documentId === doc.id && segs.origin.get(id) === side) subset[id] = s;
      if (!Object.keys(subset).length) continue;
      adjustSegmentsForEdit(subset, doc.id, srcText, doc.text);
      for (const id of Object.keys(segItems)) if (segItems[id].documentId === doc.id && segs.origin.get(id) === side) delete segItems[id];
      Object.assign(segItems, subset);
    }
  }

  // Codes wiederherstellen, die auf einer Seite gelöscht, auf der anderen aber verwendet werden
  let resurrected = 0;
  const restoreCode = (id: ID, from: Project) => {
    let cur: Code | undefined = from.codes[id];
    while (cur && !merged.codes[cur.id]) {
      merged.codes[cur.id] = cur;
      resurrected++;
      cur = cur.parentId ? from.codes[cur.parentId] : undefined;
    }
  };
  let droppedForDocs = 0;
  for (const [id, s] of Object.entries(segItems)) {
    if (!merged.codes[s.codeId]) {
      const o = segs.origin.get(id);
      restoreCode(s.codeId, o === 'remote' ? remote : local);
    }
    if (!merged.documents[s.documentId]) droppedForDocs++;
  }
  // ebenso für Fallzusammenfassungen, die auf einer Seite zu einem dort gelöschten Code geschrieben wurden
  for (const [id, s] of Object.entries(summaries.items)) {
    if (s.codeId && !merged.codes[s.codeId] && merged.documents[s.documentId]) {
      restoreCode(s.codeId, summaries.origin.get(id) === 'remote' ? remote : local);
    }
  }
  if (resurrected)
    conflicts.push({
      kind: 'code',
      label: t("{0} Code(s)", [resurrected]),
      message: t("waren auf einer Seite gelöscht, wurden auf der anderen aber noch verwendet – bleiben erhalten"),
    });
  if (droppedForDocs)
    conflicts.push({
      kind: 'segment',
      label: t("{0} Codierung(en)", [droppedForDocs]),
      message: t("gehörten zu einem auf der anderen Seite gelöschten Dokument und entfallen"),
    });
  merged.segments = segItems;

  // Reihenfolge der Geschwister reparieren (doppelte order-Werte nach Zusammenführung)
  const byParent = new Map<string, Code[]>();
  for (const c of Object.values(merged.codes)) {
    const k = c.parentId ?? '';
    if (!byParent.has(k)) byParent.set(k, []);
    byParent.get(k)!.push(c);
  }
  for (const list of byParent.values()) {
    list.sort((x, y) => x.order - y.order || x.name.localeCompare(y.name));
    list.forEach((c, i) => {
      if (c.order !== i) merged.codes[c.id] = { ...merged.codes[c.id], order: i };
    });
  }

  const result = sanitizeProject(structuredClone(merged));
  normalizeSegments(result.segments);
  return {
    merged: result,
    conflicts,
    remoteChanges:
      codes.remoteChanges + docs.remoteChanges + groups.remoteChanges + segs.remoteChanges + summaries.remoteChanges + logbook.remoteChanges + progress.remoteChanges,
    localChanges:
      codes.localChanges + docs.localChanges + groups.localChanges + segs.localChanges + summaries.localChanges + logbook.localChanges + progress.localChanges,
  };
}

/** Inhaltlicher Vergleich zweier Projektstände (ohne Zeitstempel). */
export function sameContent(a: Project, b: Project): boolean {
  if (a === b) return true;
  const strip = (p: Project) => ({ ...p, updatedAt: '' });
  const sa = strip(a);
  const sb = strip(b);
  for (const k of ['codes', 'documents', 'documentGroups', 'segments', 'coders', 'summaries', 'logbook', 'changelog', 'progress'] as const) {
    const ia = (sa[k] ?? {}) as Record<ID, Entity>;
    const ib = (sb[k] ?? {}) as Record<ID, Entity>;
    if (ia === ib) continue;
    const ka = Object.keys(ia);
    if (ka.length !== Object.keys(ib).length) return false;
    for (const id of ka) if (!contentEqual(ia[id], ib[id])) return false;
  }
  return (
    sa.name === sb.name &&
    sa.memo === sb.memo &&
    sa.author === sb.author &&
    stableEqual(sa.variableNames, sb.variableNames) &&
    stableEqual(sa.encryption ?? null, sb.encryption ?? null) &&
    stableEqual(sa.speakerRoles ?? null, sb.speakerRoles ?? null) &&
    (sa.abstractionLevel ?? '') === (sb.abstractionLevel ?? '') &&
    stableEqual(sa.codebookLock ?? null, sb.codebookLock ?? null)
  );
}
