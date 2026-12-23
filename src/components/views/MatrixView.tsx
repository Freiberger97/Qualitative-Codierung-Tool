import { useMemo, useState } from 'react';
import { Grid3x3, Download } from 'lucide-react';
import type { ID } from '../../model/types';
import { codeDocumentMatrix } from '../../model/stats';
import { allDocumentsOrdered, sortedGroups, sortedDocuments } from '../../model/projectOps';
import { useStore, select, openRetrieval } from '../../store/store';
import { useViewProject, codePreorder } from '../../store/derived';
import { toCsv } from '../../io/exportCodebook';
import { downloadText, exportName } from '../../io/download';
import { withAlpha } from '../../model/colors';
import { t as tr, tn } from '../../i18n';
import { asButton, onGridKeyDown } from '../keys';

type ColMode = 'document' | 'group' | `var:${string}`;
type ValueMode = 'count' | 'rowPct' | 'colPct' | 'binary';

interface Column {
  key: string;
  label: string;
  docIds: ID[];
}

export function LevelSelect({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <label className="inline-field">
      {tr("Ebenen")}
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        <option value={1}>{tr("nur Hauptkategorien")}</option>
        <option value={2}>{tr("bis Ebene 2")}</option>
        <option value={3}>{tr("bis Ebene 3")}</option>
        <option value={99}>{tr("alle")}</option>
      </select>
    </label>
  );
}

