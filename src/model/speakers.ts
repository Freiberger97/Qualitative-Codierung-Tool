import type { ID, Project, QDocument } from './types';
import { splitParagraphs, type Paragraph } from './segments';

/**
 * Sprecher in Transkripten: Absätze, die mit einer Kennung wie „I:“, „B:“,
 * „B2:“, „Interviewerin:“, „Anna:“ oder „Anna Müller:“ beginnen (optional nach einer
 * Zeitmarke). Absätze ohne Kennung gehören zum vorherigen Beitrag.
 */

const LABEL_RE = /^\s*(?:[#[(]?\d{1,2}:\d{2}(?::\d{2})?(?:[.,-]\d+)?[#\])]?\s+)?([A-ZÄÖÜ][\p{L}\d._-]{0,24}(?: [A-ZÄÖÜ][\p{L}.-]{0,24}){0,2}|[IB]\d*)\s?:\s+/u;
const TYPICAL = /^(?:[IB]\d*|IP\d*|Interviewer(?:in)?|Befragte[rn]?|Moderator(?:in)?|Teilnehmer(?:in)?\s?\d*|TN\d*|P\d+)$/i;
const INTERVIEWER_DEFAULT = /^(?:I\d*|Interviewer(?:in)?|Moderator(?:in)?)$/i;

export interface SpeakerParagraph {
  paragraph: Paragraph;
  speaker: string | null;
  /** Beginn des Beitrags nach der Kennung */
  contentStart: number;
}

const cache = new WeakMap<QDocument, SpeakerParagraph[]>();

/** Sprecher je Absatz eines Dokuments (zwischengespeichert). */
export function documentSpeakers(doc: QDocument): SpeakerParagraph[] {
  const hit = cache.get(doc);
  if (hit) return hit;
  const paras = splitParagraphs(doc.text);
  const raw = paras.map((p) => {
    const m = LABEL_RE.exec(doc.text.slice(p.start, p.end));
    return m ? { label: m[1], end: p.start + m[0].length } : null;
  });
  // eine Kennung zählt, wenn sie typisch ist oder mindestens zweimal vorkommt (verhindert „Fazit:“ o. Ä.)
  const counts = new Map<string, number>();
  for (const r of raw) if (r) counts.set(r.label, (counts.get(r.label) ?? 0) + 1);
  const accepted = (l: string) => TYPICAL.test(l) || (counts.get(l) ?? 0) >= 2;
  let current: string | null = null;
  const out = paras.map((p, i) => {
    const r = raw[i];
    if (r && accepted(r.label)) {
      current = r.label;
      return { paragraph: p, speaker: current, contentStart: r.end };
    }
    return { paragraph: p, speaker: current, contentStart: p.start };
  });
  cache.set(doc, out);
  return out;
}

export function isInterviewer(project: Project, label: string): boolean {
  const role = project.speakerRoles?.[label];
  if (role) return role === 'interviewer';
  return INTERVIEWER_DEFAULT.test(label);
}

export interface SpeakerInfo {
  label: string;
  documents: number;
  contributions: number;
  words: number;
  interviewer: boolean;
}

const wordsIn = (s: string) => (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;

export function listSpeakers(project: Project): SpeakerInfo[] {
  const map = new Map<string, SpeakerInfo & { docs: Set<ID> }>();
  for (const d of Object.values(project.documents)) {
    let prev: string | null = null;
    for (const sp of documentSpeakers(d)) {
      if (!sp.speaker) continue;
      let info = map.get(sp.speaker);
      if (!info) map.set(sp.speaker, (info = { label: sp.speaker, documents: 0, contributions: 0, words: 0, interviewer: isInterviewer(project, sp.speaker), docs: new Set() }));
      info.docs.add(d.id);
      if (sp.contentStart !== sp.paragraph.start || prev !== sp.speaker) info.contributions++;
      info.words += wordsIn(d.text.slice(sp.contentStart, sp.paragraph.end));
      prev = sp.speaker;
    }
  }
  return [...map.values()]
    .map(({ docs, ...i }) => ({ ...i, documents: docs.size }))
    .sort((a, b) => Number(a.interviewer) - Number(b.interviewer) || b.words - a.words);
}

/** Textbereiche (ohne Kennung) aller Beiträge einer Person – z. B. zum Autocodieren. */
export function speakerRanges(project: Project, label: string, documentIds?: ID[]): { documentId: ID; start: number; end: number }[] {
  const out: { documentId: ID; start: number; end: number }[] = [];
  for (const d of Object.values(project.documents)) {
    if (documentIds && !documentIds.includes(d.id)) continue;
    for (const sp of documentSpeakers(d)) {
      if (sp.speaker !== label) continue;
      let start = sp.contentStart;
      let end = sp.paragraph.end;
      while (start < end && /\s/.test(d.text[start])) start++;
      while (end > start && /\s/.test(d.text[end - 1])) end--;
      if (end > start) out.push({ documentId: d.id, start, end });
    }
  }
  return out;
}

/** Liegt die Position in einem Beitrag der Interviewenden? */
export function interviewerTester(project: Project, doc: QDocument): (pos: number) => boolean {
  const sps = documentSpeakers(doc);
  return (pos) => {
    let lo = 0;
    let hi = sps.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (sps[mid].paragraph.start <= pos) lo = mid;
      else hi = mid - 1;
    }
    const sp = sps[lo];
    return !!sp?.speaker && isInterviewer(project, sp.speaker);
  };
}
