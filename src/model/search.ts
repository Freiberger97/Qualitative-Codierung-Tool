import type { ID, QDocument } from './types';
import { expandToParagraph, expandToSentence } from './segments';

export interface SearchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
}

export interface SearchHit {
  documentId: ID;
  start: number;
  end: number;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Baut einen RegExp aus der Suchanfrage. Mehrere Begriffe mit " OR " / "|" werden ODER-verknüpft. */
export function buildSearchRegExp(query: string, opts: SearchOptions = {}): RegExp | null {
  const q = query.trim();
  if (!q) return null;
  let source: string;
  if (opts.regex) source = q;
  else {
    const terms = q
      .split(/\s+OR\s+|\s*\|\s*/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => escapeRegExp(t).replace(/\\\*/g, '[\\p{L}\\p{N}\\p{M}]*'));
    if (!terms.length) return null;
    source = terms.join('|');
  }
  if (opts.wholeWord) source = `(?<![\\p{L}\\p{N}\\p{M}])(?:${source})(?![\\p{L}\\p{N}\\p{M}])`;
  try {
    return new RegExp(source, `gu${opts.caseSensitive ? '' : 'i'}`);
  } catch {
    return null; // nur bei eigenen regulären Ausdrücken möglich
  }
}

export function searchDocuments(docs: QDocument[], query: string, opts: SearchOptions = {}): SearchHit[] {
  const re = buildSearchRegExp(query, opts);
  if (!re) return [];
  const hits: SearchHit[] = [];
  for (const d of docs) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(d.text))) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      hits.push({ documentId: d.id, start: m.index, end: m.index + m[0].length });
    }
  }
  return hits;
}

export type HitScope = 'hit' | 'sentence' | 'paragraph';

export function expandHit(text: string, hit: SearchHit, scope: HitScope): [number, number] {
  if (scope === 'sentence') return expandToSentence(text, hit.start, hit.end);
  if (scope === 'paragraph') return expandToParagraph(text, hit.start, hit.end);
  return [hit.start, hit.end];
}

export function contextOf(text: string, start: number, end: number, radius = 60): { before: string; match: string; after: string } {
  const b = Math.max(0, start - radius);
  const a = Math.min(text.length, end + radius);
  return {
    before: (b > 0 ? '…' : '') + text.slice(b, start).replace(/\s+/g, ' '),
    match: text.slice(start, end),
    after: text.slice(end, a).replace(/\s+/g, ' ') + (a < text.length ? '…' : ''),
  };
}
