import type { ID, Project } from './types';
import { buildIndex, getDescendantIds } from './codeTree';
import { documentSpeakers, interviewerTester } from './speakers';
import { maskTimeMarks } from './timecodes';
import { toCsv } from './csv';
import { t } from '../i18n';

/** Häufige deutsche Funktionswörter (Stoppwörter) */
export const GERMAN_STOPWORDS = new Set(
  `aber alle allem allen aller alles als also am an ander andere anderem anderen anderer anderes anderm andern anderr anders auch auf aus bei bin
bis bist da damit dann das dass daß dasselbe dazu dein deine deinem deinen deiner deines dem demselben den denn denselben der derer derselbe
derselben des desselben dessen dich die dies diese dieselbe dieselben diesem diesen dieser dieses dir doch dort du durch ein eine einem einen
einer eines einig einige einigem einigen einiger einiges einmal er es etwas euch euer eure eurem euren eurer eures für gegen gewesen hab habe
haben hat hatte hatten hier hin hinter ich ihm ihn ihnen ihr ihre ihrem ihren ihrer ihres im in indem ins ist ja jede jedem jeden jeder jedes
jene jenem jenen jener jenes jetzt kann kein keine keinem keinen keiner keines können könnte machen man manche manchem manchen mancher manches
mein meine meinem meinen meiner meines mich mir mit muss musste nach nicht nichts noch nun nur ob oder ohne sehr sein seine seinem seinen
seiner seines selbst sich sie sind so solche solchem solchen solcher solches soll sollte sondern sonst über um und uns unser unsere unserem
unseren unserer unseres unter viel vom von vor während war waren warst was weg weil weiter welche welchem welchen welcher welches wenn werde
werden wie wieder will wir wird wirst wo wollen wollte würde würden zu zum zur zwar zwischen eben halt mal schon also ganz gar gibt geht immer
eigentlich irgendwie genau naja äh ähm hm mhm okay ok ne nee jaja ach oh na b i`.split(/\s+/),
);

export interface WordOptions {
  documentIds?: ID[] | null;
  /** nur innerhalb codierter Stellen dieser Codes (inkl. Subcodes) */
  codeIds?: ID[];
  skipInterviewer?: boolean;
  stopwords?: boolean;
  extraStopwords?: string[];
  minLength?: number;
  caseSensitive?: boolean;
}

export interface WordCount {
  word: string;
  count: number;
  documents: number;
  /** Anzahl je Dokument */
  perDocument: Record<ID, number>;
}

const WORD_RE = /[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}'’-]*[\p{L}\p{N}\p{M}])?/gu;

export function wordFrequencies(project: Project, opts: WordOptions = {}): { words: WordCount[]; total: number } {
  const minLength = opts.minLength ?? 3;
  const stop = new Set([...(opts.stopwords !== false ? GERMAN_STOPWORDS : []), ...(opts.extraStopwords ?? []).map((w) => w.toLowerCase())]);
  let codeSet: Set<ID> | null = null;
  if (opts.codeIds?.length) {
    const idx = buildIndex(project.codes);
    codeSet = new Set(opts.codeIds.flatMap((id) => [id, ...getDescendantIds(project.codes, id, idx)]));
  }
  const map = new Map<string, WordCount>();
  let total = 0;
  for (const d of Object.values(project.documents)) {
    if (opts.documentIds && !opts.documentIds.includes(d.id)) continue;
    // betrachtete Bereiche
    let ranges: [number, number][] = [[0, d.text.length]];
    if (codeSet) {
      const segs = Object.values(project.segments)
        .filter((s) => s.documentId === d.id && codeSet!.has(s.codeId))
        .sort((a, b) => a.start - b.start);
      ranges = [];
      for (const s of segs) {
        const last = ranges[ranges.length - 1];
        if (last && s.start <= last[1]) last[1] = Math.max(last[1], s.end);
        else ranges.push([s.start, s.end]);
      }
    }
    const isI = opts.skipInterviewer ? interviewerTester(project, d) : null;
    const text = maskTimeMarks(d.text); // Zeitmarken nicht als Wörter zählen
    // Sprecherkennungen („Anna:“, „B2:“) gehören nicht zum Gesagten
    const labels = documentSpeakers(d)
      .filter((sp) => sp.contentStart > sp.paragraph.start)
      .map((sp) => [sp.paragraph.start, sp.contentStart] as const);
    let li = 0;
    for (const [a, b] of ranges) {
      const chunk = text.slice(a, b);
      for (const m of chunk.matchAll(WORD_RE)) {
        const pos = a + m.index!;
        if (isI?.(pos)) continue;
        while (li < labels.length && labels[li][1] <= pos) li++;
        if (li < labels.length && pos >= labels[li][0]) continue;
        const raw = m[0];
        if (raw.length < minLength || /^\d+$/.test(raw)) continue;
        const lower = raw.toLowerCase();
        if (stop.has(lower)) continue;
        total++;
        const key = opts.caseSensitive ? raw : lower;
        let w = map.get(key);
        if (!w) map.set(key, (w = { word: key, count: 0, documents: 0, perDocument: {} }));
        w.count++;
        if (!w.perDocument[d.id]) {
          w.perDocument[d.id] = 0;
          w.documents++;
        }
        w.perDocument[d.id]++;
      }
    }
  }
  const words = [...map.values()].sort((x, y) => y.count - x.count || x.word.localeCompare(y.word, 'de'));
  return { words, total };
}

export function wordsCsv(project: Project, words: WordCount[], documentIds: ID[]): string {
  const docs = documentIds.map((id) => project.documents[id]).filter(Boolean);
  return toCsv([
    [t('Wort'), t('Häufigkeit'), t('Dokumente'), ...docs.map((d) => d.name)],
    ...words.map((w) => [w.word, w.count, w.documents, ...docs.map((d) => w.perDocument[d.id] ?? 0)]),
  ]);
}