/** Code-Matrix: Häufigkeiten je Code und Dokument / Gruppe / Variablenausprägung. */
export function MatrixView() {
  const project = useViewProject();
  const showNumbers = useStore((s) => s.showNumbers);
  const [level, setLevel] = useState(2);
  const [includeSub, setIncludeSub] = useState(true);
  const [colMode, setColMode] = useState<ColMode>('document');
  const [valueMode, setValueMode] = useState<ValueMode>('count');

  const rows = useMemo(() => codePreorder(project.codes).filter((r) => r.depth < level), [project.codes, level]);

  const columns: Column[] = useMemo(() => {
    if (colMode === 'document') return allDocumentsOrdered(project).map((d) => ({ key: d.id, label: d.name, docIds: [d.id] }));
    if (colMode === 'group') {
      const cols: Column[] = sortedGroups(project).map((g) => ({ key: g.id, label: g.name, docIds: sortedDocuments(project, g.id).map((d) => d.id) }));
      const ungrouped = sortedDocuments(project, null);
      if (ungrouped.length) cols.unshift({ key: '__none__', label: tr("Ohne Gruppe"), docIds: ungrouped.map((d) => d.id) });
      return cols;
    }
    const varName = colMode.slice(4);
    const byValue = new Map<string, ID[]>();
    for (const d of allDocumentsOrdered(project)) {
      const v = d.variables[varName]?.trim() || tr('(leer)');
      if (!byValue.has(v)) byValue.set(v, []);
      byValue.get(v)!.push(d.id);
    }
    return Array.from(byValue.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'de', { numeric: true }))
      .map(([v, ids]) => ({ key: v, label: `${varName}: ${v}`, docIds: ids }));
  }, [project, colMode]);

  const raw = useMemo(() => {
    const allDocs = columns.flatMap((c) => c.docIds);
    const perDoc = codeDocumentMatrix(
      project,
      rows.map((r) => r.code.id),
      allDocs,
      includeSub,
    );
    const docIndex = new Map(allDocs.map((d, i) => [d, i]));
    return perDoc.map((row) => columns.map((c) => c.docIds.reduce((sum, d) => sum + row[docIndex.get(d)!], 0)));
  }, [project, rows, columns, includeSub]);

  const rowTotals = raw.map((r) => r.reduce((a, b) => a + b, 0));
  // Mit Subcodes enthalten die Hauptkategorien bereits alle Unterebenen → nur diese summieren
  const colTotals = columns.map((_, j) => raw.reduce((a, r, i) => a + (!includeSub || rows[i].depth === 0 ? r[j] : 0), 0));
  const value = (i: number, j: number): number => {
    const v = raw[i][j];
    switch (valueMode) {
      case 'rowPct':
        return rowTotals[i] ? (v / rowTotals[i]) * 100 : 0;
      case 'colPct':
        return colTotals[j] ? (v / colTotals[j]) * 100 : 0;
      case 'binary':
        return v > 0 ? 1 : 0;
      default:
        return v;
    }
  };
  let max = 0;
  rows.forEach((_, i) => columns.forEach((_, j) => (max = Math.max(max, value(i, j)))));

  const fmt = (v: number) => (valueMode === 'rowPct' || valueMode === 'colPct' ? `${v.toFixed(0)} %` : valueMode === 'binary' ? (v ? '✓' : '') : String(v));

  const exportCsv = () => {
    const out: (string | number)[][] = [[tr('Code'), ...columns.map((c) => c.label), tr('Gesamt')]];
    rows.forEach((r, i) => out.push([`${'  '.repeat(r.depth)}${r.code.name}`, ...columns.map((_, j) => fmt(value(i, j))), rowTotals[i]]));
    out.push([tr('Gesamt'), ...colTotals, colTotals.reduce((a, b) => a + b, 0)]);
    downloadText(toCsv(out), `${exportName('Code-Matrix', project.name)}.csv`, 'text/csv;charset=utf-8');
  };

  const openCell = (codeId: ID, docIds: ID[]) => {
    openRetrieval({ codeIds: [codeId], includeSubcodes: includeSub, documentIds: docIds });
  };

  return (
    <div className="view">
      <div className="view-toolbar">
        <div className="toolbar-title">
          <Grid3x3 size={18} className="accent" />
          <div>
            <h2>{tr("Code-Matrix")}</h2>
            <span className="muted small">{tr("Wie häufig kommen Codes in welchen Dokumenten vor?")}</span>
          </div>
        </div>
        <div className="toolbar-group">
          <LevelSelect value={level} onChange={setLevel} />
          <label className="inline-field">
            {tr("Spalten")}
            <select value={colMode} onChange={(e) => setColMode(e.target.value as ColMode)}>
              <option value="document">{tr("Dokumente")}</option>
              <option value="group">{tr("Dokumentgruppen")}</option>
              {project.variableNames.map((v) => (
                <option key={v} value={`var:${v}`}>
                  {tr("Variable:")}{' '} {v}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-field">
            {tr("Werte")}
            <select value={valueMode} onChange={(e) => setValueMode(e.target.value as ValueMode)}>
              <option value="count">{tr("Anzahl Segmente")}</option>
              <option value="rowPct">{tr("Zeilenprozent")}</option>
              <option value="colPct">{tr("Spaltenprozent")}</option>
              <option value="binary">{tr("vorhanden ja/nein")}</option>
            </select>
          </label>
          <label className="check small">
            <input type="checkbox" checked={includeSub} onChange={(e) => setIncludeSub(e.target.checked)} />
            <span>{tr("Subcodes einbeziehen")}</span>
          </label>
          <button className="small" onClick={exportCsv}>
            <Download size={14} /> {tr("CSV")}
          </button>
        </div>
      </div>
      <div className="view-scroll pad-view" tabIndex={0}>
        {columns.length === 0 || rows.length === 0 ? (
          <div className="view-empty">
            <p className="muted">{tr("Für die Matrix werden Codes und Dokumente benötigt.")}</p>
          </div>
        ) : (
          <table className="matrix" onKeyDown={onGridKeyDown}>
            <thead>
              <tr>
                <th className="corner">{tr("Codesystem")}</th>
                {columns.map((c) => (
                  <th key={c.key} className="col-head" title={c.label}>
                    <span>{c.label}</span>
                  </th>
                ))}
                <th className="col-head total">
                  <span>Σ</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.code.id} className={`depth-${Math.min(r.depth, 3)}`}>
                  <th className="row-head" style={{ paddingLeft: 8 + r.depth * 16 }} onClick={() => select({ kind: 'code', id: r.code.id })}>
                    <span className="swatch" style={{ background: r.code.color }} />
                    {showNumbers && <span className="code-number">{r.number}</span>}
                    <span className="row-name" {...asButton()}>
                      {r.code.name}
                    </span>
                  </th>
                  {columns.map((c, j) => {
                    const v = value(i, j);
                    const size = max ? Math.max(v > 0 ? 6 : 0, Math.sqrt(v / max) * 26) : 0;
                    return (
                      <td
                        key={c.key}
                        className={v ? 'has' : ''}
                        title={tn("{1} × {2}: {0} Segment", "{1} × {2}: {0} Segmente", raw[i][j], [r.code.name, c.label])}
                        onClick={() => raw[i][j] && openCell(r.code.id, c.docIds)}
                      >
                        <span
                          className="cell"
                          {...(raw[i][j] ? { ...asButton(-1), 'aria-label': tn("{1} × {2}: {0} Segment", "{1} × {2}: {0} Segmente", raw[i][j], [r.code.name, c.label]) } : {})}
                        >
                          <span className="square" style={{ width: size, height: size, background: withAlpha(r.code.color, 0.85) }} />
                          <span className="cell-num">{v ? fmt(v) : ''}</span>
                        </span>
                      </td>
                    );
                  })}
                  <td className="total">{rowTotals[i]}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th className="row-head">Σ</th>
                {colTotals.map((t, j) => (
                  <td key={j} className="total">
                    {t}
                  </td>
                ))}
                <td className="total">{colTotals.reduce((a, b) => a + b, 0)}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </div>
  );
}
