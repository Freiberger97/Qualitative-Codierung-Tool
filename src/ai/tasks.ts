import type { ID, Project, QDocument } from '../model/types';
import { buildIndex, getDescendantIds, getPath, preorder } from '../model/codeTree';
import { splitParagraphs, type Paragraph } from '../model/segments';
import { documentSpeakers, isInterviewer } from '../model/speakers';
import { getLang } from '../i18n';

/**
 * Aufgaben der KI-Assistenz: Anweisungen bauen und Antworten auf das Projekt
 * abbilden. Alles hier ist reine Logik ohne Netz – die Anfrage stellt client.ts.
 */

const outLang = () => (getLang() === 'en' ? 'English' : 'Deutsch');

const BASE_SYSTEM = () =>
  `Du unterstützt eine qualitative Inhaltsanalyse (z. B. nach Kuckartz oder Mayring). Arbeite eng am Material, erfinde nichts, und halte dich an das vorgegebene Kategoriensystem. Schreibe Begründungen und Texte auf ${outLang()}.`;

/** Kategoriensystem als Text (Pfad + Definition), begrenzt auf ein vernünftiges Maß */
export function codebookText(project: Project, maxChars = 14000): string {
  const idx = buildIndex(project.codes);
  const lines: string[] = [];
  let total = 0;
  for (const row of preorder(project.codes, idx)) {
    const c = row.code;
    const path = getPath(project.codes, c.id, ' > ');
    const def = c.description.trim().replace(/\s+/g, ' ').slice(0, 240);
    const line = `- ${path}${def ? `: ${def}` : ''}`;
    total += line.length + 1;
    if (total > maxChars) {
      lines.push('- …');
      break;
    }
    lines.push(line);
  }
  return lines.join('\n');
}

const codeDetails = (project: Project, codeId: ID) => {
  const c = project.codes[codeId];
  return [
    `Kategorie: ${getPath(project.codes, codeId, ' > ')}`,
    c.description.trim() && `Definition: ${c.description.trim()}`,
    c.anchorExamples.trim() && `Ankerbeispiele: ${c.anchorExamples.trim()}`,
    c.codingRules.trim() && `Kodierregeln / Abgrenzung: ${c.codingRules.trim()}`,
  ]
    .filter(Boolean)
    .join('\n');
};

/* ------------------------------------------------------------------ */
/* Codes für eine Markierung vorschlagen                               */
/* ------------------------------------------------------------------ */

export const SUGGEST_SCHEMA = {
  type: 'object',
  properties: {
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        properties: { code: { type: 'string' }, reason: { type: 'string' } },
        required: ['code', 'reason'],
        additionalProperties: false,
      },
    },
    newCode: { type: 'string' },
  },
  required: ['suggestions', 'newCode'],
  additionalProperties: false,
};

export interface SuggestResult {
  suggestions: { code: string; reason: string }[];
  newCode: string;
}

export function suggestPrompt(project: Project, doc: QDocument, start: number, end: number) {
  const paras = splitParagraphs(doc.text);
  const around = paras.filter((p) => p.end >= start - 400 && p.start <= end + 400);
  const context = around.length ? doc.text.slice(around[0].start, around[around.length - 1].end) : '';
  return {
    system: `${BASE_SYSTEM()} Ordne Textstellen den passenden Kategorien zu.`,
    user: [
      `Kategoriensystem:\n${codebookText(project) || '(noch leer)'}`,
      `Umgebung der Textstelle:\n"""${context.slice(0, 3000)}"""`,
      `Zu codierende Textstelle:\n"""${doc.text.slice(start, end).slice(0, 4000)}"""`,
      'Nenne höchstens drei passende vorhandene Kategorien (genau mit dem Pfad wie oben angegeben) mit kurzer Begründung, die beste zuerst. Passt keine, lass die Liste leer und schlage unter newCode einen knappen neuen Kategoriennamen vor; sonst newCode leer lassen.',
    ].join('\n\n'),
    schema: SUGGEST_SCHEMA,
  };
}

