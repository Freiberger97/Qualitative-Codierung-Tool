import { useMemo } from 'react';
import type { ID, Project, Segment } from '../model/types';
import { buildIndex, numberMap, type TreeIndex, preorder, type FlatCode } from '../model/codeTree';
import { codeFrequencies, segmentsByDocument, type CodeFrequency } from '../model/stats';
import { useStore } from './store';
import { segmentCoderKey } from '../model/coders';
import { t } from '../i18n';

/**
 * Abgeleitete Daten werden über die Objektidentität gecacht. Dank Immer
 * bleiben unveränderte Teilobjekte identisch, so dass z. B. der Codebaum-Index
 * nur neu berechnet wird, wenn sich `project.codes` tatsächlich ändert.
 */

const indexCache = new WeakMap<object, TreeIndex>();
export function treeIndex(codes: Project['codes']): TreeIndex {
  let idx = indexCache.get(codes);
  if (!idx) indexCache.set(codes, (idx = buildIndex(codes)));
  return idx;
}

const preorderCache = new WeakMap<object, FlatCode[]>();
export function codePreorder(codes: Project['codes']): FlatCode[] {
  let rows = preorderCache.get(codes);
  if (!rows) preorderCache.set(codes, (rows = preorder(codes, treeIndex(codes))));
  return rows;
}

const numberCache = new WeakMap<object, Map<ID, string>>();
export function codeNumbers(codes: Project['codes']): Map<ID, string> {
  let m = numberCache.get(codes);
  if (!m) numberCache.set(codes, (m = numberMap(codes, treeIndex(codes))));
  return m;
}

const freqCache = new WeakMap<object, WeakMap<object, Map<ID, CodeFrequency>>>();
export function frequencies(project: Project): Map<ID, CodeFrequency> {
  let inner = freqCache.get(project.codes);
  if (!inner) freqCache.set(project.codes, (inner = new WeakMap()));
  let f = inner.get(project.segments);
  if (!f) inner.set(project.segments, (f = codeFrequencies(project, treeIndex(project.codes))));
  return f;
}

const byDocCache = new WeakMap<object, Map<ID, Segment[]>>();
export function segmentsOfDocuments(segments: Project['segments']): Map<ID, Segment[]> {
  let m = byDocCache.get(segments);
  if (!m) byDocCache.set(segments, (m = segmentsByDocument(segments)));
  return m;
}

export function useProject(): Project {
  const p = useStore((s) => s.project);
  if (!p) throw new Error(t("Kein Projekt geöffnet"));
  return p;
}

/* ------------------------------------------------------------------ */
/* Sichtbare Codierungen (Filter nach codierender Person)              */
/* ------------------------------------------------------------------ */

const filterCache = new WeakMap<object, Map<string, Project['segments']>>();

/** Segmente der angegebenen Personen (gecacht, damit abgeleitete Daten stabil bleiben). */
export function filterSegments(segments: Project['segments'], filter: ID[] | null): Project['segments'] {
  if (!filter) return segments;
  const key = filter.slice().sort().join('|');
  let inner = filterCache.get(segments);
  if (!inner) filterCache.set(segments, (inner = new Map()));
  let out = inner.get(key);
  if (!out) {
    const allowed = new Set(filter);
    out = {};
    for (const [id, s] of Object.entries(segments)) if (allowed.has(segmentCoderKey(s))) out[id] = s;
    inner.set(key, out);
  }
  return out;
}

/**
 * Projekt für die Anzeige: Segmente ggf. auf die gewählten Personen
 * eingeschränkt. Änderungen laufen weiterhin über das vollständige Projekt.
 */
/** Projekt mit nur den sichtbaren Codierungen (Filter „Codierende“) – ohne Hook, z. B. für Dialoge */
export function viewProjectNow(): Project | null {
  const { project, coderFilter } = useStore.getState();
  if (!project) return null;
  return coderFilter ? { ...project, segments: filterSegments(project.segments, coderFilter) } : project;
}

export function useViewProject(): Project {
  const project = useProject();
  const filter = useStore((s) => s.coderFilter);
  return useMemo(() => (filter ? { ...project, segments: filterSegments(project.segments, filter) } : project), [project, filter]);
}

export function useFrequencies(): Map<ID, CodeFrequency> {
  const project = useViewProject();
  return useMemo(() => frequencies(project), [project.codes, project.segments]); // eslint-disable-line react-hooks/exhaustive-deps
}
