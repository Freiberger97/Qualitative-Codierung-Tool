import type { ID, Project, Segment } from '../model/types';
import { getPath, preorder } from '../model/codeTree';
import { splitParagraphs, trimRange } from '../model/segments';
import { coderName } from '../model/coders';
import { findTimeMarks, formatClock } from '../model/timecodes';
import { safeColor } from '../model/colors';
import { EXPORT_CSP } from './download';
import { t, getLang, locale } from '../i18n';

/**
 * Ein Dokument mit seinen Codierungen als lesbares Dokument (Word oder HTML):
 * links der Text mit farbig hinterlegten Stellen und nummerierten Klammern,
 * rechts je Absatz die dort beginnenden Codierungen mit Code, Person, Gewicht
 * und Kommentar. Für Anhänge, Besprechungen im Team und die Rückmeldung an
 * Betreuende – ohne dass diese das Programm brauchen.
 */

export interface CodedDocumentOptions {
  forWord?: boolean;
  /** Kommentare zu den Codierungen mit ausgeben (Standard: ja) */
  comments?: boolean;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Helle Fassung einer Codefarbe als Texthintergrund (Schrift bleibt lesbar, auch im Druck) */
export function tint(color: string, amount = 0.72): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color.trim()) ?? /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color.trim());
  if (!m) return '#eef1f5';
  const ch = (h: string) => parseInt(h.length === 1 ? h + h : h, 16);
  const mix = (v: number) => Math.round(v + (255 - v) * amount)
    .toString(16)
    .padStart(2, '0');
  return `#${mix(ch(m[1]))}${mix(ch(m[2]))}${mix(ch(m[3]))}`;
}

interface Numbered {
  seg: Segment;
  n: number;
}

