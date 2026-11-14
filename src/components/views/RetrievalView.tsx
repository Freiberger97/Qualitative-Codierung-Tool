import { useMemo, useState } from 'react';
import { ListChecks, Download, Search, Crosshair, Trash2, FileText, Copy, MessageSquareText, X, Plus } from 'lucide-react';
import { runCodeQuery, MODE_LABELS, type QueryMode, type VarCondition, type VarOp } from '../../model/query';
import { pickCode, ROOT_CHOICE } from '../common/CodePicker';
import type { ID, Segment } from '../../model/types';
import { getDescendantIds, getPath } from '../../model/codeTree';
import { paragraphLabel, splitParagraphs } from '../../model/segments';
import { allDocumentsOrdered, sortedGroups, sortedDocuments } from '../../model/projectOps';
import { useStore, setRetrieval, select, showSegment, toast } from '../../store/store';
import { useViewProject, codePreorder, treeIndex, useFrequencies } from '../../store/derived';
import * as A from '../../store/actions';
import { segmentsCsv, segmentsHtml } from '../../io/exportCodebook';
import { downloadText, safeFilename, copyToClipboard } from '../../io/download';
import { openMenuAt } from '../common/Menu';
import { CoderBadge } from '../collab/CoderMenu';
import { WeightBadge } from '../common/WeightInput';

type GroupBy = 'code' | 'document' | 'weight';

