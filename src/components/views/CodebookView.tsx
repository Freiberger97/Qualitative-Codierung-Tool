import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Download, ListTree, Plus, Search, AlertCircle, Printer, Columns3 } from 'lucide-react';
import type { ID } from '../../model/types';
import { visibleRows } from '../../model/codeTree';
import { useStore, select, toggleCollapsed } from '../../store/store';
import { useProject, useFrequencies, treeIndex } from '../../store/derived';
import * as A from '../../store/actions';
import { usePendingInput } from '../../store/pendingInput';
import { AutoTextarea, useFitHeight } from '../common/AutoTextarea';
import { openMenuAt } from '../common/Menu';
import { exportCodebook, printCodebook } from '../../store/exportActions';
import { openOutlineImport } from '../codes/OutlineImport';
import { openCodeMenu } from '../codes/codeMenu';
import { loadUiPref, saveUiPref } from '../../io/persistence';
import { t, tn } from '../../i18n';
import { isNativeApp } from '../../native/platform';
import { mayEditCodebook } from '../../model/codebookLock';
import { getCoderIdentity } from '../../io/participant';

type Col = 'description' | 'anchorExamples' | 'codingRules' | 'memo';
const COLS: { key: Col; label: string; placeholder: string }[] = [
  { key: 'description', label: t("Definition"), placeholder: t("Definition fehlt") },
  { key: 'anchorExamples', label: t("Ankerbeispiel(e)"), placeholder: '—' },
  { key: 'codingRules', label: t("Kodierregeln / Abgrenzung"), placeholder: '—' },
  { key: 'memo', label: t("Memo"), placeholder: '—' },
];

