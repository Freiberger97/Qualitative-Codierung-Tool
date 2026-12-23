import { useEffect, useMemo, useState } from 'react';
import { ListChecks, Download, Search, Crosshair, Trash2, FileText, Copy, MessageSquareText, X, Plus, Split } from 'lucide-react';
import { runCodeQuery, MODE_LABELS, type QueryMode, type VarCondition, type VarOp } from '../../model/query';
import { pickCode, ROOT_CHOICE } from '../common/CodePicker';
import type { ID, Segment } from '../../model/types';
import { getChildren, getDescendantIds, getPath } from '../../model/codeTree';
import { promptDialog } from '../common/modal';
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
import { playSegment, segmentTimes } from '../media/mediaActions';
import { t as tr, tn } from '../../i18n';
import { readableRange } from '../../model/timecodes';
import { asButton } from '../keys';

type GroupBy = 'code' | 'document' | 'weight';

/** Liste der codierten Segmente (Retrieval) mit Filtern nach Codes, Dokumenten und Variablen. */
export function RetrievalView() {
  const project = useViewProject();
  const freqs = useFrequencies();
  const filter = useStore((s) => s.retrieval);
  const selection = useStore((s) => s.selection);
  const [groupBy, setGroupBy] = useState<GroupBy>('code');
  const [codeQuery, setCodeQuery] = useState('');
  // Ausdifferenzieren: Segmente einer Kategorie auf ihre Subcodes verteilen
  const [splitOn, setSplitOn] = useState(false);
  const splitParent = filter.codeIds.length === 1 && project.codes[filter.codeIds[0]] ? filter.codeIds[0] : null;
  const split = splitOn && !!splitParent;
  const order: GroupBy = split ? 'document' : groupBy; // beim Verteilen bleibt die Reihenfolge stehen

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
    return list.sort(order === 'code' ? byCode : order === 'weight' ? byWeight : byDoc);
  }, [project, filter, order, docOrder, codeOrder]);

  const subcodes = useMemo(() => (splitParent ? getChildren(project.codes, splitParent) : []), [project.codes, splitParent]);
  const openCount = split ? results.filter((x) => x.codeId === splitParent).length : 0;
  /** Segment einem Subcode zuordnen (erneuter Klick auf den aktiven Subcode: zurück in die Oberkategorie) */
  const assign = (seg: Segment, codeId: ID, advance: boolean) => {
    const target = seg.codeId === codeId ? splitParent! : codeId;
    // vor der Änderung bestimmen, wohin es weitergeht: das nächste noch nicht verteilte Segment
    const at = results.findIndex((x) => x.id === seg.id);
    const next = advance ? (results.slice(at + 1).find((x) => x.codeId === splitParent) ?? results.slice(0, at).find((x) => x.codeId === splitParent)) : undefined;
    const newId = A.recodeSegmentTo(seg.id, target);
    const focusId = next?.id ?? newId;
    if (focusId) {
      select({ kind: 'segment', id: focusId });
      requestAnimationFrame(() => document.querySelector(`[data-seg="${focusId}"]`)?.scrollIntoView({ block: 'nearest' }));
    }
  };
  const newSubcode = async (seg: Segment) => {
    const name = await promptDialog({ title: tr("Neuer Subcode von „{0}“", [project.codes[splitParent!].name]), label: tr("Name des Subcodes") });
    if (!name) return;
    const id = A.createCode({ parentId: splitParent, name, edit: false });
    if (id) assign(seg, id, false);
  };
  // Ziffern 1–9 ordnen das ausgewählte Segment zu und springen zum nächsten offenen
  useEffect(() => {
    if (!split) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !/^[1-9]$/.test(e.key)) return;
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"], .modal, .menu')) return;
      const sel = useStore.getState().selection;
      const seg = sel?.kind === 'segment' ? results.find((x) => x.id === sel.id) : undefined;
      const code = subcodes[Number(e.key) - 1];
      if (!seg || !code) return;
      e.preventDefault();
      assign(seg, code.id, true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [split, results, subcodes, splitParent]);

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
      ? chosenNames.join(tr(' UND '))
      : filter.codeIds.length === 1
        ? tr("Segmente: {0}", [chosenNames[0]])
        : tr("Codierte Segmente");
  const subtitleExtra = [
    filter.mode !== 'any' && chosenNames.length > 1 ? MODE_LABELS[filter.mode].replace(/ \((UND|AND)\)$/, '') : '',
    filter.excludeCodeIds.length ? tr('ohne {0}', [filter.excludeCodeIds.map((id) => project.codes[id]?.name).join(', ')]) : '',
    filter.variables.filter((v) => v.name).length
      ? filter.variables
          .filter((v) => v.name)
          .map((v) => `${v.name} ${tr(v.op)} ${v.value}`)
          .join(tr(' und '))
      : '',
  ]
    .filter(Boolean)
    .join(' · ');

  /** Filter jenseits der Codeauswahl – als Chips über der Liste, einzeln oder zusammen zurücksetzbar */
  const activeFilters: { key: string; label: string; clear: () => void }[] = [];
  if (filter.documentIds) {
    const n = filter.documentIds.filter((id) => project.documents[id]).length;
    activeFilters.push({ key: 'docs', label: tr("Dokumente: {0} von {1}", [n, docsOrdered.length]), clear: () => setRetrieval({ documentIds: null }) });
  }
  if (filter.minWeight > 0)
    activeFilters.push({
      key: 'weight',
      label: filter.minWeight === 1 ? tr("nur gewichtete (≥ 1)") : filter.minWeight >= 100 ? tr("Gewicht = 100") : tr("Gewicht ≥ {0}", [filter.minWeight]),
      clear: () => setRetrieval({ minWeight: 0 }),
    });
  if (filter.mode !== 'any') activeFilters.push({ key: 'mode', label: MODE_LABELS[filter.mode], clear: () => setRetrieval({ mode: 'any' }) });
  for (const id of filter.excludeCodeIds)
    activeFilters.push({
      key: `not-${id}`,
      label: tr('ohne {0}', [project.codes[id]?.name ?? '?']),
      clear: () => setRetrieval({ excludeCodeIds: filter.excludeCodeIds.filter((x) => x !== id) }),
    });
  filter.variables.forEach((v, i) => {
    if (!v.name) return;
    activeFilters.push({
      key: `var-${i}`,
      label: `${v.name} ${tr(v.op)} ${v.value || '…'}`,
      clear: () => setRetrieval({ variables: filter.variables.filter((_, j) => j !== i) }),
    });
  });
  if (filter.text.trim()) activeFilters.push({ key: 'text', label: tr("Text: „{0}“", [filter.text.trim()]), clear: () => setRetrieval({ text: '' }) });
  const resetFilters = () => setRetrieval({ documentIds: null, minWeight: 0, mode: 'any', excludeCodeIds: [], variables: [], text: '' });

  const exportMenu = (el: HTMLElement) =>
    openMenuAt(
      el,
      [
        {
          label: tr("Als Tabelle (CSV/Excel)"),
          onClick: () => downloadText(segmentsCsv(project, results), `${safeFilename(title)}.csv`, 'text/csv;charset=utf-8'),
        },
        {
          label: tr("Als HTML / Word"),
          onClick: () => downloadText(segmentsHtml(project, results, title), `${safeFilename(title)}.html`, 'text/html;charset=utf-8'),
        },
        {
          label: tr("Als Text kopieren"),
          icon: <Copy size={15} />,
          onClick: async () => {
            const text = results
              .map((s) => {
                const d = project.documents[s.documentId];
                return `[${getPath(project.codes, s.codeId)}] ${d.name}, ${paragraphLabel(parasOf(d.id), s.start, s.end)}\n${readableRange(d.text, s.start, s.end)}`;
              })
              .join('\n\n');
            const ok = await copyToClipboard(text);
            toast(ok ? tr("{0} Segmente kopiert", [results.length]) : tr("Kopieren fehlgeschlagen"), ok ? 'success' : 'error');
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
            <h3>{tr("Codes")}</h3>
            <span className="row-gap-sm">
              <button className="link small" onClick={() => setRetrieval({ codeIds: codeRows.filter((r) => r.depth === 0).map((r) => r.code.id) })}>
                {tr("alle")}
              </button>
              <button className="link small" onClick={() => setRetrieval({ codeIds: [] })}>
                {tr("keine")}
              </button>
            </span>
          </div>
          <label className="check small">
            <input type="checkbox" checked={filter.includeSubcodes} onChange={(e) => setRetrieval({ includeSubcodes: e.target.checked })} />
            <span>{tr("Subcodes einbeziehen")}</span>
          </label>
          <div className="search-box inline full">
            <Search size={13} />
            <input value={codeQuery} onChange={(e) => setCodeQuery(e.target.value)} placeholder={tr("Code suchen …")} />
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
            <h3>{tr("Dokumente")}</h3>
            <span className="row-gap-sm">
              <button className="link small" onClick={() => setRetrieval({ documentIds: null })}>
                {tr("alle")}
              </button>
              <button className="link small" onClick={() => setRetrieval({ documentIds: [] })}>
                {tr("keine")}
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
          <h3>{tr("Gewicht")}</h3>
          <select value={filter.minWeight} onChange={(e) => setRetrieval({ minWeight: Number(e.target.value) })} aria-label={tr("Mindestgewicht")}>
            <option value={0}>{tr("alle Segmente")}</option>
            <option value={1}>{tr("nur gewichtete (≥ 1)")}</option>
            <option value={25}>{tr("Gewicht ≥ 25")}</option>
            <option value={50}>{tr("Gewicht ≥ 50")}</option>
            <option value={75}>{tr("Gewicht ≥ 75")}</option>
            <option value={100}>{tr("Gewicht = 100")}</option>
          </select>
        </div>
        <div className="filter-section">
          <h3>{tr("Verknüpfung der Codes")}</h3>
          <select value={filter.mode} onChange={(e) => setRetrieval({ mode: e.target.value as QueryMode })} aria-label={tr("Verknüpfung")}>
            {(Object.keys(MODE_LABELS) as QueryMode[]).map((m) => (
              <option key={m} value={m}>
                {MODE_LABELS[m]}
              </option>
            ))}
          </select>
          {filter.mode !== 'any' && filter.codeIds.length < 2 && <p className="muted small">{tr("Wählen Sie mindestens zwei Codes.")}</p>}
          <h3 className="sub">{tr("Ausschließen (NICHT)")}</h3>
          <div className="chip-list">
            {filter.excludeCodeIds.map((id) => (
              <span key={id} className="chip">
                <span className="swatch" style={{ background: project.codes[id]?.color }} />
                {project.codes[id]?.name}
                <button
                  className="icon-btn small"
                  aria-label={tr("{0} nicht mehr ausschließen", [project.codes[id]?.name])}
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
                  title: tr("Code ausschließen"),
                  hint: tr("Segmente, die mit diesem Code (inkl. Subcodes, falls gewählt) zusammenfallen, werden ausgeblendet."),
                  excludeIds: filter.excludeCodeIds,
                  confirmLabel: tr("Ausschließen"),
                });
                if (id && id !== ROOT_CHOICE) setRetrieval({ excludeCodeIds: [...filter.excludeCodeIds, id] });
              }}
            >
              <Plus size={12} /> {tr("Code ausschließen")}
            </button>
          </div>
        </div>
        {project.variableNames.length > 0 && (
          <div className="filter-section">
            <h3>{tr("Fälle nach Variablen")}</h3>
            {filter.variables.map((v, i) => {
              const setVar = (patch: Partial<VarCondition>) =>
                setRetrieval({ variables: filter.variables.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
              const values = Array.from(new Set(Object.values(project.documents).map((d) => d.variables[v.name] ?? '')))
                .filter(Boolean)
                .sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
              return (
                <div key={i} className="var-cond">
                  <select value={v.name} onChange={(e) => setVar({ name: e.target.value })} aria-label={tr("Variable")}>
                    {project.variableNames.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <select value={v.op} onChange={(e) => setVar({ op: e.target.value as VarOp })} aria-label={tr("Vergleich")}>
                    {(['=', '≠', 'enthält', '<', '>'] as VarOp[]).map((o) => (
                      <option key={o} value={o}>
                        {tr(o)}
                      </option>
                    ))}
                  </select>
                  <input list={`var-values-${i}`} value={v.value} onChange={(e) => setVar({ value: e.target.value })} aria-label={tr("Wert")} placeholder={tr("Wert")} />
                  <datalist id={`var-values-${i}`}>
                    {values.map((x) => (
                      <option key={x} value={x} />
                    ))}
                  </datalist>
                  <button
                    className="icon-btn small"
                    aria-label={tr("Bedingung entfernen")}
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
              <Plus size={12} /> {tr("Bedingung")}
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
                {tn("{0} Segment in {1}", "{0} Segmente in {1}", results.length, [tn("{0} Dokument", "{0} Dokumenten", new Set(results.map((s) => s.documentId)).size)])}
                {subtitleExtra && ` · ${subtitleExtra}`}
              </span>
            </div>
          </div>
          <div className="toolbar-group">
            <div className="search-box inline">
              <Search size={14} />
              <input value={filter.text} onChange={(e) => setRetrieval({ text: e.target.value })} placeholder={tr("In Segmenten suchen …")} />
              {filter.text && (
                <button className="icon-btn small" onClick={() => setRetrieval({ text: '' })} aria-label={tr("Suche löschen")}>
                  <X size={12} />
                </button>
              )}
            </div>
            {splitParent && (
              <button
                className={`small ${split ? 'toggled-btn' : ''}`}
                aria-pressed={split}
                onClick={() => {
                  if (!splitOn) setRetrieval({ includeSubcodes: true, mode: 'any', excludeCodeIds: [] });
                  setSplitOn(!splitOn);
                }}
                title={tr("Segmente dieser Kategorie mit einem Klick (oder den Ziffern 1–9) auf ihre Subcodes verteilen")}
              >
                <Split size={14} /> {tr("Ausdifferenzieren")}
              </button>
            )}
            <div className="segmented">
              <button className={order === 'code' ? 'active' : ''} disabled={split} onClick={() => setGroupBy('code')}>
                {tr("nach Code")}
              </button>
              <button className={order === 'document' ? 'active' : ''} disabled={split} onClick={() => setGroupBy('document')}>
                {tr("nach Dokument")}
              </button>
              <button className={order === 'weight' ? 'active' : ''} disabled={split} onClick={() => setGroupBy('weight')} title={tr("Höchstes Gewicht zuerst")}>
                {tr("nach Gewicht")}
              </button>
            </div>
            <button className="small primary" disabled={!results.length} onClick={(e) => exportMenu(e.currentTarget)}>
              <Download size={14} /> {tr("Export")}
            </button>
          </div>
        </div>
        {filter.codeIds.length > 0 && activeFilters.length > 0 && (
          <div className="active-filters" role="group" aria-label={tr("Aktive Filter")}>
            <span className="muted small">{tr("Gefiltert:")}</span>
            {activeFilters.map((f) => (
              <span key={f.key} className="chip">
                {f.label}
                <button className="icon-btn small" aria-label={tr("Filter „{0}“ entfernen", [f.label])} title={tr("Filter entfernen")} onClick={f.clear}>
                  <X size={11} />
                </button>
              </span>
            ))}
            {activeFilters.length > 1 && (
              <button className="link small" onClick={resetFilters}>
                {tr("Alle Filter zurücksetzen")}
              </button>
            )}
          </div>
        )}
        {split && (
          <div className={`filter-banner split-banner ${openCount === 0 && results.length ? 'done' : ''}`} role="status">
            <Split size={14} />
            {openCount === 0 && results.length ? (
              <span>
                <strong>{tr("Alle {0} Segmente sind auf Subcodes verteilt.", [results.length])}</strong>{' '}
                {tr("Sie können einzelne Zuordnungen noch ändern oder das Ausdifferenzieren beenden.")}
              </span>
            ) : (
              <span>
                {tr("Ausdifferenzieren von „{0}“: {1} von {2} Segmenten liegen noch direkt in der Kategorie.", [project.codes[splitParent!].name, openCount, results.length])}{' '}
                {subcodes.length
                  ? tr("Subcode anklicken – oder Segment auswählen und die Ziffer des Subcodes drücken.")
                  : tr("Noch keine Subcodes: Legen Sie beim ersten Segment einen an.")}
                {subcodes.length > 0 && (
                  <span className="split-legend" aria-hidden="true">
                    {subcodes.slice(0, 9).map((k, i) => (
                      <span key={k.id}>
                        <kbd>{i + 1}</kbd> {k.name}
                      </span>
                    ))}
                  </span>
                )}
              </span>
            )}
            <button className={openCount === 0 && results.length ? 'small primary' : 'link small'} onClick={() => setSplitOn(false)}>
              {openCount === 0 && results.length ? tr("Ausdifferenzieren beenden") : tr("Beenden")}
            </button>
          </div>
        )}
        <div className="view-scroll" tabIndex={0}>
          {filter.codeIds.length === 0 ? (
            <div className="view-empty">
              <ListChecks size={32} />
              <h2>{tr("Codes auswählen")}</h2>
              <p className="muted">
                {tr("Wählen Sie Codes (und ggf. Dokumente) aus, um alle damit codierten Textstellen gesammelt anzuzeigen – z. B. für die kategorienbasierte Auswertung entlang der Hauptkategorien.")}
              </p>
            </div>
          ) : results.length === 0 ? (
            <div className="view-empty">
              <p className="muted">{tr("Keine Segmente für diese Auswahl.")}</p>
              {activeFilters.length > 0 && (
                <button className="small" onClick={resetFilters}>
                  {tr("Filter zurücksetzen")}
                </button>
              )}
            </div>
          ) : (
            <div className="seg-list">
              {results.map((s) => {
                const d = project.documents[s.documentId];
                const c = project.codes[s.codeId];
                const groupKey = order === 'code' ? s.codeId : order === 'document' ? s.documentId : `w${s.weight ?? '-'}`;
                const header =
                  groupKey !== lastGroup ? (
                    <h3 className="seg-group" key={`h-${groupKey}`}>
                      {order === 'code' ? (
                        <>
                          <span className="swatch" style={{ background: c.color }} /> {getPath(project.codes, c.id)}
                        </>
                      ) : order === 'weight' ? (
                        <>{s.weight === undefined ? tr("Ohne Gewicht") : tr("Gewicht {0}", [s.weight])}</>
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
                      className={`seg-card ${isSel ? 'selected' : ''} ${split && s.codeId === splitParent ? 'split-open' : ''}`}
                      style={{ borderLeftColor: c.color }}
                      data-seg={s.id}
                      onClick={() => select({ kind: 'segment', id: s.id })}
                    >
                      <div className="seg-meta">
                        {order !== 'code' && (
                          <span className="seg-code">
                            <span className="swatch" style={{ background: c.color }} /> {c.name}
                          </span>
                        )}
                        <span className="muted" {...asButton()} aria-pressed={isSel} title={tr("Im Detailbereich zeigen")}>
                          {d.name}, {paragraphLabel(parasOf(d.id), s.start, s.end)}
                        </span>
                        {multiCoder && <CoderBadge project={project} id={s.coderId} withName />}
                        {order !== 'weight' && <WeightBadge weight={s.weight} />}
                        <SegTime docText={d.text} start={s.start} end={s.end} segmentId={s.id} hasMedia={!!d.media} />
                        <span className="seg-actions">
                          <button
                            className="icon-btn small"
                            title={tr("Im Dokument zeigen")}
                            onClick={(e) => {
                              e.stopPropagation();
                              showSegment(s.id);
                            }}
                          >
                            <Crosshair size={14} />
                          </button>
                          <button
                            className="icon-btn small"
                            title={tr("Codierung entfernen")}
                            onClick={(e) => {
                              e.stopPropagation();
                              A.removeSegment(s.id);
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </span>
                      </div>
                      <div className="seg-text">{readableRange(d.text, s.start, s.end)}</div>
                      {s.comment.trim() && (
                        <div className="seg-comment">
                          <MessageSquareText size={12} /> {s.comment}
                        </div>
                      )}
                      {split && (s.codeId === splitParent || subcodes.some((k) => k.id === s.codeId)) && (
                        <div className="split-chips" role="group" aria-label={tr("Subcode zuordnen")}>
                          {subcodes.map((k, i) => (
                            <button
                              key={k.id}
                              className={`split-chip ${s.codeId === k.id ? 'active' : ''}`}
                              aria-pressed={s.codeId === k.id}
                              title={s.codeId === k.id ? tr("Zurück in „{0}“", [project.codes[splitParent!].name]) : k.description.trim() || k.name}
                              onClick={(e) => {
                                e.stopPropagation();
                                assign(s, k.id, false);
                              }}
                            >
                              {i < 9 && <kbd>{i + 1}</kbd>}
                              <span className="swatch" style={{ background: k.color }} />
                              {k.name}
                            </button>
                          ))}
                          <button
                            className="split-chip new"
                            onClick={(e) => {
                              e.stopPropagation();
                              void newSubcode(s);
                            }}
                          >
                            <Plus size={12} /> {tr("Neuer Subcode …")}
                          </button>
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

function SegTime({ docText, start, end, segmentId, hasMedia }: { docText: string; start: number; end: number; segmentId: string; hasMedia: boolean }) {
  const times = segmentTimes(docText, start, end);
  if (!times) return null;
  if (!hasMedia) return <span className="seg-time-badge muted small">⏱ {times.label}</span>;
  return (
    <button
      className="seg-time-badge small"
      title={tr("Diese Stelle der Aufnahme abspielen")}
      onClick={(e) => {
        e.stopPropagation();
        playSegment(segmentId);
      }}
    >
      ▶ {times.label}
    </button>
  );
}