/** Liste der codierten Segmente (Retrieval) mit Filtern nach Codes, Dokumenten und Variablen. */
export function RetrievalView() {
  const project = useViewProject();
  const freqs = useFrequencies();
  const filter = useStore((s) => s.retrieval);
  const selection = useStore((s) => s.selection);
  const [groupBy, setGroupBy] = useState<GroupBy>('code');
  const [codeQuery, setCodeQuery] = useState('');

  const docsOrdered = useMemo(() => allDocumentsOrdered(project), [project]);
  const docOrder = useMemo(() => new Map(docsOrdered.map((d, i) => [d.id, i])), [docsOrdered]);
  const codeRows = codePreorder(project.codes);
  const codeOrder = useMemo(() => new Map(codeRows.map((r, i) => [r.code.id, i])), [codeRows]);

  const activeCodes = useMemo(() => {
    const set = new Set<ID>();
    const idx = treeIndex(project.codes);
    for (const id of filter.codeIds) {
      if (!project.codes[id]) continue;
      set.add(id);
      if (filter.includeSubcodes) getDescendantIds(project.codes, id, idx).forEach((d) => set.add(d));
    }
    return set;
  }, [filter.codeIds, filter.includeSubcodes, project.codes]);

  const results = useMemo(() => {
    const q = filter.text.trim().toLowerCase();
    const list = runCodeQuery(project, {
      codeIds: filter.codeIds,
      includeSubcodes: filter.includeSubcodes,
      mode: filter.mode,
      excludeCodeIds: filter.excludeCodeIds,
      documentIds: filter.documentIds,
      variables: filter.variables,
    }).filter((s) => {
      if (filter.minWeight > 0 && (s.weight ?? -1) < filter.minWeight) return false;
      if (q) {
        const t = project.documents[s.documentId]?.text.slice(s.start, s.end).toLowerCase() ?? '';
        if (!t.includes(q) && !s.comment.toLowerCase().includes(q)) return false;
      }
      return true;
    });
    const byDoc = (a: Segment, b: Segment) => (docOrder.get(a.documentId) ?? 0) - (docOrder.get(b.documentId) ?? 0) || a.start - b.start;
    const byCode = (a: Segment, b: Segment) => (codeOrder.get(a.codeId) ?? 0) - (codeOrder.get(b.codeId) ?? 0) || byDoc(a, b);
    const byWeight = (a: Segment, b: Segment) => (b.weight ?? -1) - (a.weight ?? -1) || byCode(a, b);
    return list.sort(groupBy === 'code' ? byCode : groupBy === 'weight' ? byWeight : byDoc);
  }, [project, filter, groupBy, docOrder, codeOrder]);

  const paraCache = useMemo(() => new Map<ID, ReturnType<typeof splitParagraphs>>(), [project.documents]);
  const parasOf = (docId: ID) => {
    let p = paraCache.get(docId);
    if (!p) paraCache.set(docId, (p = splitParagraphs(project.documents[docId]?.text ?? '')));
    return p;
  };

  const toggleCode = (id: ID) => {
    const set = new Set(filter.codeIds);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    setRetrieval({ codeIds: Array.from(set) });
  };

  const toggleDoc = (id: ID) => {
    const current = filter.documentIds ?? docsOrdered.map((d) => d.id);
    const set = new Set(current);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    setRetrieval({ documentIds: set.size === docsOrdered.length ? null : Array.from(set) });
  };

  const chosenNames = filter.codeIds.map((id) => project.codes[id]?.name).filter(Boolean);
  const title =
    filter.mode !== 'any' && chosenNames.length > 1
      ? chosenNames.join(' UND ')
      : filter.codeIds.length === 1
        ? `Segmente: ${chosenNames[0]}`
        : 'Codierte Segmente';
  const subtitleExtra = [
    filter.mode !== 'any' && chosenNames.length > 1 ? MODE_LABELS[filter.mode].replace(/ \(UND\)$/, '') : '',
    filter.excludeCodeIds.length ? `ohne ${filter.excludeCodeIds.map((id) => project.codes[id]?.name).join(', ')}` : '',
    filter.variables.filter((v) => v.name).length ? filter.variables.filter((v) => v.name).map((v) => `${v.name} ${v.op} ${v.value}`).join(' und ') : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const exportMenu = (el: HTMLElement) =>
    openMenuAt(
      el,
      [
        {
          label: 'Als Tabelle (CSV/Excel)',
          onClick: () => downloadText(segmentsCsv(project, results), `${safeFilename(title)}.csv`, 'text/csv;charset=utf-8'),
        },
        {
          label: 'Als HTML / Word',
          onClick: () => downloadText(segmentsHtml(project, results, title), `${safeFilename(title)}.html`, 'text/html;charset=utf-8'),
        },
        {
          label: 'Als Text kopieren',
          icon: <Copy size={15} />,
          onClick: async () => {
            const text = results
              .map((s) => {
                const d = project.documents[s.documentId];
                return `[${getPath(project.codes, s.codeId)}] ${d.name}, ${paragraphLabel(parasOf(d.id), s.start, s.end)}\n${d.text.slice(s.start, s.end)}`;
              })
              .join('\n\n');
            const ok = await copyToClipboard(text);
            toast(ok ? `${results.length} Segmente kopiert` : 'Kopieren fehlgeschlagen', ok ? 'success' : 'error');
          },
        },
      ],
      'right',
    );

  const filteredCodeRows = codeQuery.trim()
    ? codeRows.filter((r) => r.code.name.toLowerCase().includes(codeQuery.trim().toLowerCase()))
    : codeRows;

  const multiCoder = new Set(results.map((s) => s.coderId ?? '')).size > 1;
  let lastGroup: string | null = null;

  return (
    <div className="view split-view">
      <aside className="filter-pane">
        <div className="filter-section">
          <div className="row-between">
            <h3>Codes</h3>
            <span className="row-gap-sm">
              <button className="link small" onClick={() => setRetrieval({ codeIds: codeRows.filter((r) => r.depth === 0).map((r) => r.code.id) })}>
                alle
              </button>
              <button className="link small" onClick={() => setRetrieval({ codeIds: [] })}>
                keine
              </button>
            </span>
          </div>
          <label className="check small">
            <input type="checkbox" checked={filter.includeSubcodes} onChange={(e) => setRetrieval({ includeSubcodes: e.target.checked })} />
            <span>Subcodes einbeziehen</span>
          </label>
          <div className="search-box inline full">
            <Search size={13} />
            <input value={codeQuery} onChange={(e) => setCodeQuery(e.target.value)} placeholder="Code suchen …" />
          </div>
          <div className="check-tree">
            {filteredCodeRows.map((r) => {
              const checked = filter.codeIds.includes(r.code.id);
              const implied = !checked && activeCodes.has(r.code.id);
              return (
                <label key={r.code.id} className={`check-row ${implied ? 'implied' : ''}`} style={{ paddingLeft: 4 + (codeQuery ? 0 : r.depth * 14) }}>
                  <input type="checkbox" checked={checked || implied} onChange={() => toggleCode(r.code.id)} />
                  <span className="swatch" style={{ background: r.code.color }} />
                  <span className="check-label">{r.code.name}</span>
                  <span className="badge zero-ok">{freqs.get(r.code.id)?.[filter.includeSubcodes ? 'total' : 'own'] ?? 0}</span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="filter-section">
          <div className="row-between">
            <h3>Dokumente</h3>
            <span className="row-gap-sm">
              <button className="link small" onClick={() => setRetrieval({ documentIds: null })}>
                alle
              </button>
              <button className="link small" onClick={() => setRetrieval({ documentIds: [] })}>
                keine
              </button>
            </span>
          </div>
          <div className="check-tree">
            {sortedDocuments(project, null).map((d) => (
              <label key={d.id} className="check-row">
                <input type="checkbox" checked={!filter.documentIds || filter.documentIds.includes(d.id)} onChange={() => toggleDoc(d.id)} />
                <FileText size={13} className="muted" />
                <span className="check-label">{d.name}</span>
              </label>
            ))}
            {sortedGroups(project).map((g) => {
              const docs = sortedDocuments(project, g.id);
              const allOn = docs.every((d) => !filter.documentIds || filter.documentIds.includes(d.id));
              return (
                <div key={g.id}>
                  <label className="check-row group">
                    <input
                      type="checkbox"
                      checked={allOn}
                      onChange={() => {
                        const current = new Set(filter.documentIds ?? docsOrdered.map((d) => d.id));
                        for (const d of docs) {
                          if (allOn) current.delete(d.id);
                          else current.add(d.id);
                        }
                        setRetrieval({ documentIds: current.size === docsOrdered.length ? null : Array.from(current) });
                      }}
                    />
                    <span className="check-label strong">{g.name}</span>
                  </label>
                  {docs.map((d) => (
                    <label key={d.id} className="check-row" style={{ paddingLeft: 20 }}>
                      <input type="checkbox" checked={!filter.documentIds || filter.documentIds.includes(d.id)} onChange={() => toggleDoc(d.id)} />
                      <FileText size={13} className="muted" />
                      <span className="check-label">{d.name}</span>
                    </label>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
        <div className="filter-section">
          <h3>Gewicht</h3>
          <select value={filter.minWeight} onChange={(e) => setRetrieval({ minWeight: Number(e.target.value) })} aria-label="Mindestgewicht">
            <option value={0}>alle Segmente</option>
            <option value={1}>nur gewichtete (≥ 1)</option>
            <option value={25}>Gewicht ≥ 25</option>
            <option value={50}>Gewicht ≥ 50</option>
            <option value={75}>Gewicht ≥ 75</option>
            <option value={100}>Gewicht = 100</option>
          </select>
        </div>
        <div className="filter-section">
          <h3>Verknüpfung der Codes</h3>
          <select value={filter.mode} onChange={(e) => setRetrieval({ mode: e.target.value as QueryMode })} aria-label="Verknüpfung">
            {(Object.keys(MODE_LABELS) as QueryMode[]).map((m) => (
              <option key={m} value={m}>
                {MODE_LABELS[m]}
              </option>
            ))}
          </select>
          {filter.mode !== 'any' && filter.codeIds.length < 2 && <p className="muted small">Wählen Sie mindestens zwei Codes.</p>}
          <h3 className="sub">Ausschließen (NICHT)</h3>
          <div className="chip-list">
            {filter.excludeCodeIds.map((id) => (
              <span key={id} className="chip">
                <span className="swatch" style={{ background: project.codes[id]?.color }} />
                {project.codes[id]?.name}
                <button
                  className="icon-btn small"
                  aria-label={`${project.codes[id]?.name} nicht mehr ausschließen`}
                  onClick={() => setRetrieval({ excludeCodeIds: filter.excludeCodeIds.filter((x) => x !== id) })}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
            <button
              className="link small"
              onClick={async () => {
                const id = await pickCode({
                  title: 'Code ausschließen',
                  hint: 'Segmente, die mit diesem Code (inkl. Subcodes, falls gewählt) zusammenfallen, werden ausgeblendet.',
                  excludeIds: filter.excludeCodeIds,
                  confirmLabel: 'Ausschließen',
                });
                if (id && id !== ROOT_CHOICE) setRetrieval({ excludeCodeIds: [...filter.excludeCodeIds, id] });
              }}
            >
              <Plus size={12} /> Code ausschließen
            </button>
          </div>
        </div>
        {project.variableNames.length > 0 && (
          <div className="filter-section">
            <h3>Fälle nach Variablen</h3>
            {filter.variables.map((v, i) => {
              const setVar = (patch: Partial<VarCondition>) =>
                setRetrieval({ variables: filter.variables.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
              const values = Array.from(new Set(Object.values(project.documents).map((d) => d.variables[v.name] ?? '')))
                .filter(Boolean)
                .sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
              return (
                <div key={i} className="var-cond">
                  <select value={v.name} onChange={(e) => setVar({ name: e.target.value })} aria-label="Variable">
                    {project.variableNames.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <select value={v.op} onChange={(e) => setVar({ op: e.target.value as VarOp })} aria-label="Vergleich">
                    {(['=', '≠', 'enthält', '<', '>'] as VarOp[]).map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                  <input list={`var-values-${i}`} value={v.value} onChange={(e) => setVar({ value: e.target.value })} aria-label="Wert" placeholder="Wert" />
                  <datalist id={`var-values-${i}`}>
                    {values.map((x) => (
                      <option key={x} value={x} />
                    ))}
                  </datalist>
                  <button
                    className="icon-btn small"
                    aria-label="Bedingung entfernen"
                    onClick={() => setRetrieval({ variables: filter.variables.filter((_, j) => j !== i) })}
                  >
                    <X size={12} />
                  </button>
                </div>
              );
            })}
            <button
              className="link small"
              onClick={() => setRetrieval({ variables: [...filter.variables, { name: project.variableNames[0], op: '=', value: '' }] })}
            >
              <Plus size={12} /> Bedingung
            </button>
          </div>
        )}
      </aside>
      <section className="results-pane">
        <div className="view-toolbar">
          <div className="toolbar-title">
            <ListChecks size={18} className="accent" />
            <div>
              <h2>{title}</h2>
              <span className="muted small">
                {results.length} Segmente in {new Set(results.map((s) => s.documentId)).size} Dokumenten
                {subtitleExtra && ` · ${subtitleExtra}`}
              </span>
            </div>
          </div>
          <div className="toolbar-group">
            <div className="search-box inline">
              <Search size={14} />
              <input value={filter.text} onChange={(e) => setRetrieval({ text: e.target.value })} placeholder="In Segmenten suchen …" />
              {filter.text && (
                <button className="icon-btn small" onClick={() => setRetrieval({ text: '' })} aria-label="Suche löschen">
                  <X size={12} />
                </button>
              )}
            </div>
            <div className="segmented">
              <button className={groupBy === 'code' ? 'active' : ''} onClick={() => setGroupBy('code')}>
                nach Code
              </button>
              <button className={groupBy === 'document' ? 'active' : ''} onClick={() => setGroupBy('document')}>
                nach Dokument
              </button>
              <button className={groupBy === 'weight' ? 'active' : ''} onClick={() => setGroupBy('weight')} title="Höchstes Gewicht zuerst">
                nach Gewicht
              </button>
            </div>
            <button className="small primary" disabled={!results.length} onClick={(e) => exportMenu(e.currentTarget)}>
              <Download size={14} /> Export
            </button>
          </div>
        </div>
        <div className="view-scroll">
          {filter.codeIds.length === 0 ? (
            <div className="view-empty">
              <ListChecks size={32} />
              <h2>Codes auswählen</h2>
              <p className="muted">
                Wählen Sie links Codes (und ggf. Dokumente) aus, um alle damit codierten Textstellen gesammelt anzuzeigen – z. B. für
                die kategorienbasierte Auswertung entlang der Hauptkategorien.
              </p>
            </div>
          ) : results.length === 0 ? (
            <div className="view-empty">
              <p className="muted">Keine Segmente für diese Auswahl.</p>
            </div>
          ) : (
            <div className="seg-list">
              {results.map((s) => {
                const d = project.documents[s.documentId];
                const c = project.codes[s.codeId];
                const groupKey = groupBy === 'code' ? s.codeId : groupBy === 'document' ? s.documentId : `w${s.weight ?? '-'}`;
                const header =
                  groupKey !== lastGroup ? (
                    <h3 className="seg-group" key={`h-${groupKey}`}>
                      {groupBy === 'code' ? (
                        <>
                          <span className="swatch" style={{ background: c.color }} /> {getPath(project.codes, c.id)}
                        </>
                      ) : groupBy === 'weight' ? (
                        <>{s.weight === undefined ? 'Ohne Gewicht' : `Gewicht ${s.weight}`}</>
                      ) : (
                        <>
                          <FileText size={14} /> {d.name}
                        </>
                      )}
                    </h3>
                  ) : null;
                lastGroup = groupKey;
                const isSel = selection?.kind === 'segment' && selection.id === s.id;
                return (
                  <div key={s.id}>
                    {header}
                    <article
                      className={`seg-card ${isSel ? 'selected' : ''}`}
                      style={{ borderLeftColor: c.color }}
                      onClick={() => select({ kind: 'segment', id: s.id })}
                    >
                      <div className="seg-meta">
                        {groupBy !== 'code' && (
                          <span className="seg-code">
                            <span className="swatch" style={{ background: c.color }} /> {c.name}
                          </span>
                        )}
                        <span className="muted">
                          {d.name}, {paragraphLabel(parasOf(d.id), s.start, s.end)}
                        </span>
                        {multiCoder && <CoderBadge project={project} id={s.coderId} withName />}
                        {groupBy !== 'weight' && <WeightBadge weight={s.weight} />}
                        <span className="seg-actions">
                          <button
                            className="icon-btn small"
                            title="Im Dokument zeigen"
                            onClick={(e) => {
                              e.stopPropagation();
                              showSegment(s.id);
                            }}
                          >
                            <Crosshair size={14} />
                          </button>
                          <button
                            className="icon-btn small"
                            title="Codierung entfernen"
                            onClick={(e) => {
                              e.stopPropagation();
                              A.removeSegment(s.id);
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </span>
                      </div>
                      <div className="seg-text">{d.text.slice(s.start, s.end)}</div>
                      {s.comment.trim() && (
                        <div className="seg-comment">
                          <MessageSquareText size={12} /> {s.comment}
                        </div>
                      )}
                    </article>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
