import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Table2, Download, ChevronUp, ChevronDown, Crosshair, ListPlus, Columns3, FileText, Sparkles } from 'lucide-react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import type { ID } from '../../model/types';
import { getPath } from '../../model/codeTree';
import { paragraphLabel, splitParagraphs } from '../../model/segments';
import { allDocumentsOrdered, sortedGroups } from '../../model/projectOps';
import { summaryKey, thematicCells, getSummary } from '../../model/summaries';
import { showSegment, select, useStore } from '../../store/store';
import { useViewProject, codePreorder } from '../../store/derived';
import * as A from '../../store/actions';
import { loadUiPref, saveUiPref } from '../../io/persistence';
import { summaryTableCsv, summaryTableHtml } from '../../io/exportCodebook';
import { downloadText, exportName } from '../../io/download';
import { openMenuAt } from '../common/Menu';
import { AutoTextarea } from '../common/AutoTextarea';
import { WeightBadge } from '../common/WeightInput';
import { CoderBadge } from '../collab/CoderMenu';
import { t, tn } from '../../i18n';
import { readableRange } from '../../model/timecodes';
import { useAiConfigured } from '../ai/AiSettingsDialog';
import { draftCaseSummary } from '../ai/DraftDialogs';
import { asButton, onGridKeyDown } from '../keys';

interface ThemePrefs {
  /** gewählte Kategorien (null = alle Hauptkategorien) */
  codeIds: ID[] | null;
  includeSubcodes: boolean;
  withCase: boolean;
  /** Dokumentgruppe als Fallauswahl (null = alle) */
  groupId: ID | null;
}

const DEFAULT_PREFS: ThemePrefs = { codeIds: null, includeSubcodes: true, withCase: true, groupId: null };

/** Spalten-ID für „Fall gesamt“ */
const CASE = '__case__';

/**
 * Themenmatrix nach Kuckartz: Zeilen = Fälle (Dokumente), Spalten = Kategorien.
 * Zu jeder Zelle gehören die codierten Segmente und eine thematische
 * Zusammenfassung in eigenen Worten; die Spalte „Fall gesamt“ nimmt die
 * fallbezogene Zusammenfassung auf.
 */