/**
 * Kategorienamen der Antwort den Codes zuordnen (ohne Groß-/Kleinschreibung): ganzer Pfad, sonst
 * ein eindeutiges Pfadende („Arbeit > negativ“ trifft „Belastungen > Arbeit > negativ“), sonst ein
 * eindeutiger Name. Gibt es den Namen mehrfach („negativ“ unter „Familie“ und unter „Arbeit“) und
 * passt der Pfad nicht, wird nicht geraten – ein Klick würde sonst die falsche Kategorie vergeben.
 */
export function resolveCodeRefs(project: Project, refs: string[]): (ID | null)[] {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/\s*[>›/]\s*/g, '>')
      .replace(/\s+/g, ' ')
      .trim();
  const paths: [string, ID][] = Object.values(project.codes).map((c) => [norm(getPath(project.codes, c.id, ' > ')), c.id]);
  const byPath = new Map(paths);
  const unique = (ids: ID[]) => (ids.length === 1 ? ids[0] : null);
  return refs.map((r) => {
    const n = norm(r.replace(/^[-–•\s]+/, ''));
    if (!n) return null;
    const exact = byPath.get(n);
    if (exact) return exact;
    // Pfadende (ganze Ebenen), z. B. ohne die oberste Kategorie
    const suffix = unique(paths.filter(([p]) => p.endsWith(`>${n}`)).map(([, id]) => id));
    if (suffix) return suffix;
    // nur der letzte Name – wenn er eindeutig ist
    const last = n.split('>').pop() ?? '';
    return unique(paths.filter(([p]) => p === last || p.endsWith(`>${last}`)).map(([, id]) => id));
  });
}

/* ------------------------------------------------------------------ */
/* Vorcodieren: passende Stellen für einen Code finden                  */
/* ------------------------------------------------------------------ */

export const AUTOCODE_SCHEMA = {
  type: 'object',
  properties: {
    matches: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          paragraph: { type: 'integer' },
          quote: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['paragraph', 'quote', 'reason'],
        additionalProperties: false,
      },
    },
  },
  required: ['matches'],
  additionalProperties: false,
};

export interface AutocodeResult {
  matches: { paragraph: number; quote: string; reason: string }[];
}

export interface Chunk {
  docId: ID;
  paras: Paragraph[];
}

/** Absätze eines Dokuments in Pakete bis maxChars aufteilen (Interviewer-Beiträge auf Wunsch auslassen) */
export function chunkDocument(project: Project, doc: QDocument, skipInterviewer: boolean, maxChars = 12000): Chunk[] {
  const speakers = skipInterviewer ? documentSpeakers(doc) : null;
  const chunks: Chunk[] = [];
  let cur: Paragraph[] = [];
  let size = 0;
  for (const p of splitParagraphs(doc.text)) {
    if (p.end <= p.start) continue;
    const sp = speakers?.[p.index]?.speaker;
    if (sp && isInterviewer(project, sp)) continue;
    const len = p.end - p.start;
    if (cur.length && size + len > maxChars) {
      chunks.push({ docId: doc.id, paras: cur });
      cur = [];
      size = 0;
    }
    cur.push(p);
    size += len;
  }
  if (cur.length) chunks.push({ docId: doc.id, paras: cur });
  return chunks;
}

export function autocodePrompt(project: Project, codeId: ID, doc: QDocument, chunk: Chunk) {
  const text = chunk.paras.map((p) => `[${p.index + 1}] ${doc.text.slice(p.start, p.end)}`).join('\n');
  return {
    system: `${BASE_SYSTEM()} Finde Textstellen, die zu genau einer vorgegebenen Kategorie passen. Sei streng: Nur eindeutige Fundstellen nennen, im Zweifel weglassen.`,
    user: [
      codeDetails(project, codeId),
      `Text aus „${doc.name}“ (Absatznummer in eckigen Klammern):\n"""\n${text}\n"""`,
      'Gib für jede passende Stelle die Absatznummer an, unter quote den wörtlichen Ausschnitt (exakt aus dem Text kopiert; leer lassen, wenn der ganze Absatz passt) und eine kurze Begründung. Keine Fundstelle: leere Liste.',
    ].join('\n\n'),
    schema: AUTOCODE_SCHEMA,
  };
}

