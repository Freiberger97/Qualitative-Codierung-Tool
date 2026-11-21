import type { ID, Project, Segment } from '../model/types';
import { preorder, getPath, buildIndex } from '../model/codeTree';
import { codeFrequencies } from '../model/stats';
import { paragraphLabel, splitParagraphs } from '../model/segments';
import { toOutlineText, type OutlineSource } from '../model/outline';
import { coderName } from '../model/coders';
import { getSummary } from '../model/summaries';
import { findTimeMarks, formatClock, readableRange, segmentTimeRange } from '../model/timecodes';

/** Aufnahmezeit eines Segments als Text („1:23–1:40“), leer ohne Zeitmarken */
function segTime(text: string, start: number, end: number): { from: string; to: string } | null {
  const marks = findTimeMarks(text);
  if (!marks.length) return null;
  const r = segmentTimeRange(marks, start, end);
  return { from: formatClock(r.from), to: r.to === null ? '' : formatClock(r.to) };
}

/** Export des Kategoriensystems / Codierleitfadens in verschiedenen Formaten. */

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function para(s: string): string {
  return escHtml(s.trim()).replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>');
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: (string | number)[][]): string {
  // BOM + Semikolon für deutsches Excel
  return '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
}

export function codebookMarkdown(project: Project): string {
  const idx = buildIndex(project.codes);
  const freq = codeFrequencies(project, idx);
  const lines: string[] = [`# Codierleitfaden: ${project.name}`, ''];
  if (project.memo.trim()) lines.push(project.memo.trim(), '');
  for (const r of preorder(project.codes, idx)) {
    const c = r.code;
    const h = '#'.repeat(Math.min(6, r.depth + 2));
    lines.push(`${h} ${r.number} ${c.name}`, '');
    if (c.description.trim()) lines.push(`**Definition:** ${c.description.trim()}`, '');
    if (c.anchorExamples.trim()) lines.push(`**Ankerbeispiel(e):**`, '', ...c.anchorExamples.trim().split('\n').map((l) => `> ${l}`), '');
    if (c.codingRules.trim()) lines.push(`**Kodierregeln:** ${c.codingRules.trim()}`, '');
    const f = freq.get(c.id);
    if (f) lines.push(`*Codierte Segmente: ${f.own}${r.hasChildren ? ` (inkl. Subcodes: ${f.total})` : ''} · Dokumente: ${f.docsTotal}*`, '');
  }
  return lines.join('\n');
}

export interface CodebookHtmlOptions {
  forWord?: boolean;
  includeMemos?: boolean;
}

export function codebookHtml(project: Project, opts: CodebookHtmlOptions = {}): string {
  const idx = buildIndex(project.codes);
  const freq = codeFrequencies(project, idx);
  const rows = preorder(project.codes, idx)
    .map((r) => {
      const c = r.code;
      const f = freq.get(c.id);
      const weight = r.depth === 0 ? 'font-weight:700;' : r.depth === 1 ? 'font-weight:600;' : '';
      return `<tr>
  <td class="nr">${r.number}</td>
  <td style="padding-left:${6 + r.depth * 14}px;${weight}"><span class="sw" style="background:${c.color}"></span>${escHtml(c.name)}</td>
  <td><p>${para(c.description)}</p></td>
  <td class="anchor"><p>${para(c.anchorExamples)}</p></td>
  <td><p>${para(c.codingRules)}</p></td>
  ${opts.includeMemos ? `<td><p>${para(c.memo)}</p></td>` : ''}
  <td class="n">${f ? (r.hasChildren ? `${f.own} (${f.total})` : f.own) : 0}</td>
</tr>`;
    })
    .join('\n');
  const wordHead = opts.forWord
    ? `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">`
    : '<html lang="de">';
  return `<!doctype html>
${wordHead}
<head>
<meta charset="utf-8">
<title>Codierleitfaden – ${escHtml(project.name)}</title>
<style>
  @page { size: A4 landscape; margin: 1.5cm; }
  body { font-family: Calibri, "Segoe UI", Arial, sans-serif; font-size: 10.5pt; color: #1b1f24; margin: 24px; }
  h1 { font-size: 18pt; margin: 0 0 4px; }
  .meta { color: #667085; margin: 0 0 16px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #c9ced6; padding: 5px 6px; vertical-align: top; text-align: left; }
  th { background: #eef1f5; font-weight: 600; }
  td p { margin: 0 0 4px; }
  td.nr, td.n { white-space: nowrap; color: #444; }
  td.n { text-align: right; }
  td.anchor { font-style: italic; }
  .sw { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 6px; vertical-align: baseline; }
  tr { page-break-inside: avoid; }
</style>
</head>
<body>
<h1>Codierleitfaden</h1>
<p class="meta">${escHtml(project.name)} · ${Object.keys(project.codes).length} Kategorien · Stand ${new Date().toLocaleDateString('de-DE')}</p>
${project.memo.trim() ? `<p>${para(project.memo)}</p>` : ''}
<table>
<thead><tr><th>Nr.</th><th>Kategorie</th><th>Definition</th><th>Ankerbeispiel(e)</th><th>Kodierregeln / Abgrenzung</th>${opts.includeMemos ? '<th>Memo</th>' : ''}<th>n</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</body>
</html>`;
}