/** Codierleitfaden: das gesamte Kategoriensystem als bearbeitbare Tabelle. */
export function CodebookView() {
  const project = useProject();
  const freqs = useFrequencies();
  const collapsed = useStore((s) => s.collapsed);
  const showNumbers = useStore((s) => s.showNumbers);
  const selection = useStore((s) => s.selection);
  const [filter, setFilter] = useState('');
  /** „Ohne Definition“: gemerkte Codes – eine Zeile verschwindet nicht, während man ihre Definition schreibt */
  const [missing, setMissing] = useState<Set<ID> | null>(null);
  const lock = project.codebookLock;
  const readOnly = !mayEditCodebook(lock, getCoderIdentity().id);
  const lockTitle = readOnly ? t("Kategoriensystem gesperrt (von {0})", [lock?.byName ?? '']) : undefined;
  const [cols, setCols] = useState<Record<Col, boolean>>(() =>
    loadUiPref('global', 'codebookCols', { description: true, anchorExamples: true, codingRules: true, memo: false }),
  );
  const [newRoot, setNewRoot] = useState('');

  const collapsedSet = useMemo(() => new Set(Object.keys(collapsed)), [collapsed]);
  const rows = useMemo(() => {
    let r = visibleRows(project.codes, collapsedSet, filter, treeIndex(project.codes));
    if (missing) r = r.filter((x) => missing.has(x.code.id) || !x.code.description.trim());
    return r;
  }, [project.codes, collapsedSet, filter, missing]);

  const all = Object.values(project.codes);
  const defined = all.filter((c) => c.description.trim()).length;
  const withAnchor = all.filter((c) => c.anchorExamples.trim()).length;
  const selectedId = selection?.kind === 'code' ? selection.id : null;
  // Ein eben angelegter Code bliebe hinter dem Filter unsichtbar
  const known = useRef(project.codes);
  useEffect(() => {
    if (selectedId && project.codes[selectedId] && !known.current[selectedId]) setFilter('');
    known.current = project.codes;
  }, [selectedId, project.codes]);
  const activeCols = COLS.filter((c) => cols[c.key]);
  const gridTemplate = `minmax(240px, 1.1fr) ${activeCols.map((c) => (c.key === 'description' ? 'minmax(220px, 1.4fr)' : 'minmax(170px, 1fr)')).join(' ')} 64px`;
  const minWidth = 240 + activeCols.reduce((n, c) => n + (c.key === 'description' ? 220 : 170), 0) + 64;

  const toggleCol = (k: Col) => {
    const next = { ...cols, [k]: !cols[k] };
    setCols(next);
    saveUiPref('global', 'codebookCols', next);
  };

  const exportMenu = (el: HTMLElement) =>
    openMenuAt(
      el,
      [
        { header: t("Codierleitfaden exportieren") },
        { label: t("Word-Dokument (.doc)"), onClick: () => exportCodebook('word') },
        { label: 'HTML', onClick: () => exportCodebook('html') },
        { label: t("Markdown"), onClick: () => exportCodebook('md') },
        { label: t("Tabelle (CSV/Excel)"), onClick: () => exportCodebook('csv') },
        { label: t("Gliederung (TXT)"), onClick: () => exportCodebook('txt') },
        { label: t("REFI-QDA-Codebuch (.qdc)"), onClick: () => exportCodebook('qdc') },
        // Android-App: Die WebView kann nicht drucken
        ...(isNativeApp() ? [] : [{ divider: true as const }, { label: t("Drucken / als PDF speichern …"), icon: <Printer size={15} />, onClick: printCodebook }]),
      ],
      'right',
    );

  const colMenu = (el: HTMLElement) =>
    openMenuAt(
      el,
      [
        { header: t("Spalten") },
        ...COLS.map((c) => ({
          label: `${cols[c.key] ? '✓ ' : '   '}${c.label}`,
          onClick: () => toggleCol(c.key),
        })),
      ],
      'right',
    );

  return (
    <div className="view codebook-view">
      <div className="view-toolbar">
        <div className="toolbar-title">
          <BookOpen size={18} className="accent" />
          <div>
            <h2>{t("Codierleitfaden")}</h2>
            <span className="muted small">
              {tn("{0} Kategorie", "{0} Kategorien", all.length)} · {defined} {t("mit Definition ·")}{' '} {withAnchor} {t("mit Ankerbeispiel")}
            </span>
          </div>
        </div>
        <div className="toolbar-group">
          <div className="search-box inline">
            <Search size={14} />
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("Kategorien filtern …")} />
          </div>
          <button
            className={`small ${missing ? 'toggled-btn' : ''}`}
            aria-pressed={!!missing}
            onClick={() => setMissing(missing ? null : new Set(all.filter((c) => !c.description.trim()).map((c) => c.id)))}
            title={t("Nur Kategorien ohne Definition anzeigen")}
          >
            <AlertCircle size={14} /> {t("Ohne Definition (")}{all.length - defined})
          </button>
          <button className="small" onClick={(e) => colMenu(e.currentTarget)}>
            <Columns3 size={14} /> {t("Spalten")}
          </button>
          <button className="small" onClick={() => openOutlineImport(selectedId)}>
            <ListTree size={14} /> {t("Gliederung einfügen")}
          </button>
          <button className="small primary" onClick={(e) => exportMenu(e.currentTarget)}>
            <Download size={14} /> {t("Export")}
          </button>
        </div>
      </div>
      <div className="view-scroll" tabIndex={0}>
        <div className="codebook-table" style={{ gridTemplateColumns: gridTemplate, minWidth }} role="table">
          <div className="cb-head" role="row">
            <div role="columnheader">{t("Kategorie")}</div>
            {activeCols.map((c) => (
              <div key={c.key} role="columnheader">
                {c.label}
              </div>
            ))}
            <div role="columnheader" className="num" title={t("Codierte Segmente (inkl. Subcodes)")}>
              n
            </div>
          </div>
          {rows.map((r) => {
            const c = r.code;
            const f = freqs.get(c.id);
            const isCollapsed = !!collapsed[c.id];
            return (
              <div
                key={c.id}
                className={`cb-row depth-${Math.min(r.depth, 4)} ${selectedId === c.id ? 'selected' : ''}`}
                role="row"
                onClick={() => select({ kind: 'code', id: c.id })}
                onFocus={() => selectedId !== c.id && select({ kind: 'code', id: c.id })}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openCodeMenu(c.id, e.clientX, e.clientY);
                }}
              >
                <div className="cb-name" style={{ paddingLeft: 8 + r.depth * 18 }} role="cell">
                  {r.hasChildren ? (
                    <button
                      className="twisty"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCollapsed(c.id);
                      }}
                      aria-label={isCollapsed ? t("Ausklappen") : t("Einklappen")}
                    >
                      {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    </button>
                  ) : (
                    <span className="twisty-spacer" />
                  )}
                  <span className="swatch" style={{ background: c.color }} />
                  {showNumbers && <span className="code-number">{r.number}</span>}
                  <CodeNameCell id={c.id} name={c.name} readOnly={readOnly} title={lockTitle} />
                </div>
                {activeCols.map((col) => (
                  <div key={col.key} role="cell" className={`cb-cell ${col.key} ${col.key === 'description' && !c.description.trim() ? 'missing' : ''}`}>
                    <AutoTextarea
                      key={c.id + col.key}
                      value={c[col.key]}
                      onChange={(v) => A.setCodeField(c.id, col.key, v)}
                      placeholder={col.placeholder}
                      minRows={1}
                      readOnly={readOnly && col.key !== 'memo'}
                      title={col.key === 'memo' ? undefined : lockTitle}
                      ariaLabel={t('{0} von {1}', [col.label, c.name])}
                    />
                  </div>
                ))}
                <div className="num" role="cell" title={t("{0} direkt, {1} inkl. Subcodes", [f?.own ?? 0, f?.total ?? 0])}>
                  {r.hasChildren ? (
                    <>
                      {f?.own ?? 0}
                      <span className="muted small"> ({f?.total ?? 0})</span>
                    </>
                  ) : (
                    f?.own ?? 0
                  )}
                </div>
              </div>
            );
          })}
          <div className="cb-add" role="row">
            <div role="cell" className="cb-add-cell">
            <Plus size={14} />
            <input
              value={newRoot}
              disabled={readOnly}
              title={lockTitle}
              aria-label={t("Neue Hauptkategorie")}
              placeholder={t("Neue Hauptkategorie … (Enter)")}
              onChange={(e) => setNewRoot(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newRoot.trim()) {
                  A.createCode({ name: newRoot.trim(), edit: false });
                  setNewRoot('');
                }
              }}
            />
            </div>
          </div>
        </div>
        {rows.length === 0 && all.length > 0 && <p className="muted pad center">{t("Keine passenden Kategorien.")}</p>}
      </div>
    </div>
  );
}

function CodeNameCell({ id, name, readOnly, title }: { id: ID; name: string; readOnly?: boolean; title?: string }) {
  const [local, setLocal] = useState(name);
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const cancelled = useRef(false);
  const value = focused ? local : name;
  useFitHeight(ref, value);
  usePendingInput(() => focused && !cancelled.current && local.trim() && local !== name && A.renameCode(id, local));
  return (
    <textarea
      ref={ref}
      rows={1}
      className="cb-name-input"
      value={value}
      readOnly={readOnly}
      title={title}
      onFocus={() => {
        cancelled.current = false;
        setLocal(name);
        setFocused(true);
      }}
      onChange={(e) => setLocal(e.target.value.replace(/\n/g, ' '))}
      onBlur={() => {
        setFocused(false);
        if (cancelled.current) return;
        if (local.trim() && local !== name) A.renameCode(id, local);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.target as HTMLTextAreaElement).blur();
        }
        if (e.key === 'Escape') {
          // verwerfen: blur() läuft sofort und sähe sonst noch den bearbeiteten Namen
          e.stopPropagation();
          cancelled.current = true;
          setLocal(name);
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
      aria-label={t("Kategoriename")}
    />
  );
}