export interface ProposedSegment {
  docId: ID;
  start: number;
  end: number;
  reason: string;
  paragraph: number;
  /** vorgeschlagener Text – damit die Stelle wiedergefunden wird, falls sich das Dokument inzwischen geändert hat */
  text?: string;
  /** das Modell nannte ein Zitat, das im Absatz nicht vorkommt – vorgeschlagen wird der ganze Absatz */
  quoteNotFound?: boolean;
}

/** Wörtliches Zitat im Absatz finden – exakt, sonst ohne Rücksicht auf Leerraum und Groß-/Kleinschreibung */
export function locateQuote(text: string, from: number, to: number, quote: string): [number, number] | null {
  const q = quote
    .trim()
    .replace(/^["„“»«']+|["„“»«']+$/g, '')
    .trim();
  if (!q) return null;
  const hay = text.slice(from, to);
  const exact = hay.indexOf(q);
  if (exact >= 0) return [from + exact, from + exact + q.length];
  // tolerant: Leerraum vereinheitlichen, Kleinschreibung
  // map[k] = Position im Text, aus der Zeichen k der vereinfachten Fassung stammt. Die Kleinschreibung
  // kann länger sein („İ“ → „i̇“, zwei Zeichen) – dann zeigen beide Zeichen auf dieselbe Stelle.
  const map: number[] = [];
  const ends: number[] = [];
  let norm = '';
  for (let i = 0; i < hay.length; ) {
    const cp = hay.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const next = i + ch.length;
    if (/\s/.test(ch)) {
      if (!norm.endsWith(' ')) {
        norm += ' ';
        map.push(i);
        ends.push(next);
      }
    } else
      for (const unit of ch.toLowerCase().split('')) {
        norm += unit;
        map.push(i);
        ends.push(next);
      }
    i = next;
  }
  const nq = q.toLowerCase().replace(/\s+/g, ' ');
  const at = norm.indexOf(nq);
  if (at < 0) return null;
  const start = map[at];
  const end = ends[at + nq.length - 1];
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? [from + start, from + end] : null;
}

export function resolveAutocode(doc: QDocument, chunk: Chunk, result: AutocodeResult): ProposedSegment[] {
  const byNumber = new Map(chunk.paras.map((p) => [p.index + 1, p]));
  const speakers = documentSpeakers(doc);
  const out: ProposedSegment[] = [];
  for (const m of result.matches ?? []) {
    const p = byNumber.get(Number(m.paragraph));
    if (!p) continue; // Absatz gehört nicht zu diesem Paket → verwerfen
    const located = m.quote ? locateQuote(doc.text, p.start, p.end, m.quote) : null;
    const contentStart = Math.max(p.start, speakers[p.index]?.contentStart ?? p.start);
    const [start, end] = located ?? [contentStart < p.end ? contentStart : p.start, p.end];
    if (end > start)
      out.push({
        docId: doc.id,
        start,
        end,
        reason: String(m.reason ?? '').trim(),
        paragraph: p.index + 1,
        ...(m.quote && String(m.quote).trim() && !located ? { quoteNotFound: true } : {}),
      });
  }
  // doppelte oder überlappende Vorschläge zusammenfassen
  out.sort((a, b) => a.start - b.start);
  const merged: ProposedSegment[] = [];
  for (const s of out) {
    const last = merged[merged.length - 1];
    if (last && s.start < last.end) {
      last.end = Math.max(last.end, s.end);
      if (!s.quoteNotFound) delete last.quoteNotFound;
    } else merged.push({ ...s });
  }
  for (const m of merged) m.text = doc.text.slice(m.start, m.end);
  return merged;
}

/** schon mit diesem Code (oder Subcodes) codierte Stellen nicht erneut vorschlagen */
export function withoutExisting(project: Project, codeId: ID, proposals: ProposedSegment[]): ProposedSegment[] {
  const ids = new Set([codeId, ...getDescendantIds(project.codes, codeId)]);
  const existing = Object.values(project.segments).filter((s) => ids.has(s.codeId));
  return proposals.filter((p) => !existing.some((s) => s.documentId === p.docId && s.start < p.end && s.end > p.start));
}

/* ------------------------------------------------------------------ */
/* Definition entwerfen                                                 */
/* ------------------------------------------------------------------ */

export const DEFINITION_SCHEMA = {
  type: 'object',
  properties: {
    definition: { type: 'string' },
    codingRules: { type: 'string' },
    anchorExample: { type: 'string' },
  },
  required: ['definition', 'codingRules', 'anchorExample'],
  additionalProperties: false,
};

export interface DefinitionResult {
  definition: string;
  codingRules: string;
  anchorExample: string;
}

export function definitionPrompt(project: Project, codeId: ID, maxSegments = 25) {
  const c = project.codes[codeId];
  const ids = new Set([codeId, ...getDescendantIds(project.codes, codeId)]);
  const segs = Object.values(project.segments)
    .filter((s) => ids.has(s.codeId) && project.documents[s.documentId])
    .slice(0, maxSegments)
    .map((s, i) => `(${i + 1}) ${project.documents[s.documentId].text.slice(s.start, s.end).replace(/\s+/g, ' ').slice(0, 600)}`);
  const siblings = Object.values(project.codes)
    .filter((x) => x.parentId === c.parentId && x.id !== c.id)
    .map((x) => x.name);
  return {
    system: `${BASE_SYSTEM()} Formuliere Kategoriendefinitionen für einen Codierleitfaden: präzise, abgrenzend, am Material belegt.`,
    user: [
      `Kategorie: ${getPath(project.codes, codeId, ' > ')}`,
      c.description.trim() && `Bisherige Definition: ${c.description.trim()}`,
      siblings.length ? `Benachbarte Kategorien (zur Abgrenzung): ${siblings.join(', ')}` : '',
      segs.length ? `Bisher codierte Stellen:\n${segs.join('\n')}` : 'Bisher keine codierten Stellen.',
      'Entwirf: eine Definition (2–4 Sätze), Kodierregeln mit Abgrenzung zu den Nachbarkategorien (2–4 Sätze) und ein Ankerbeispiel, das wörtlich aus den codierten Stellen stammt (leer, wenn es keine gibt).',
    ]
      .filter(Boolean)
      .join('\n\n'),
    schema: DEFINITION_SCHEMA,
  };
}

/* ------------------------------------------------------------------ */
/* Fallzusammenfassung entwerfen (Themenmatrix)                          */
/* ------------------------------------------------------------------ */

export const SUMMARY_SCHEMA = {
  type: 'object',
  properties: { summary: { type: 'string' } },
  required: ['summary'],
  additionalProperties: false,
};

export function summaryPrompt(project: Project, docId: ID, codeId: ID) {
  const doc = project.documents[docId];
  const ids = new Set([codeId, ...getDescendantIds(project.codes, codeId)]);
  const paras = splitParagraphs(doc.text);
  const segs = Object.values(project.segments)
    .filter((s) => s.documentId === docId && ids.has(s.codeId))
    .sort((a, b) => a.start - b.start)
    .map((s) => {
      const p = paras.findIndex((x) => x.end > s.start);
      return `[Abs. ${p + 1}] ${doc.text.slice(s.start, s.end).replace(/\s+/g, ' ').slice(0, 1200)}`;
    });
  return {
    system: `${BASE_SYSTEM()} Schreibe fallbezogene thematische Zusammenfassungen für eine Themenmatrix: paraphrasierend, knapp, ohne Interpretation über das Material hinaus.`,
    user: [
      `Fall: ${doc.name}`,
      codeDetails(project, codeId),
      `Codierte Stellen dieses Falls:\n${segs.join('\n')}`,
      'Fasse in 2–5 Sätzen zusammen, was dieser Fall zur Kategorie sagt. Nenne Fundstellen in Klammern, z. B. (Abs. 12).',
    ].join('\n\n'),
    schema: SUMMARY_SCHEMA,
  };
}
