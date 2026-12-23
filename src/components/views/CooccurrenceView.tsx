import { useMemo, useState } from 'react';
import { GitMerge, Download, Crosshair } from 'lucide-react';
import type { ID, Segment } from '../../model/types';
import { codeScopes, cooccurrenceMatrix, segmentsByDocument, type CooccurrenceMode } from '../../model/stats';
import { overlaps, paragraphAt, paragraphLabel, splitParagraphs } from '../../model/segments';
import { allDocumentsOrdered } from '../../model/projectOps';
import { useStore, showSegment, select } from '../../store/store';
import { useViewProject, codePreorder } from '../../store/derived';
import { toCsv } from '../../io/exportCodebook';
import { downloadText, exportName } from '../../io/download';
import { LevelSelect } from './MatrixView';
import { t, tn } from '../../i18n';
import { asButton, onGridKeyDown } from '../keys';

/** Code-Relationen: Wie oft treten zwei Codes an derselben Stelle auf? */
export function CooccurrenceView() {
  const project = useViewProject();
  const showNumbers = useStore((s) => s.showNumbers);
  const [level, setLevel] = useState(1);
  const [includeSub, setIncludeSub] = useState(true);
  const [mode, setMode] = useState<CooccurrenceMode>('overlap');
  const [hideEmpty, setHideEmpty] = useState(false);
  const [chosen, setCell] = useState<{ a: ID; b: ID } | null>(null);
  // Wird einer der beiden Codes gelöscht, schließt sich die Liste
  const cell = chosen && project.codes[chosen.a] && project.codes[chosen.b] ? chosen : null;

  const allRows = useMemo(() => codePreorder(project.codes).filter((r) => r.depth < level), [project.codes, level]);
  const docIds = useMemo(() => allDocumentsOrdered(project).map((d) => d.id), [project]);
  const fullMatrix = useMemo(
    () => cooccurrenceMatrix(project, allRows.map((r) => r.code.id), docIds, includeSub, mode),
    [project, allRows, docIds, includeSub, mode],
  );
  const keep = allRows.map((_, i) => !hideEmpty || fullMatrix[i].some((v, j) => j !== i && v > 0));
  const rows = allRows.filter((_, i) => keep[i]);
  const idxMap = allRows.map((_, i) => i).filter((i) => keep[i]);
  const m = idxMap.map((i) => idxMap.map((j) => fullMatrix[i][j]));
  let max = 0;
  m.forEach((r, i) => r.forEach((v, j) => i !== j && (max = Math.max(max, v))));

  const pairs = useMemo(() => {
    if (!cell) return [];
    const scopes = codeScopes(project, [cell.a, cell.b], includeSub);
    const sa = scopes.get(cell.a)!;
    const sb = scopes.get(cell.b)!;
    const out: { a: Segment; b: Segment }[] = [];
    for (const [docId, segs] of segmentsByDocument(project.segments)) {
      const doc = project.documents[docId];
      if (!doc) continue;
      const paras = mode === 'paragraph' ? splitParagraphs(doc.text) : [];
      const rng = (s: Segment) =>
        mode === 'paragraph' ? { start: paragraphAt(paras, s.start), end: paragraphAt(paras, Math.max(s.start, s.end - 1)) + 1 } : s;
      const as = segs.filter((s) => sa.has(s.codeId));
      const bs = segs.filter((s) => sb.has(s.codeId));
      // dasselbe Segmentpaar nur einmal: Bei Ober × Unter stehen Segmente in beiden Listen
      const seen = new Set<string>();
      for (const a of as)
        for (const b of bs) {
          if (a.id === b.id || !overlaps(rng(a), rng(b))) continue;
          const id = a.id < b.id ? `${a.id} ${b.id}` : `${b.id} ${a.id}`;
          if (seen.has(id)) continue;
          seen.add(id);
          out.push({ a, b });
        }
    }
    return out;
  }, [cell, project, includeSub, mode]);

  const exportCsv = () => {
    const out: (string | number)[][] = [['', ...rows.map((r) => r.code.name)]];
    rows.forEach((r, i) => out.push([r.code.name, ...m[i]]));
    downloadText(toCsv(out), `${exportName('Code-Überschneidungen', project.name)}.csv`, 'text/csv;charset=utf-8');
  };

  return (
    <div className="view">
      <div className="view-toolbar">
        <div className="toolbar-title">
          <GitMerge size={18} className="accent" />
          <div>
            <h2>{t("Code-Überschneidungen")}</h2>
            <span className="muted small">{t("Welche Codes treten gemeinsam an denselben Textstellen auf?")}</span>
          </div>
        </div>
        <div className="toolbar-group">
          <LevelSelect value={level} onChange={setLevel} />
          <div className="segmented">
            <button className={mode === 'overlap' ? 'active' : ''} onClick={() => setMode('overlap')} title={t("Segmente überlappen sich")}>
              {t("Überlappung")}
            </button>
            <button className={mode === 'paragraph' ? 'active' : ''} onClick={() => setMode('paragraph')} title={t("Segmente liegen im selben Absatz")}>
              {t("gleicher Absatz")}
            </button>
          </div>
          <label className="check small">
            <input type="checkbox" checked={includeSub} onChange={(e) => setIncludeSub(e.target.checked)} />
            <span>{t("Subcodes einbeziehen")}</span>
          </label>
          <label className="check small">
            <input type="checkbox" checked={hideEmpty} onChange={(e) => setHideEmpty(e.target.checked)} />
            <span>{t("Codes ohne Überschneidung ausblenden")}</span>
          </label>
          <button className="small" onClick={exportCsv}>
            <Download size={14} /> {t("CSV")}
          </button>
        </div>
      </div>
      <div className="view-scroll pad-view" tabIndex={0}>
        {rows.length < 2 ? (
          <div className="view-empty">
            <p className="muted">{t("Mindestens zwei Codes werden benötigt.")}</p>
          </div>
        ) : (
          <table className="matrix cooc" onKeyDown={onGridKeyDown}>
            <thead>
              <tr>
                <th className="corner" />
                {rows.map((r) => (
                  <th key={r.code.id} className="col-head" title={r.code.name}>
                    <span>
                      <i className="swatch" style={{ background: r.code.color }} /> <b>{r.code.name}</b>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.code.id}>
                  <th className="row-head" style={{ paddingLeft: 8 + r.depth * 16 }} onClick={() => select({ kind: 'code', id: r.code.id })}>
                    <span className="swatch" style={{ background: r.code.color }} />
                    {showNumbers && <span className="code-number">{r.number}</span>}
                    <span className="row-name" {...asButton()}>
                      {r.code.name}
                    </span>
                  </th>
                  {rows.map((c, j) => {
                    const v = m[i][j];
                    const diag = i === j;
                    const active = cell && cell.a === r.code.id && cell.b === c.code.id;
                    const intensity = !diag && max ? v / max : 0;
                    return (
                      <td
                        key={c.code.id}
                        className={`heat ${diag ? 'diag' : ''} ${active ? 'active' : ''} ${v && !diag ? 'has' : ''}`}
                        style={!diag && v ? { background: `rgba(61, 90, 128, ${0.1 + intensity * 0.75})`, color: intensity > 0.5 ? '#fff' : undefined } : undefined}
                        title={diag ? t("{0}: {1} Segmente", [r.code.name, v]) : `${r.code.name} × ${c.code.name}: ${v}`}
                        onClick={() => !diag && v && setCell({ a: r.code.id, b: c.code.id })}
                      >
                        {v && !diag ? (
                          <span className="cell" {...asButton(-1)} aria-label={`${r.code.name} × ${c.code.name}: ${v}`}>
                            {v}
                          </span>
                        ) : (
                          v || ''
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {cell && (
          <section className="cooc-detail">
            <div className="row-between">
              <h3>
                <span className="swatch" style={{ background: project.codes[cell.a]?.color }} /> {project.codes[cell.a]?.name} ×{' '}
                <span className="swatch" style={{ background: project.codes[cell.b]?.color }} /> {project.codes[cell.b]?.name}
                <span className="muted small"> · {tn("{0} Stelle", "{0} Stellen", pairs.length)}</span>
              </h3>
              <button className="link small" onClick={() => setCell(null)}>
                {t("schließen")}
              </button>
            </div>
            <div className="seg-list">
              {pairs.slice(0, 200).map(({ a, b }) => {
                const d = project.documents[a.documentId];
                const start = Math.min(a.start, b.start);
                const end = Math.max(a.end, b.end);
                return (
                  <div key={`${a.id}-${b.id}`} className="seg-card" {...asButton()} onClick={() => showSegment(a.id)}>
                    <div className="seg-meta">
                      <span className="muted">
                        {d.name}, {paragraphLabel(splitParagraphs(d.text), start, end)}
                      </span>
                      <span className="seg-actions">
                        <Crosshair size={14} />
                      </span>
                    </div>
                    <div className="seg-text">
                      {d.text.slice(start, end).length > 600 ? `${d.text.slice(start, start + 600)}…` : d.text.slice(start, end)}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