export function codedDocumentHtml(project: Project, documentId: ID, opts: CodedDocumentOptions = {}): string {
  const doc = project.documents[documentId];
  if (!doc) return '';
  const text = doc.text;
  const withComments = opts.comments !== false;
  // Grenzen ohne Leerraum am Rand: Ein Segment, das samt Absatzende codiert wurde (etwa aus anderen
  // Programmen über REFI-QDA), schließt seine Klammer so am letzten Wort statt nirgends.
  const segs: Numbered[] = Object.values(project.segments)
    .filter((s) => s.documentId === documentId && project.codes[s.codeId] && s.end > s.start)
    .map((s) => {
      const [start, end] = trimRange(text, s.start, s.end);
      return { ...s, start, end };
    })
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id))
    .map((seg, i) => ({ seg, n: i + 1 }));
  const marks = findTimeMarks(text);
  const coders = new Set(segs.map((x) => x.seg.coderId ?? ''));
  const showCoder = coders.size > 1;
  const color = (s: Segment) => safeColor(project.codes[s.codeId].color);
  const bracket = (x: Numbered, open: boolean) =>
    `<span class="mk" style="color:${color(x.seg)}">${open ? `[${x.n}` : `${x.n}]`}</span>`;

  const rows: string[] = [];
  for (const p of splitParagraphs(text)) {
    const inPara = segs.filter((x) => x.seg.start < p.end && x.seg.end > p.start);
    const paraMarks = marks.filter((m) => m.start < p.end && m.end > p.start);
    // Schnittstellen: Absatzgrenzen, Anfang/Ende der Codierungen und der Zeitmarken
    const cuts = new Set<number>([p.start, p.end]);
    for (const x of inPara) {
      cuts.add(Math.max(p.start, x.seg.start));
      cuts.add(Math.min(p.end, x.seg.end));
    }
    for (const m of paraMarks) {
      cuts.add(Math.max(p.start, m.start));
      cuts.add(Math.min(p.end, m.end));
    }
    const points = [...cuts].sort((a, b) => a - b);
    let html = '';
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      // schließende Klammern vor öffnenden; zuletzt geöffnete zuerst schließen
      for (const x of inPara.filter((y) => y.seg.end === a).sort((u, v) => v.n - u.n)) html += bracket(x, false);
      for (const x of inPara.filter((y) => y.seg.start === a)) html += bracket(x, true);
      const b = points[i + 1];
      if (b === undefined || b <= a) continue;
      const mark = paraMarks.find((m) => m.start <= a && m.end >= b);
      const active = inPara.filter((x) => x.seg.start <= a && x.seg.end >= b);
      // die engste (kürzeste) Codierung bestimmt die Farbe
      const top = active.length ? active.reduce((u, v) => (v.seg.end - v.seg.start < u.seg.end - u.seg.start ? v : u)) : null;
      const piece = mark ? `<span class="tm">[${formatClock(mark.t)}]</span>` : esc(text.slice(a, b));
      html += top ? `<span style="background-color:${tint(color(top.seg))}">${piece}</span>` : piece;
    }
    const notes = inPara
      .filter((x) => x.seg.start >= p.start)
      .map((x) => {
        const s = x.seg;
        const extra = [
          showCoder ? coderName(project, s.coderId) : '',
          s.weight !== undefined ? t('Gewicht {0}', [s.weight]) : '',
        ].filter(Boolean);
        return `<p class="cd"><span class="mk" style="color:${color(s)}">[${x.n}]</span> <span class="sw" style="background-color:${color(s)}">&nbsp;</span> ${esc(getPath(project.codes, s.codeId))}${
          extra.length ? ` <span class="x">(${esc(extra.join(' · '))})</span>` : ''
        }${withComments && s.comment.trim() ? `<br><span class="cm">${esc(s.comment.trim())}</span>` : ''}</p>`;
      })
      .join('');
    rows.push(`<tr><td class="nr">${p.index + 1}</td><td class="tx">${html || '&nbsp;'}</td><td class="cds">${notes || '&nbsp;'}</td></tr>`);
  }

  // Legende: verwendete Codes in Baumreihenfolge mit Häufigkeit
  const counts = new Map<ID, number>();
  for (const x of segs) counts.set(x.seg.codeId, (counts.get(x.seg.codeId) ?? 0) + 1);
  const legend = preorder(project.codes)
    .filter((r) => counts.has(r.code.id))
    .map((r) => `<span class="lg"><span class="sw" style="background-color:${safeColor(r.code.color)}">&nbsp;</span> ${esc(`${r.number} ${getPath(project.codes, r.code.id)}`)} (${counts.get(r.code.id)})</span>`)
    .join(' ');
  const variables = project.variableNames
    .filter((v) => (doc.variables[v] ?? '').trim())
    .map((v) => `${esc(v)}: ${esc(doc.variables[v])}`)
    .join(' · ');
  const head = opts.forWord
    ? `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">`
    : `<html lang="${getLang()}">`;
  return `<!doctype html>
${head}
<head>
<meta charset="utf-8">
${EXPORT_CSP}
<title>${esc(t('{0} – codiert', [doc.name]))}</title>
<style>
  @page { size: A4; margin: 1.8cm 1.5cm; }
  body { font-family: Calibri, "Segoe UI", Arial, sans-serif; font-size: 10.5pt; color: #1b1f24; margin: 24px; line-height: 1.45; }
  h1 { font-size: 16pt; margin: 0 0 4px; }
  .meta { color: #5b6472; margin: 0 0 6px; }
  .legend { margin: 10px 0 14px; font-size: 9.5pt; }
  .lg { white-space: nowrap; margin-right: 12px; }
  table { border-collapse: collapse; width: 100%; }
  td { border-top: 1px solid #d5dae1; padding: 5px 6px; vertical-align: top; }
  td.nr { width: 4%; color: #5b6472; text-align: right; font-size: 9pt; white-space: nowrap; }
  td.tx { width: 64%; }
  td.cds { width: 32%; font-size: 9pt; border-left: 1px solid #d5dae1; }
  p.cd { margin: 0 0 4px; }
  .mk { font-size: 8pt; font-weight: 700; vertical-align: super; }
  .sw { display: inline-block; width: 9px; height: 9px; font-size: 6pt; line-height: 9px; }
  .tm { color: #5b6472; font-size: 8.5pt; }
  .x { color: #5b6472; }
  .cm { font-style: italic; color: #333; }
  tr { page-break-inside: avoid; }
</style>
</head>
<body>
<h1>${esc(doc.name)}</h1>
<p class="meta">${esc(t('{0} · {1} Codierungen · Stand {2}', [project.name, segs.length, new Date().toLocaleDateString(locale())]))}</p>
${variables ? `<p class="meta">${variables}</p>` : ''}
${doc.memo.trim() ? `<p><strong>${esc(t('Memo'))}:</strong> ${esc(doc.memo.trim()).replace(/\n/g, '<br>')}</p>` : ''}
${legend ? `<p class="legend">${legend}</p>` : ''}
<table>
<tbody>
${rows.join('\n')}
</tbody>
</table>
<p class="meta" style="margin-top:12px">${esc(t('Die Klammern [n … n] zeigen Anfang und Ende jeder Codierung; rechts steht, welcher Code dazugehört.'))}</p>
</body>
</html>`;
}