export function codebookCsv(project: Project): string {
  const idx = buildIndex(project.codes);
  const freq = codeFrequencies(project, idx);
  const rows: (string | number)[][] = [
    ['Nr', 'Ebene', 'Code', 'Pfad', 'Definition', 'Ankerbeispiele', 'Kodierregeln', 'Memo', 'Farbe', 'Segmente', 'Segmente inkl. Subcodes', 'Dokumente'],
  ];
  for (const r of preorder(project.codes, idx)) {
    const c = r.code;
    const f = freq.get(c.id);
    rows.push([
      r.number,
      r.depth + 1,
      c.name,
      getPath(project.codes, c.id, ' > '),
      c.description,
      c.anchorExamples,
      c.codingRules,
      c.memo,
      c.color,
      f?.own ?? 0,
      f?.total ?? 0,
      f?.docsTotal ?? 0,
    ]);
  }
  return toCsv(rows);
}

export function codebookOutline(project: Project, withDescription = false): string {
  const idx = buildIndex(project.codes);
  const walk = (parentId: ID | null): OutlineSource[] =>
    (idx.children.get(parentId ?? '__root__') ?? []).map((c) => ({ name: c.name, description: c.description, children: walk(c.id) }));
  return toOutlineText(walk(null), withDescription);
}

/* ------------------------------------------------------------------ */
/* Segment-Export                                                      */
/* ------------------------------------------------------------------ */

export function segmentsCsv(project: Project, segments: Segment[]): string {
  const paraCache = new Map<ID, ReturnType<typeof splitParagraphs>>();
  const rows: (string | number)[][] = [['Dokument', 'Fundstelle', 'Code', 'Codepfad', 'Segment', 'Kommentar', 'Gewicht', 'Codiert von', 'Anfang', 'Ende', 'Aufnahme von', 'Aufnahme bis']];
  for (const s of segments) {
    const d = project.documents[s.documentId];
    const c = project.codes[s.codeId];
    if (!d || !c) continue;
    let paras = paraCache.get(d.id);
    if (!paras) paraCache.set(d.id, (paras = splitParagraphs(d.text)));
    rows.push([
      d.name,
      paragraphLabel(paras, s.start, s.end),
      c.name,
      getPath(project.codes, c.id, ' > '),
      readableRange(d.text, s.start, s.end),
      s.comment,
      s.weight ?? '',
      coderName(project, s.coderId),
      s.start,
      s.end,
      segTime(d.text, s.start, s.end)?.from ?? '',
      segTime(d.text, s.start, s.end)?.to ?? '',
    ]);
  }
  return toCsv(rows);
}