export function ThemesView() {
  const project = useViewProject();
  const projectId = project.id;
  const [prefs, setPrefsState] = useState<ThemePrefs>(() => ({ ...DEFAULT_PREFS, ...loadUiPref(projectId, 'themes', DEFAULT_PREFS) }));
  const setPrefs = (patch: Partial<ThemePrefs>) => {
    const next = { ...prefs, ...patch };
    setPrefsState(next);
    saveUiPref(projectId, 'themes', next);
  };
  const [cell, setCell] = useState<{ doc: ID; col: ID } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const codeRows = codePreorder(project.codes);
  const columns = useMemo(() => {
    const chosen = prefs.codeIds?.filter((id) => project.codes[id]);
    return chosen && chosen.length ? codeRows.filter((r) => chosen.includes(r.code.id)).map((r) => r.code.id) : codeRows.filter((r) => r.depth === 0).map((r) => r.code.id);
  }, [prefs.codeIds, project.codes, codeRows]);
  const allColumns = prefs.withCase ? [...columns, CASE] : columns;

  // eine gelöschte Dokumentgruppe gilt nicht mehr als Filter
  const groupId = prefs.groupId && project.documentGroups[prefs.groupId] ? prefs.groupId : null;
  const docs = useMemo(
    () => allDocumentsOrdered(project).filter((d) => !groupId || d.groupId === groupId),
    [project, groupId],
  );
  const docIds = useMemo(() => docs.map((d) => d.id), [docs]);
  const cells = useMemo(
    () => thematicCells(project, docIds, columns, prefs.includeSubcodes),
    [project, docIds, columns, prefs.includeSubcodes],
  );
  const cellOf = (doc: ID, col: ID) => cells.get(summaryKey(doc, col === CASE ? null : col));

  // Auswahl gültig halten
  useEffect(() => {
    if (cell && (!project.documents[cell.doc] || !allColumns.includes(cell.col) || !docIds.includes(cell.doc))) setCell(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.documents, allColumns.join('|'), docIds]);

  const written = useMemo(() => {
    let n = 0;
    for (const d of docIds) for (const c of allColumns) if (cellOf(d, c)?.summary.trim()) n++;
    return n;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cells, docIds, allColumns.join('|')]);

  const move = (dRow: number, dCol: number) => {
    if (!cell) {
      if (docIds[0] && allColumns[0]) setCell({ doc: docIds[0], col: allColumns[0] });
      return;
    }
    const r = Math.max(0, Math.min(docIds.length - 1, docIds.indexOf(cell.doc) + dRow));
    const c = Math.max(0, Math.min(allColumns.length - 1, allColumns.indexOf(cell.col) + dCol));
    setCell({ doc: docIds[r], col: allColumns[c] });
  };

  useEffect(() => {
    if (!cell) return;
    gridRef.current?.querySelector(`[data-cell="${cell.doc}|${cell.col}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [cell]);

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const map: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (map[e.key]) {
      e.preventDefault();
      move(...map[e.key]);
    } else if (e.key === 'Enter' && cell) {
      e.preventDefault();
      document.querySelector<HTMLTextAreaElement>('.theme-detail textarea')?.focus();
    } else if (e.key === 'Escape') setCell(null);
  };

  const exportOpts = (withVariables: boolean) => ({ documentIds: docIds, codeIds: columns, withCase: prefs.withCase, withVariables });
  const fileBase = exportName('Themenmatrix', project.name);
  const exportMenu = (el: HTMLElement) =>
    openMenuAt(
      el,
      [
        {
          label: t("Als Tabelle (CSV/Excel)"),
          onClick: () => downloadText(summaryTableCsv(project, exportOpts(true)), `${fileBase}.csv`, 'text/csv;charset=utf-8'),
        },
        {
          label: t("Als Word-Dokument (.doc, Querformat)"),
          onClick: () => downloadText(summaryTableHtml(project, exportOpts(false)), `${fileBase}.doc`, 'application/msword'),
        },
        {
          label: t("Als HTML"),
          onClick: () => downloadText(summaryTableHtml(project, exportOpts(false)), `${fileBase}.html`, 'text/html;charset=utf-8'),
        },
      ],
      'right',
    );

  const columnMenu = (el: HTMLElement) =>
    openMenuAt(el, [
      { header: t("Spalten der Themenmatrix") },
      {
        custom: () => (
          <ColumnChooser
            rows={codeRows.map((r) => ({ id: r.code.id, name: r.code.name, color: r.code.color, depth: r.depth }))}
            selected={columns}
            onChange={(ids) => setPrefs({ codeIds: ids })}
          />
        ),
      },
    ]);

  const groups = sortedGroups(project);
  const sel = cell ? cellOf(cell.doc, cell.col) : undefined;

  return (
    <div className="view themes-view">
      <div className="view-toolbar">
        <div className="toolbar-title">
          <Table2 size={18} className="accent" />
          <div>
            <h2>{t("Themenmatrix")}</h2>
            <span className="muted small">
              {tn('{1} × {2} · {0} Zusammenfassung geschrieben', '{1} × {2} · {0} Zusammenfassungen geschrieben', written, [
                tn('{0} Fall', '{0} Fälle', docs.length),
                tn('{0} Kategorie', '{0} Kategorien', columns.length),
              ])}
            </span>
          </div>
        </div>
        <div className="toolbar-group">
          {groups.length > 0 && (
            <select value={groupId ?? ''} onChange={(e) => setPrefs({ groupId: e.target.value || null })} aria-label={t("Fälle")}>
              <option value="">{t("Alle Fälle")}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          )}
          <button className="small" onClick={(e) => columnMenu(e.currentTarget)}>
            <Columns3 size={14} /> {t("Kategorien …")}
          </button>
          <label className="check small">
            <input type="checkbox" checked={prefs.includeSubcodes} onChange={(e) => setPrefs({ includeSubcodes: e.target.checked })} />
            <span>{t("Subcodes einbeziehen")}</span>
          </label>
          <label className="check small">
            <input type="checkbox" checked={prefs.withCase} onChange={(e) => setPrefs({ withCase: e.target.checked })} />
            <span>{t("Spalte „Fall gesamt“")}</span>
          </label>
          <button className="small primary" disabled={!docs.length} onClick={(e) => exportMenu(e.currentTarget)}>
            <Download size={14} /> {t("Export")}
          </button>
        </div>
      </div>

      {docs.length === 0 || columns.length === 0 ? (
        <div className="view-empty">
          <Table2 size={32} />
          <h2>{docs.length === 0 ? t("Noch keine Dokumente") : t("Noch keine Kategorien")}</h2>
          <p className="muted">
            {t("Die Themenmatrix ordnet die codierten Stellen nach Fällen (Zeilen) und Kategorien (Spalten). Zu jeder Zelle schreiben Sie eine kurze thematische Zusammenfassung – die Grundlage für fallübergreifende Vergleiche und Typenbildung.")}
          </p>
        </div>
      ) : (
        <PanelGroup direction="vertical" autoSaveId="qc-themes" className="themes-split">
          <Panel id="grid" order={1} defaultSize={cell ? 52 : 100} minSize={20}>
            <div className="theme-grid-wrap" ref={gridRef} tabIndex={0} onKeyDown={onGridKey} aria-label={t("Themenmatrix")}>
              <table className="theme-grid" onKeyDown={onGridKeyDown}>
                <thead>
                  <tr>
                    <th className="corner">{t("Fall")}</th>
                    {columns.map((id) => {
                      const c = project.codes[id];
                      return (
                        <th key={id} title={c.description ? `${getPath(project.codes, id)}\n\n${c.description}` : getPath(project.codes, id)}>
                          <button className="link plain" onClick={() => select({ kind: 'code', id })}>
                            <span className="swatch" style={{ background: c.color }} /> {c.name}
                          </button>
                        </th>
                      );
                    })}
                    {prefs.withCase && <th className="case-col">{t("Fall gesamt")}</th>}
                  </tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id}>
                      <th className="row-head">
                        <button className="link plain" onClick={() => select({ kind: 'document', id: d.id })} title={t("Dokument im Detailbereich zeigen")}>
                          <FileText size={13} /> {d.name}
                        </button>
                      </th>
                      {allColumns.map((col) => {
                        const cc = cellOf(d.id, col);
                        const active = cell?.doc === d.id && cell.col === col;
                        const n = cc?.segments.length ?? 0;
                        const text = cc?.summary ?? '';
                        return (
                          <td
                            key={col}
                            data-cell={`${d.id}|${col}`}
                            className={`theme-cell ${active ? 'active' : ''} ${col === CASE ? 'case-col' : ''} ${!n && !text.trim() && col !== CASE ? 'empty' : ''}`}
                            onClick={() => setCell({ doc: d.id, col })}
                          >
                            <div className="cell-open" {...asButton()}>
                              <span className="sr-only">{`${d.name} × ${col === CASE ? t("Fall gesamt") : project.codes[col]?.name ?? ''}: `}</span>
                              {text.trim() ? <div className="cell-summary">{text}</div> : n > 0 ? <div className="cell-todo">{t("Zusammenfassung schreiben …")}</div> : null}
                              {n > 0 && <span className="cell-count">{n} {t("Segm.")}</span>}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          {cell && sel && (
            <>
              <PanelResizeHandle className="resize-handle vertical" />
              <Panel id="detail" order={2} defaultSize={48} minSize={20}>
                <CellDetail
                  key={`${cell.doc}|${cell.col}`}
                  docId={cell.doc}
                  codeId={cell.col === CASE ? null : cell.col}
                  segments={sel.segments}
                  rowSummaries={columns.map((c) => ({ codeId: c, text: getSummary(project, cell.doc, c) }))}
                  onPrev={docIds.indexOf(cell.doc) > 0 ? () => move(-1, 0) : undefined}
                  onNext={docIds.indexOf(cell.doc) < docIds.length - 1 ? () => move(1, 0) : undefined}
                />
              </Panel>
            </>
          )}
        </PanelGroup>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function ColumnChooser({
  rows,
  selected,
  onChange,
}: {
  rows: { id: ID; name: string; color: string; depth: number }[];
  selected: ID[];
  onChange: (ids: ID[]) => void;
}) {
  const [cur, setCur] = useState(selected);
  const apply = (ids: ID[]) => {
    setCur(ids);
    onChange(ids);
  };
  return (
    <div className="column-chooser" onClick={(e) => e.stopPropagation()}>
      <div className="row-gap-sm">
        <button className="link small" onClick={() => apply(rows.filter((r) => r.depth === 0).map((r) => r.id))}>
          {t("Hauptkategorien")}
        </button>
        <button className="link small" onClick={() => apply(rows.filter((r) => r.depth === 1).map((r) => r.id))}>
          {t("Ebene 2")}
        </button>
      </div>
      <div className="column-list">
        {rows.map((r) => (
          <label key={r.id} className="check-row" style={{ paddingLeft: 4 + r.depth * 14 }}>
            <input
              type="checkbox"
              checked={cur.includes(r.id)}
              onChange={() => apply(cur.includes(r.id) ? cur.filter((x) => x !== r.id) : [...cur, r.id])}
            />
            <span className="swatch" style={{ background: r.color }} />
            <span className="check-label">{r.name}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

function CellDetail({
  docId,
  codeId,
  segments,
  rowSummaries,
  onPrev,
  onNext,
}: {
  docId: ID;
  codeId: ID | null;
  segments: import('../../model/types').Segment[];
  rowSummaries: { codeId: ID; text: string }[];
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const project = useViewProject();
  const full = useStore((s) => s.project)!;
  const doc = project.documents[docId];
  const code = codeId ? project.codes[codeId] : null;
  const paras = useMemo(() => splitParagraphs(doc.text), [doc.text]);
  const multiCoder = new Set(segments.map((s) => s.coderId ?? '')).size > 1;
  const summary = getSummary(full, docId, codeId);
  const aiOn = useAiConfigured();
  const [drafting, setDrafting] = useState(false);

  const appendRefs = () => {
    const refs = Array.from(new Set(segments.map((s) => paragraphLabel(paras, s.start, s.end)))).join('; ');
    if (refs) A.setCaseSummary(docId, codeId, summary.trim() ? `${summary.trimEnd()} (${refs})` : `(${refs})`);
  };

  return (
    <div className="theme-detail">
      <div className="theme-detail-head">
        <div>
          <strong>{doc.name}</strong>
          <span className="muted"> × </span>
          {code ? (
            <span>
              <span className="swatch" style={{ background: code.color }} /> {getPath(project.codes, code.id)}
            </span>
          ) : (
            <span>{t("Fall gesamt")}</span>
          )}
        </div>
        <span className="row-gap-sm">
          <button className="icon-btn small" disabled={!onPrev} onClick={onPrev} title={t("Vorheriger Fall (↑)")} aria-label={t("Vorheriger Fall")}>
            <ChevronUp size={15} />
          </button>
          <button className="icon-btn small" disabled={!onNext} onClick={onNext} title={t("Nächster Fall (↓)")} aria-label={t("Nächster Fall")}>
            <ChevronDown size={15} />
          </button>
        </span>
      </div>
      <div className="theme-detail-body">
        <section className="theme-sources">
          {code ? (
            segments.length === 0 ? (
              <p className="muted small">{t("Keine codierten Stellen in diesem Fall.")}</p>
            ) : (
              segments.map((s) => (
                <article key={s.id} className="seg-card compact" style={{ borderLeftColor: project.codes[s.codeId]?.color }}>
                  <div className="seg-meta">
                    {s.codeId !== codeId && <span className="seg-code">{project.codes[s.codeId]?.name}</span>}
                    <span className="muted">{paragraphLabel(paras, s.start, s.end)}</span>
                    {multiCoder && <CoderBadge project={project} id={s.coderId} />}
                    <WeightBadge weight={s.weight} />
                    <span className="seg-actions">
                      <button className="icon-btn small" title={t("Im Dokument zeigen")} aria-label={t("Im Dokument zeigen")} onClick={() => showSegment(s.id)}>
                        <Crosshair size={13} />
                      </button>
                    </span>
                  </div>
                  <div className="seg-text">{readableRange(doc.text, s.start, s.end)}</div>
                </article>
              ))
            )
          ) : (
            <div className="case-overview">
              <p className="muted small">{t("Zusammenfassungen dieses Falls:")}</p>
              {rowSummaries.map((r) => (
                <div key={r.codeId} className="case-line">
                  <span className="swatch" style={{ background: project.codes[r.codeId]?.color }} />
                  <div>
                    <strong>{project.codes[r.codeId]?.name}</strong>
                    <div className={r.text.trim() ? '' : 'muted small'}>{r.text.trim() || t("– noch keine Zusammenfassung –")}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="theme-summary">
          <label className="field-label">{code ? t("Thematische Zusammenfassung") : t("Fallzusammenfassung")}</label>
          <AutoTextarea
            value={summary}
            onChange={(v) => A.setCaseSummary(docId, codeId, v)}
            minRows={6}
            ariaLabel="Zusammenfassung"
            placeholder={
              code
                ? t("Was sagt dieser Fall zu „{0}“? In eigenen Worten, knapp und am Material – Fundstellen in Klammern.", [code.name])
                : t("Charakteristik des Falls: zentrale Themen, Besonderheiten, mögliche Typzugehörigkeit.")
            }
          />
          {code && segments.length > 0 && (
            <span className="row-gap-sm">
              <button className="link small" onClick={appendRefs} title={t("Absatzangaben der codierten Stellen anhängen")}>
                <ListPlus size={13} /> {t("Fundstellen anhängen")}
              </button>
              {aiOn && (
                <button
                  className="link small"
                  disabled={drafting}
                  onClick={() => {
                    setDrafting(true);
                    void draftCaseSummary(docId, code.id).finally(() => setDrafting(false));
                  }}
                  title={t("Zusammenfassung aus den codierten Stellen entwerfen lassen")}
                >
                  <Sparkles size={13} /> {drafting ? t("Entwurf wird erstellt …") : t("KI-Entwurf")}
                </button>
              )}
            </span>
          )}
        </section>
      </div>
    </div>
  );
}
