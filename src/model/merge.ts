import type { Code, ID, Project, QDocument, Segment } from './types';
import { normalizeSegments } from './segments';
import { sanitizeProject } from './projectOps';
import { diffHunks, mapPosition, merge3Text, type Hunk } from './textDiff';
import { dropPresent, pruneTombstones, tombKey, unionTombstones, type TombCollection, type Tombstones } from './tombstones';
import { fieldTime } from './fieldTimes';
import { t, tn } from '../i18n';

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
 *    gilt; bei Gleichstand entscheidet der Inhalt, sodass ALLE Beteiligten
 *    dieselbe Fassung erhalten. Der Konflikt wird gemeldet.
 *  - Dokumenttexte, die beide an verschiedenen Stellen geändert haben, werden
 *    vereinigt; Codierungen werden in den zusammengeführten Text umgerechnet,
 *    bevor sie verglichen werden (eine bloße Verschiebung ist keine Änderung).
 *  - Gelöscht vs. geändert → die geänderte Version bleibt erhalten.
 *  - Codes und Dokumente, die auf einer Seite gelöscht wurden, auf der anderen
 *    aber weiter verwendet bzw. codiert werden, bleiben erhalten.
 *  - Löschmarken (model/tombstones.ts) verhindern, dass Gelöschtes zurückkommt,
 *    wenn die andere Seite es nur noch nicht gelöscht hat.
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
type Stamped = { updatedAt?: string; fieldTimes?: Record<string, string> };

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
const VOLATILE = new Set(['updatedAt', 'fieldTimes']);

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