export function segmentsHtml(project: Project, segments: Segment[], title: string): string {
  const paraCache = new Map<ID, ReturnType<typeof splitParagraphs>>();
  const items = segments
    .map((s) => {
      const d = project.documents[s.documentId];
      const c = project.codes[s.codeId];
      if (!d || !c) return '';
      let paras = paraCache.get(d.id);
      if (!paras) paraCache.set(d.id, (paras = splitParagraphs(d.text)));
      const time = segTime(d.text, s.start, s.end);
      const timeLabel = time ? ` · Aufnahme ${time.from}${time.to ? `–${time.to}` : ''}` : '';
      return `<div class="seg" style="border-left-color:${c.color}">
  <div class="src"><b>${escHtml(getPath(project.codes, c.id))}</b> · ${escHtml(d.name)}, ${paragraphLabel(paras, s.start, s.end)}${timeLabel}${s.weight !== undefined ? ` · Gewicht ${s.weight}` : ''}</div>
  <div class="txt">${para(readableRange(d.text, s.start, s.end))}</div>
  ${s.comment.trim() ? `<div class="cmt">Kommentar: ${para(s.comment)}</div>` : ''}
</div>`;
    })
    .join('\n');
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${escHtml(title)}</title>
<style>
body{font-family:Calibri,"Segoe UI",Arial,sans-serif;font-size:11pt;margin:24px;color:#1b1f24}
h1{font-size:16pt} .seg{border-left:4px solid #999;padding:6px 10px;margin:0 0 12px;page-break-inside:avoid}
.src{font-size:9pt;color:#555;margin-bottom:4px}.txt{white-space:normal}.cmt{font-size:9.5pt;color:#555;margin-top:4px;font-style:italic}
</style></head><body><h1>${escHtml(title)}</h1><p>${segments.length} Segmente · ${escHtml(project.name)} · ${new Date().toLocaleDateString('de-DE')}</p>
${items}
</body></html>`;
}

/* ------------------------------------------------------------------ */
/* Themenmatrix (Fallzusammenfassungen)                                */
/* ------------------------------------------------------------------ */

export interface SummaryTableOptions {
  documentIds: ID[];
  codeIds: ID[];
  /** Spalte „Fall gesamt“ */
  withCase: boolean;
  /** Dokumentvariablen als zusätzliche Spalten */
  withVariables: boolean;
}

function summaryHeader(project: Project, o: SummaryTableOptions): string[] {
  return [
    'Fall',
    ...(o.withVariables ? project.variableNames : []),
    ...o.codeIds.map((id) => getPath(project.codes, id, ' > ')),
    ...(o.withCase ? ['Fall gesamt'] : []),
  ];
}

/** Themenmatrix als Tabelle: Zeilen = Fälle, Spalten = Kategorien, Zellen = Zusammenfassungen. */
export function summaryTableCsv(project: Project, o: SummaryTableOptions): string {
  const rows: string[][] = [summaryHeader(project, o)];
  for (const d of o.documentIds.map((id) => project.documents[id]).filter(Boolean)) {
    rows.push([
      d.name,
      ...(o.withVariables ? project.variableNames.map((v) => d.variables[v] ?? '') : []),
      ...o.codeIds.map((c) => getSummary(project, d.id, c)),
      ...(o.withCase ? [getSummary(project, d.id, null)] : []),
    ]);
  }
  return toCsv(rows);
}

export function summaryTableHtml(project: Project, o: SummaryTableOptions): string {
  const head = summaryHeader(project, o)
    .map((h) => `<th>${escHtml(h)}</th>`)
    .join('');
  const body = o.documentIds
    .map((id) => project.documents[id])
    .filter(Boolean)
    .map((d) => {
      const cells = [
        `<th>${escHtml(d.name)}</th>`,
        ...(o.withVariables ? project.variableNames.map((v) => `<td>${escHtml(d.variables[v] ?? '')}</td>`) : []),
        ...o.codeIds.map((c) => `<td>${para(getSummary(project, d.id, c))}</td>`),
        ...(o.withCase ? [`<td>${para(getSummary(project, d.id, null))}</td>`] : []),
      ];
      return `<tr>${cells.join('')}</tr>`;
    })
    .join('\n');
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Themenmatrix – ${escHtml(project.name)}</title>
<style>
body{font-family:Calibri,"Segoe UI",Arial,sans-serif;font-size:10.5pt;margin:24px;color:#1b1f24}
h1{font-size:16pt} table{border-collapse:collapse;width:100%} th,td{border:1px solid #c8ced6;padding:6px 8px;vertical-align:top;text-align:left}
thead th{background:#eef1f5} tbody th{background:#f7f8fa;white-space:nowrap} p{margin:0 0 4px}
@page{size:landscape}
</style></head><body><h1>Themenmatrix: ${escHtml(project.name)}</h1>
<p>Fallbezogene thematische Zusammenfassungen · ${new Date().toLocaleDateString('de-DE')}</p>
<table><thead><tr>${head}</tr></thead><tbody>
${body}
</tbody></table></body></html>`;
}
