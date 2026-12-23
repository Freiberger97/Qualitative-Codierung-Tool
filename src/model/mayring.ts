import type { ID, Project, Segment } from './types';
import { EXPORT_CSP } from '../io/download';
import { addCode } from './projectOps';
import { findSibling, getPath } from './codeTree';
import { paragraphLabel, segmentAdder, splitParagraphs } from './segments';
import { toCsv } from './csv';
import { t, getLang } from '../i18n';
import { readableRange } from './timecodes';

/**
 * Zusammenfassende Inhaltsanalyse nach Mayring: Jede Analyseeinheit wird
 * paraphrasiert (Z1), auf das Abstraktionsniveau generalisiert (Z2) und
 * reduziert (Z3/Z4). Gleichlautende Reduktionen bilden induktive Kategorien.
 */

export type AnalysisField = 'paraphrase' | 'generalization' | 'reduction';

export interface ReductionCategory {
  label: string;
  segments: Segment[];
  generalizations: string[];
}

export function reductionCategories(segments: Segment[]): ReductionCategory[] {
  const map = new Map<string, ReductionCategory>();
  for (const s of segments) {
    const label = s.reduction?.trim();
    if (!label) continue;
    const key = label.toLowerCase();
    let c = map.get(key);
    if (!c) map.set(key, (c = { label, segments: [], generalizations: [] }));
    c.segments.push(s);
    const g = s.generalization?.trim();
    if (g && !c.generalizations.includes(g)) c.generalizations.push(g);
  }
  return [...map.values()].sort((a, b) => b.segments.length - a.segments.length || a.label.localeCompare(b.label, 'de'));
}

/**
 * Legt je Reduktion einen Code unter `parentId` an (bzw. nutzt einen
 * gleichnamigen) und codiert die zugehörigen Stellen damit (für Immer-Drafts).
 */
export function reductionToCodes(
  p: Project,
  segmentIds: ID[],
  parentId: ID | null,
  coderId?: ID,
): { created: number; coded: number } {
  let created = 0;
  let coded = 0;
  const segs = segmentIds.map((id) => p.segments[id]).filter(Boolean);
  for (const cat of reductionCategories(segs)) {
    let code = findSibling(p.codes, parentId, cat.label);
    if (!code) {
      code = addCode(p, {
        name: cat.label,
        parentId,
        description: cat.generalizations.length ? t('Aus der Reduktion (Mayring). Generalisierungen: {0}', [cat.generalizations.join('; ')]) : t('Aus der Reduktion (Mayring).'),
      });
      created++;
    }
    const add = segmentAdder(p.segments);
    for (const s of cat.segments) if (add(s.documentId, code.id, s.start, s.end, '', coderId)) coded++;
  }
  return { created, coded };
}

function rows(project: Project, segments: Segment[]) {
  const paraCache = new Map<ID, ReturnType<typeof splitParagraphs>>();
  return segments
    .filter((s) => project.documents[s.documentId] && project.codes[s.codeId])
    .map((s) => {
      const d = project.documents[s.documentId];
      let paras = paraCache.get(d.id);
      if (!paras) paraCache.set(d.id, (paras = splitParagraphs(d.text)));
      return {
        fall: d.name,
        stelle: paragraphLabel(paras, s.start, s.end),
        code: getPath(project.codes, s.codeId, ' > '),
        text: readableRange(d.text, s.start, s.end),
        paraphrase: s.paraphrase ?? '',
        generalization: s.generalization ?? '',
        reduction: s.reduction ?? '',
      };
    });
}

export function mayringCsv(project: Project, segments: Segment[]): string {
  return toCsv([
    [t('Fall'), t('Fundstelle'), t('Code'), t('Textstelle'), t('Paraphrase'), t('Generalisierung'), t('Reduktion')],
    ...rows(project, segments).map((r) => [r.fall, r.stelle, r.code, r.text, r.paraphrase, r.generalization, r.reduction]),
  ]);
}

export function mayringHtml(project: Project, segments: Segment[], title: string): string {
  const e = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
  const cats = reductionCategories(segments);
  const trs = rows(project, segments)
    .map((r) => `<tr><td>${e(r.fall)}<br><small>${e(r.stelle)}</small></td><td>${e(r.text)}</td><td>${e(r.paraphrase)}</td><td>${e(r.generalization)}</td><td>${e(r.reduction)}</td></tr>`)
    .join('\n');
  const catList = cats.map((c) => `<li><b>${e(c.label)}</b> (${c.segments.length})${c.generalizations.length ? `: ${e(c.generalizations.join('; '))}` : ''}</li>`).join('');
  return `<!doctype html><html lang="${getLang()}"><head><meta charset="utf-8">${EXPORT_CSP}<title>${e(title)}</title>
<style>body{font-family:Calibri,"Segoe UI",Arial,sans-serif;font-size:10.5pt;margin:24px}table{border-collapse:collapse;width:100%}
th,td{border:1px solid #c8ced6;padding:5px 7px;vertical-align:top;text-align:left}th{background:#eef1f5}small{color:#666}@page{size:landscape}</style>
</head><body><h1>${e(title)}</h1>${project.abstractionLevel ? `<p><b>${e(t('Abstraktionsniveau'))}:</b> ${e(project.abstractionLevel)}</p>` : ''}
<table><thead><tr><th>${t('Fall')}</th><th>${t('Textstelle')}</th><th>${t('Paraphrase')}</th><th>${t('Generalisierung')}</th><th>${t('Reduktion')}</th></tr></thead><tbody>
${trs}
</tbody></table>${cats.length ? `<h2>${e(t('Kategorien aus der Reduktion'))}</h2><ul>${catList}</ul>` : ''}</body></html>`;
}