/** Darstellung mit sortierten Schlüsseln – für eine Entscheidung, die auf allen Seiten gleich ausfällt */
function stableString(v: unknown): string {
  if (v === undefined) return '';
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? '';
  if (Array.isArray(v)) return `[${v.map(stableString).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableString(o[k])}`)
    .join(',')}}`;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Felder, die schlüsselweise zusammengeführt werden (zwei Personen tragen verschiedene Variablen ein) */
const PER_KEY = new Set(['variables']);

function touchedAfter(e: Entity | undefined, time: number | undefined): boolean {
  if (!e || time === undefined) return false;
  const u = (e as { updatedAt?: string }).updatedAt;
  return !!u && Date.parse(u) > time;
}

interface TombSides {
  collection: TombCollection;
  local: Tombstones;
  remote: Tombstones;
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
  tombs?: TombSides,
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
    const tl = tombs?.local[tombKey(tombs.collection, id)];
    const tr = tombs?.remote[tombKey(tombs.collection, id)];
    if (contentEqual(l, b)) {
      // nur entfernt geändert (oder gelöscht / neu)
      if (r) {
        // hier bewusst gelöscht und drüben seither nicht angefasst → bleibt gelöscht
        if (!l && tl !== undefined && !touchedAfter(r, tl)) continue;
        remoteChanges++;
        items[id] = r;
        origin.set(id, 'remote');
      } else if (l && tr !== undefined && touchedAfter(l, tr)) {
        // drüben gelöscht, hier danach wiederhergestellt („Rückgängig“) → bleibt
        localChanges++;
        items[id] = l;
        origin.set(id, 'local');
      } else remoteChanges++;
      continue;
    }
    if (contentEqual(r, b)) {
      if (l) {
        if (!r && tr !== undefined && !touchedAfter(l, tr)) continue;
        localChanges++;
        items[id] = l;
        origin.set(id, 'local');
      } else if (r && tl !== undefined && touchedAfter(r, tl)) {
        remoteChanges++;
        items[id] = r;
        origin.set(id, 'remote');
      } else localChanges++;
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
    // Feldweise zusammenführen (Variablen: je Variable)
    interface Slot {
      field: string;
      key?: string;
      lv: unknown;
      rv: unknown;
      value?: unknown;
      clash?: boolean;
      /** bei einer Kollision: welche Seite gewinnt, und ob nach Zeitpunkt entschieden */
      side?: 'local' | 'remote';
      byTime?: boolean;
    }
    const slots: Slot[] = [];
    const fields = new Set([...Object.keys(l), ...Object.keys(r)].filter((f) => !VOLATILE.has(f)));
    const resolve = (slot: Slot, bv: unknown, hasBase: boolean) => {
      const { lv, rv } = slot;
      if (stableEqual(lv, rv)) slot.value = lv;
      else if (hasBase && stableEqual(lv, bv)) slot.value = rv;
      else if (hasBase && stableEqual(rv, bv)) slot.value = lv;
      else {
        // Text: Änderungen an verschiedenen Stellen vereinigen
        const merged = slot.field === 'text' && typeof bv === 'string' && typeof lv === 'string' && typeof rv === 'string' ? merge3Text(bv, lv, rv) : null;
        if (merged !== null) slot.value = merged;
        else slot.clash = true;
      }
      slots.push(slot);
    };
    for (const f of fields) {
      const lv = (l as Record<string, unknown>)[f];
      const rv = (r as Record<string, unknown>)[f];
      const bv = b ? (b as Record<string, unknown>)[f] : undefined;
      if (PER_KEY.has(f) && isPlainObject(lv) && isPlainObject(rv)) {
        const bo = isPlainObject(bv) ? bv : {};
        for (const k of new Set([...Object.keys(lv), ...Object.keys(rv)])) resolve({ field: f, key: k, lv: lv[k], rv: rv[k] }, bo[k], !!b);
      } else resolve({ field: f, lv, rv }, bv, !!b);
    }
    // Wer gewinnt, wenn beide dasselbe Feld geändert haben? Die neuere Änderung DIESES Feldes
    // (siehe fieldTimes.ts); bei Gleichstand entscheidet der Inhalt – so kommen alle Beteiligten
    // zum selben Ergebnis, auch wenn sie die Kollision zu verschiedenen Zeitpunkten sehen.
    const clashing = slots.filter((x) => x.clash);
    for (const x of clashing) {
      const key = x.key === undefined ? x.field : `${x.field}.${x.key}`;
      const lt = fieldTime(l as Stamped, key);
      const rt = fieldTime(r as Stamped, key);
      x.byTime = lt !== rt;
      x.side = lt > rt ? 'local' : rt > lt ? 'remote' : stableString(x.lv) >= stableString(x.rv) ? 'local' : 'remote';
    }
    const out: Record<string, unknown> = {};
    for (const x of slots) {
      const v = x.clash ? (x.side === 'local' ? x.lv : x.rv) : x.value;
      if (x.key === undefined) out[x.field] = v;
      else {
        const o = (out[x.field] ??= {}) as Record<string, unknown>;
        if (v !== undefined) o[x.key] = v;
      }
    }
    for (const f of PER_KEY) if (f in l || f in r) out[f] ??= {};
    // Zeitpunkte: jeweils der spätere (symmetrisch – alle erhalten dieselben)
    const lu = (l as { updatedAt?: string }).updatedAt;
    const ru = (r as { updatedAt?: string }).updatedAt;
    if (lu !== undefined || ru !== undefined) out.updatedAt = (lu ?? '') >= (ru ?? '') ? lu : ru;
    const lft = (l as { fieldTimes?: Record<string, string> }).fieldTimes;
    const rft = (r as { fieldTimes?: Record<string, string> }).fieldTimes;
    if (lft || rft) {
      const ft: Record<string, string> = { ...(rft ?? {}) };
      for (const [k, v] of Object.entries(lft ?? {})) if (!ft[k] || v > ft[k]) ft[k] = v;
      out.fieldTimes = ft;
    }
    items[id] = out as T;
    origin.set(id, 'both');
    if (clashing.length) {
      const names = Array.from(new Set(clashing.map((x) => (x.key === undefined ? fieldLabel(x.field) : `${fieldLabel(x.field)} „${x.key}“`)))).join(', ');
      const sides = new Set(clashing.map((x) => x.side));
      const byTime = clashing.some((x) => x.byTime);
      const side = clashing[0].side === 'local' ? t("lokale") : t("entfernte");
      conflicts.push({
        kind,
        id,
        label: label(l),
        message:
          sides.size > 1
            ? t("{0} auf beiden Seiten geändert – je Feld die neuere Fassung übernommen", [names])
            : byTime
              ? t("{0} auf beiden Seiten geändert – {1} (neuere) Fassung übernommen", [names, side])
              : t("{0} auf beiden Seiten gleichzeitig geändert – {1} Fassung übernommen", [names, side]),
      });
    }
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

/**
 * Einstellung auf Projektebene. Haben beide Seiten sie geändert, entscheidet `prefer`
 * bzw. der Inhalt – nie „die eigene Seite“: Sonst behielte jede Person ihre Fassung
 * und die Stände liefen dauerhaft auseinander.
 */
function mergeScalar<T>(field: string, b: T, l: T, r: T, conflicts: MergeConflict[], prefer?: (l: T, r: T) => boolean | undefined): T {
  if (stableEqual(l, r)) return l;
  if (stableEqual(l, b)) return r;
  if (stableEqual(r, b)) return l;
  const local = prefer?.(l, r) ?? stableString(l) >= stableString(r);
  conflicts.push({ kind: 'project', label: t("Projekt"), message: t("{0} auf beiden Seiten geändert – {1} Fassung übernommen", [field, local ? t("lokale") : t("entfernte")]) });
  return local ? l : r;
}

/**
 * Verschlüsselung: Die geänderte Seite gewinnt. Haben beide geändert, gilt
 * die eingeschaltete bzw. zuletzt gesetzte Verschlüsselung (sicherer Fall).
 * Von „ein“ nach „aus“ geht es nur mit dem Nachweis `encryptionOff` der Seite,
 * die ausgeschaltet hat – eine alte, unverschlüsselte Fassung (wiederhergestellte
 * Sicherung, liegen gebliebene Datei) schaltet die Verschlüsselung nicht ab.
 */
function mergeEncryption(b: Project, l: Project, r: Project, conflicts: MergeConflict[]): Pick<Project, 'encryption' | 'encryptionOff'> {
  const le = l.encryption;
  const re = r.encryption;
  const be = b.encryption;
  let pick: Project['encryption'];
  if (stableEqual(le, re)) pick = le;
  else if (stableEqual(le, be)) pick = re;
  else if (stableEqual(re, be)) pick = le;
  else {
    pick = !le ? re : !re ? le : (le.since ?? '') >= (re.since ?? '') ? le : re;
    conflicts.push({ kind: 'project', label: t("Verschlüsselung"), message: t("auf beiden Seiten geändert – die zuletzt gesetzte Verschlüsselung gilt") });
  }
  if (!pick) {
    const on = le ?? re;
    const off = le ? r.encryptionOff : l.encryptionOff;
    if (on && off?.keyId !== on.keyId) pick = on; // kein Nachweis → bleibt eingeschaltet
  }
  if (pick) return { encryption: pick, encryptionOff: undefined };
  const lo = l.encryptionOff;
  const ro = r.encryptionOff;
  return { encryption: undefined, encryptionOff: lo && ro ? (lo.at >= ro.at ? lo : ro) : (lo ?? ro) };
}

/** Positionen der Codierungen aus dem Text ihrer Seite in den zusammengeführten Text umrechnen. */
function rebaseSegments(segs: Record<ID, Segment>, from: Record<ID, QDocument>, to: Record<ID, QDocument>): Record<ID, Segment> {
  const cache = new Map<ID, Hunk[] | null>();
  let out: Record<ID, Segment> | null = null;
  for (const [id, s] of Object.entries(segs)) {
    let h = cache.get(s.documentId);
    if (h === undefined) {
      const a = from[s.documentId]?.text;
      const z = to[s.documentId]?.text;
      h = a !== undefined && z !== undefined && a !== z ? diffHunks(a, z) : null;
      cache.set(s.documentId, h);
    }
    if (!h) continue;
    const start = mapPosition(h, s.start, false);
    const end = mapPosition(h, s.end, true);
    if (start === s.start && end === s.end) continue;
    out ??= { ...segs };
    if (end <= start) delete out[id]; // die Stelle gibt es im zusammengeführten Text nicht mehr
    else out[id] = { ...s, start, end };
  }
  return out ?? segs;
}

export interface MergeOptions {
  /**
   * Löschmarken der Gegenseite beachten (Standard). Aus: beim Zusammenführen
   * eigener Stände (Rückgängig-Verlauf, parallel weitergearbeitet) – dort soll
   * ein Wiederherstellen nicht an einer älteren Löschmarke scheitern.
   */
  tombstones?: boolean;
}

/** Variablenliste: Reihenfolge der Gegenseite, ergänzt um lokale Neuzugänge; beidseitige Löschungen gelten. */
function mergeList(b: string[], l: string[], r: string[]): string[] {
  const removedLocal = b.filter((x) => !l.includes(x));
  const removedRemote = b.filter((x) => !r.includes(x));
  const out = r.filter((x) => !removedLocal.includes(x));
  for (const x of l) if (!out.includes(x) && !removedRemote.includes(x)) out.push(x);
  return out;
}

export function mergeProjects(base: Project | null, local: Project, remote: Project, opts: MergeOptions = {}): MergeResult {
  const conflicts: MergeConflict[] = [];
  const honor = opts.tombstones !== false;
  const tombs = (collection: TombCollection): TombSides | undefined =>
    honor ? { collection, local: local.deleted ?? {}, remote: remote.deleted ?? {} } : undefined;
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
      encryptionOff: undefined,
      deleted: undefined,
      speakerRoles: undefined,
      abstractionLevel: undefined,
      codebookLock: undefined,
    } as Project);

  const codes = mergeCollection('code', b.codes, local.codes, remote.codes, (c) => t('Code „{0}“', [c.name]), conflicts, tombs('codes'));
  const docs = mergeCollection('document', b.documents, local.documents, remote.documents, (d) => t('Dokument „{0}“', [d.name]), conflicts, tombs('documents'));
  const groups = mergeCollection('group', b.documentGroups, local.documentGroups, remote.documentGroups, (g) => t('Gruppe „{0}“', [g.name]), conflicts, tombs('documentGroups'));

  // Dokument auf einer Seite gelöscht, auf der anderen aber geändert (Name, Variablen, Text) oder
  // weiter codiert bzw. zusammengefasst → das Dokument bleibt samt ALLEN Codierungen erhalten (wie
  // bei Codes). Die löschende Seite wird behandelt, als hätte sie dessen Einträge nicht gelöscht.
  let lSeg = local.segments;
  let rSeg = remote.segments;
  let lSum = local.summaries ?? {};
  let rSum = remote.summaries ?? {};
  let lProg = local.progress ?? {};
  let rProg = remote.progress ?? {};
  const keptDocs: string[] = [];
  for (const [docId, bd] of Object.entries(b.documents)) {
    const inLocal = !!local.documents[docId];
    const inRemote = !!remote.documents[docId];
    if (inLocal === inRemote) continue; // auf beiden Seiten vorhanden bzw. auf beiden gelöscht
    const side = inLocal ? 'local' : 'remote';
    const from = side === 'local' ? local : remote;
    if (!docs.items[docId]) {
      // das Dokument selbst blieb unverändert – behalten, wenn daran weitergearbeitet wurde
      const worked =
        Object.values(from.segments).some((x) => x.documentId === docId && !contentEqual(x, b.segments[x.id])) ||
        Object.values(from.summaries ?? {}).some((x) => x.documentId === docId && x.text.trim() !== '' && !contentEqual(x, b.summaries?.[x.id]));
      if (!worked) continue;
      docs.items[docId] = from.documents[docId];
      docs.origin.set(docId, side);
    }
    keptDocs.push(bd.name);
    // die löschende Seite so behandeln, als hätte sie die zugehörigen Einträge nicht gelöscht
    const restore = <T extends { documentId: ID }>(mine: Record<string, T>, baseItems: Record<string, T> | undefined): Record<string, T> => {
      const out = { ...mine };
      for (const [id, x] of Object.entries(baseItems ?? {})) if (x.documentId === docId && !out[id]) out[id] = x;
      return out;
    };
    if (side === 'local') {
      rSeg = restore(rSeg, b.segments);
      rSum = restore(rSum, b.summaries);
      rProg = restore(rProg, b.progress);
    } else {
      lSeg = restore(lSeg, b.segments);
      lSum = restore(lSum, b.summaries);
      lProg = restore(lProg, b.progress);
    }
  }
  if (keptDocs.length)
    conflicts.push({
      kind: 'document',
      label: keptDocs.length === 1 ? t('Dokument „{0}“', [keptDocs[0]]) : t("{0} Dokumente", [keptDocs.length]),
      message: t("auf einer Seite gelöscht, auf der anderen aber weiter codiert – bleibt mit allen Codierungen erhalten"),
    });

  // Codierungen in den zusammengeführten Text umrechnen, erst dann vergleichen
  const segs = mergeCollection(
    'segment',
    rebaseSegments(b.segments, b.documents, docs.items),
    // wiederhergestellte Codierungen der löschenden Seite beziehen sich auf den Ausgangstext
    rebaseSegments(lSeg, { ...b.documents, ...local.documents }, docs.items),
    rebaseSegments(rSeg, { ...b.documents, ...remote.documents }, docs.items),
    () => t('Codierung'),
    conflicts,
    tombs('segments'),
  );
  const coders = mergeCollection('coder', b.coders ?? {}, local.coders ?? {}, remote.coders ?? {}, (c) => t('Person „{0}“', [c.name]), conflicts);
  const changelog = mergeCollection('change', b.changelog ?? {}, local.changelog ?? {}, remote.changelog ?? {}, () => t('Verlaufseintrag'), []);
  const logbook = mergeCollection('log', b.logbook ?? {}, local.logbook ?? {}, remote.logbook ?? {}, (e) => t('Logbuch-Eintrag vom {0}', [e.date]), conflicts, tombs('logbook'));
  // „fertig codiert“: je Person und Dokument ein eigener Eintrag – verschiedene Personen stoßen nie zusammen
  const progress = mergeCollection('progress', b.progress ?? {}, lProg, rProg, () => t('Codierfortschritt'), [], tombs('progress'));
  const summaries = mergeCollection(
    'summary',
    b.summaries ?? {},
    lSum,
    rSum,
    (s) => t('Zusammenfassung „{0}“', [local.documents[s.documentId]?.name ?? remote.documents[s.documentId]?.name ?? t('Dokument')]),
    conflicts,
    tombs('summaries'),
  );

  const merged: Project = {
    ...local,
    name: mergeScalar(t('Projektname'), b.name, local.name, remote.name, conflicts),
    memo: mergeScalar(t('Projektmemo'), b.memo, local.memo, remote.memo, conflicts),
    author: mergeScalar(t('Autor'), b.author, local.author, remote.author, conflicts),
    variableNames: mergeList(b.variableNames, local.variableNames, remote.variableNames),
    ...mergeEncryption(b, local, remote, conflicts),
    speakerRoles: mergeScalar(t('Sprecherrollen'), b.speakerRoles, local.speakerRoles, remote.speakerRoles, conflicts),
    abstractionLevel: mergeScalar(t('Abstraktionsniveau'), b.abstractionLevel, local.abstractionLevel, remote.abstractionLevel, conflicts),
    // gleichzeitig gesperrt: wer zuerst gesperrt hat, behält die Sperre
    codebookLock: mergeScalar(t('Sperre des Kategoriensystems'), b.codebookLock, local.codebookLock, remote.codebookLock, conflicts, (l, r) =>
      l && r && l.since !== r.since ? l.since < r.since : undefined,
    ),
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

  const segItems: Record<ID, Segment> = { ...segs.items };

  // Codes wiederherstellen, die auf einer Seite gelöscht, auf der anderen aber verwendet werden –
  // aber nur, wenn dort NACH dem Löschen codiert wurde. Eine alte Codierung (etwa aus der lange
  // liegen gebliebenen Datei einer Person, deren Löschmarke für Codierungen schon verfallen ist)
  // holt einen gelöschten Code nicht zurück.
  let resurrected = 0;
  const allMarks = honor ? unionTombstones(local.deleted, remote.deleted) : {};
  const usedAfterDelete = (codeId: ID, item: { updatedAt?: string; createdAt?: string }) => {
    const t = allMarks[tombKey('codes', codeId)];
    if (t === undefined) return true;
    const when = Date.parse(item.updatedAt ?? item.createdAt ?? '');
    return Number.isFinite(when) && when > t;
  };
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
    if (!merged.documents[s.documentId]) {
      droppedForDocs++; // entfällt ohnehin – sein Code wird dafür nicht zurückgeholt
      continue;
    }
    if (!merged.codes[s.codeId] && usedAfterDelete(s.codeId, s)) {
      const o = segs.origin.get(id);
      restoreCode(s.codeId, o === 'remote' ? remote : local);
    }
  }
  // ebenso für Fallzusammenfassungen, die auf einer Seite zu einem dort gelöschten Code geschrieben wurden
  for (const [id, s] of Object.entries(summaries.items)) {
    if (s.codeId && !merged.codes[s.codeId] && merged.documents[s.documentId] && usedAfterDelete(s.codeId, s)) {
      restoreCode(s.codeId, summaries.origin.get(id) === 'remote' ? remote : local);
    }
  }
  if (resurrected)
    conflicts.push({
      kind: 'code',
      label: tn("{0} Code", "{0} Codes", resurrected),
      message: t("waren auf einer Seite gelöscht, wurden auf der anderen aber noch verwendet – bleiben erhalten"),
    });
  if (droppedForDocs)
    conflicts.push({
      kind: 'segment',
      label: tn("{0} Codierung", "{0} Codierungen", droppedForDocs),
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
  // Löschmarken beider Seiten vereinigen; was (wieder) vorhanden ist, braucht keine
  const marks = pruneTombstones(dropPresent(unionTombstones(local.deleted, remote.deleted), result));
  if (Object.keys(marks).length) result.deleted = marks;
  else delete result.deleted;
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

/**
 * Sicherung in einem GETEILTEN Projekt wiederherstellen: Es gilt der Stand der
 * Sicherung, aber alles, was seither neu hinzugekommen ist (Codes, Dokumente,
 * Codierungen, Zusammenfassungen … – auch von anderen), bleibt erhalten. Ein
 * schlichtes Zurücksetzen würde beim nächsten Abgleich als „gelöscht“ gelten und
 * die Arbeit der anderen bei allen entfernen.
 */
export function restoreKeepingNewer(current: Project, backup: Project): Project {
  // Ausgangsstand = aktueller Stand ohne das seither Hinzugekommene. Damit gilt: Was es in der
  // Sicherung gibt, erhält deren Fassung; alles Neue zählt als „auf der anderen Seite hinzugefügt“.
  const known = <T>(cur: Record<string, T> | undefined, old: Record<string, T> | undefined): Record<string, T> =>
    Object.fromEntries(Object.entries(cur ?? {}).filter(([id]) => !!old && id in old));
  const base: Project = {
    ...current,
    codes: known(current.codes, backup.codes),
    documents: known(current.documents, backup.documents),
    documentGroups: known(current.documentGroups, backup.documentGroups),
    segments: known(current.segments, backup.segments),
    coders: known(current.coders, backup.coders),
    summaries: known(current.summaries, backup.summaries),
    logbook: known(current.logbook, backup.logbook),
    changelog: known(current.changelog, backup.changelog),
    progress: known(current.progress, backup.progress),
    variableNames: current.variableNames.filter((v) => backup.variableNames.includes(v)),
  };
  // Verschlüsselung und Sperre gehören zum Projekt, nicht zum wiederhergestellten Stand
  const restored: Project = { ...backup, id: current.id, encryption: current.encryption, encryptionOff: current.encryptionOff, codebookLock: current.codebookLock };
  return mergeProjects(base, restored, current, { tombstones: false }).merged;
}
