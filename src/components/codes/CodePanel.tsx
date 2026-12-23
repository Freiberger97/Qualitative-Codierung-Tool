import { memo, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import {
  Plus,
  ListTree,
  MoreHorizontal,
  ChevronRight,
  ChevronDown,
  Search,
  X,
  CornerDownRight,
  StickyNote,
  ChevronsUpDown,
  ChevronsDownUp,
  Hash,
  ArrowUpAZ,
  FileUp,
  ClipboardCopy,
  Highlighter,
  Layers,
  Lock,
  LockOpen,
} from 'lucide-react';
import { getCoderIdentity } from '../../io/participant';
import type { Code, ID } from '../../model/types';
import { visibleRows, getChildren, isDescendant, matchesCodeFilter, topLevelSelection, type FlatCode } from '../../model/codeTree';
import {
  useStore,
  select,
  toggleCollapsed,
  replaceCollapsed,
  setCollapsedAll,
  setGlobalPref,
  setPending,
  setCodeMulti,
  setCodeSelectMode,
  toast,
} from '../../store/store';
import { useLongPress } from '../touch';
import { useProject, useFrequencies, treeIndex, codePreorder } from '../../store/derived';
import * as A from '../../store/actions';
import { usePendingInput } from '../../store/pendingInput';
import { openMenuAt } from '../common/Menu';
import { openCodeMenu, openMultiCodeMenu } from './codeMenu';
import { openColorMenu } from './ColorMenu';
import { openOutlineImport } from './OutlineImport';
import { importCodebookQdc } from '../../store/exportActions';
import { CODE_MIME, SELECTION_MIME, dragState } from '../dnd';
import { copyToClipboard } from '../../io/download';
import { toOutlineText } from '../../model/outline';
import type { CodeFrequency } from '../../model/stats';
import { MOD_ALT } from '../keys';
import { t, tn } from '../../i18n';

type DropPos = 'before' | 'after' | 'inside' | 'apply';

/* ------------------------------------------------------------------ */
/* Inline-Editor                                                       */
/* ------------------------------------------------------------------ */

function NameEditor({ code }: { code: Code }) {
  const [value, setValue] = useState(code.name === 'Neuer Code' && A.freshCodes.has(code.id) ? '' : code.name);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const finish = (name: string | null) => {
    if (done.current) return 'kept';
    done.current = true;
    return A.finishEditing(code.id, name);
  };

  // Seite wird verlassen: den Namen übernehmen wie beim Verlassen des Feldes
  usePendingInput(() => finish(value));

  const refocusTree = () => requestAnimationFrame(() => document.querySelector<HTMLElement>('.code-tree')?.focus());

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      const wasFresh = A.freshCodes.has(code.id);
      const res = finish(value);
      if (res === 'kept' && wasFresh && value.trim()) A.createSiblingAfter(code.id);
      else refocusTree();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(A.freshCodes.has(code.id) ? null : code.name);
      refocusTree();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      A.editIndent(code.id, value, e.shiftKey ? 'out' : 'in');
      requestAnimationFrame(() => ref.current?.focus());
    }
  };

  return (
    <input
      ref={ref}
      className="name-input"
      value={value}
      placeholder={t("Codename eingeben …")}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => finish(value)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      aria-label={t("Codename")}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Zeile                                                               */
/* ------------------------------------------------------------------ */

interface RowProps {
  row: FlatCode;
  selected: boolean;
  /** Teil einer Mehrfachauswahl */
  inMulti: boolean;
  editing: boolean;
  collapsed: boolean;
  freq: CodeFrequency | undefined;
  showNumbers: boolean;
  pendingActive: boolean;
  drop: DropPos | null;
  filtering: boolean;
  onRowClick: (id: ID, mods: { toggle: boolean; range: boolean }) => void;
  onDragOverRow: (e: DragEvent, row: FlatCode) => void;
  onDropRow: (e: DragEvent, row: FlatCode) => void;
}

const CodeRow = memo(function CodeRow(props: RowProps) {
  const { row, selected, editing, collapsed, freq, showNumbers, pendingActive, drop, filtering } = props;
  const c = row.code;
  // Tablet: langes Drücken öffnet das Menü (statt Rechtsklick)
  const longPress = useLongPress((x, y) => {
    const st = useStore.getState();
    if (!st.codeMulti.includes(c.id)) select({ kind: 'code', id: c.id }, { keepMulti: st.codeSelectMode });
    openCodeMenu(c.id, x, y);
  });
  const count = row.hasChildren && collapsed ? freq?.total ?? 0 : freq?.own ?? 0;
  const aggregated = row.hasChildren && collapsed;
  return (
    <div
      className={`code-row depth-${Math.min(row.depth, 6)} ${selected ? 'selected' : ''} ${props.inMulti ? 'multi' : ''} ${pendingActive ? 'can-apply' : ''} ${
        drop ? `drop-${drop}` : ''
      }`}
      data-code-id={c.id}
      role="treeitem"
      aria-level={row.depth + 1}
      aria-selected={selected}
      aria-expanded={row.hasChildren ? !collapsed : undefined}
      draggable={!editing}
      onDragStart={(e) => {
        const st = useStore.getState();
        const ids = st.codeMulti.includes(c.id) ? topLevelSelection(st.project!.codes, st.codeMulti) : [c.id];
        e.dataTransfer.setData(CODE_MIME, ids.join('\n'));
        e.dataTransfer.effectAllowed = 'move';
        dragState.codeIds = ids;
      }}
      onDragEnd={() => (dragState.codeIds = [])}
      onDragOver={(e) => props.onDragOverRow(e, row)}
      onDrop={(e) => props.onDropRow(e, row)}
      onClick={(e) => {
        if (longPress.wasLong()) return;
        props.onRowClick(c.id, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey });
      }}
      onPointerDown={longPress.onPointerDown}
      onPointerMove={longPress.onPointerMove}
      onPointerUp={longPress.onPointerUp}
      onPointerCancel={longPress.onPointerCancel}
      onDoubleClick={() => useStore.setState({ editingCodeId: c.id })}
      onContextMenu={(e) => {
        e.preventDefault();
        if (!useStore.getState().codeMulti.includes(c.id)) select({ kind: 'code', id: c.id });
        openCodeMenu(c.id, e.clientX, e.clientY);
      }}
      title={c.description ? `${c.name}\n\n${c.description}` : c.name}
    >
      <span className="indent" style={{ width: row.depth * 16 }} />
      {row.hasChildren ? (
        <button
          className="twisty"
          tabIndex={-1}
          aria-label={collapsed ? t("Ausklappen") : t("Einklappen")}
          onClick={(e) => {
            e.stopPropagation();
            if (!filtering) toggleCollapsed(c.id);
          }}
        >
          {collapsed && !filtering ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
      ) : (
        <span className="twisty-spacer" />
      )}
      <button
        className="swatch-btn"
        tabIndex={-1}
        style={{ background: c.color }}
        aria-label={t("Farbe ändern")}
        title={t("Farbe ändern")}
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          openColorMenu(c.id, r.left, r.bottom + 4);
        }}
      />
      {showNumbers && <span className="code-number">{row.number}</span>}
      {editing ? <NameEditor code={c} /> : <span className="code-name">{c.name}</span>}
      {!editing && c.memo.trim() && (
        <span className="memo-indicator" title={t("Hat ein Memo")}>
          <StickyNote size={12} />
        </span>
      )}
      {!editing && (
        <>
          <span className="row-tools">
            <button
              className="icon-btn small"
              tabIndex={-1}
              title={t("Neuer Subcode")}
              aria-label={t("Neuer Subcode")}
              onClick={(e) => {
                e.stopPropagation();
                A.createChild(c.id);
              }}
            >
              <CornerDownRight size={13} />
            </button>
            <button
              className="icon-btn small"
              tabIndex={-1}
              title={t("Weitere Aktionen")}
              aria-label={t("Weitere Aktionen")}
              onClick={(e) => {
                e.stopPropagation();
                if (!useStore.getState().codeMulti.includes(c.id)) select({ kind: 'code', id: c.id });
                const r = e.currentTarget.getBoundingClientRect();
                openCodeMenu(c.id, r.left, r.bottom + 2);
              }}
            >
              <MoreHorizontal size={14} />
            </button>
          </span>
          <span
            className={`badge ${count === 0 ? 'zero' : ''} ${aggregated ? 'aggregated' : ''}`}
            title={
              freq
                ? t("{0} direkt · {1} inkl. Subcodes · in {2}", [tn("{0} Segment", "{0} Segmente", freq.own), freq.total, tn("{0} Dokument", "{0} Dokumenten", freq.docsTotal)])
                : t("Keine Segmente")
            }
          >
            {aggregated && count > 0 ? `Σ ${count}` : count}
          </span>
        </>
      )}
    </div>
  );
});

/* ------------------------------------------------------------------ */
/* Panel                                                               */
/* ------------------------------------------------------------------ */

/** Markierte Textstelle, die ein Klick im Codebaum codiert – nur, solange das Dokument zu sehen ist */
const codingTarget = (s: ReturnType<typeof useStore.getState>) => (s.view === 'document' ? s.pending : null);

export function CodePanel() {
  const project = useProject();
  const freqs = useFrequencies();
  const collapsed = useStore((s) => s.collapsed);
  const filter = useStore((s) => s.codeFilter);
  const selection = useStore((s) => s.selection);
  const editingId = useStore((s) => s.editingCodeId);
  const showNumbers = useStore((s) => s.showNumbers);
  const pending = useStore(codingTarget);
  const lock = useStore((s) => s.project?.codebookLock);
  const lockedForMe = !!lock && lock.by !== getCoderIdentity().id;
  const codeMulti = useStore((s) => s.codeMulti);
  const selectMode = useStore((s) => s.codeSelectMode);
  const multiSet = useMemo(() => new Set(codeMulti), [codeMulti]);
  /** Ausgangspunkt für Umschalt-Klick / Umschalt-Pfeil */
  const anchorRef = useRef<ID | null>(null);
  const [drop, setDrop] = useState<{ id: ID | 'root'; pos: DropPos } | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);

  const collapsedSet = useMemo(() => new Set(Object.keys(collapsed)), [collapsed]);
  const rows = useMemo(
    () => visibleRows(project.codes, collapsedSet, filter, treeIndex(project.codes)),
    [project.codes, collapsedSet, filter],
  );
  const selectedId = selection?.kind === 'code' ? selection.id : null;
  const total = Object.keys(project.codes).length;

  // Ausgewählte Zeile sichtbar halten
  useEffect(() => {
    if (!selectedId) return;
    treeRef.current?.querySelector(`[data-code-id="${selectedId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selectedId, rows]);

  /** Bereich zwischen Anker und `id` (in sichtbarer Reihenfolge) */
  const rangeTo = (id: ID): ID[] => {
    // Ohne bestehende Mehrfachauswahl ist der bisher ausgewählte Code der Anker
    if (!useStore.getState().codeMulti.length || !anchorRef.current) anchorRef.current = selectedId ?? id;
    const a = rows.findIndex((r) => r.code.id === anchorRef.current);
    const b = rows.findIndex((r) => r.code.id === id);
    if (a < 0 || b < 0) return [id];
    const [from, to] = a <= b ? [a, b] : [b, a];
    // beim Filtern nur Treffer – die mitgezeigten Oberkategorien sind bloß Kontext
    return rows
      .slice(from, to + 1)
      .filter((r) => r.code.id === id || r.code.id === anchorRef.current || matchesCodeFilter(r.code, filter))
      .map((r) => r.code.id);
  };

  const onRowClick = (id: ID, mods: { toggle: boolean; range: boolean } = { toggle: false, range: false }) => {
    const st = useStore.getState();
    if (codingTarget(st)) {
      A.applyCode(id);
      select({ kind: 'code', id });
      return;
    }
    if (st.codeSelectMode && !mods.range) {
      const next = st.codeMulti.includes(id) ? st.codeMulti.filter((x) => x !== id) : [...st.codeMulti, id];
      if (next.length) select({ kind: 'code', id: next.includes(id) ? id : next[next.length - 1] }, { keepMulti: true });
      setCodeMulti(next);
      return;
    }
    if (mods.range) {
      select({ kind: 'code', id }, { keepMulti: true });
      setCodeMulti(rangeTo(id));
    } else if (mods.toggle) {
      const current = st.codeMulti.length ? st.codeMulti : selectedId ? [selectedId] : [];
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
      const focus = next.includes(id) ? id : next[next.length - 1];
      if (focus) select({ kind: 'code', id: focus }, { keepMulti: true });
      setCodeMulti(next);
      anchorRef.current = id;
    } else {
      select({ kind: 'code', id });
      anchorRef.current = id;
    }
    treeRef.current?.focus({ preventScroll: true });
  };

  /* ---------------- Drag & Drop ---------------- */

  const draggedCodes = (e: DragEvent): ID[] => {
    const data = e.dataTransfer.getData(CODE_MIME);
    const ids = data ? data.split('\n').filter((id) => project.codes[id]) : dragState.codeIds;
    dragState.codeIds = [];
    return ids;
  };

  const onDragOverRow = (e: DragEvent, row: FlatCode) => {
    const types = e.dataTransfer.types;
    if (types.includes(SELECTION_MIME)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (drop?.id !== row.code.id || drop.pos !== 'apply') setDrop({ id: row.code.id, pos: 'apply' });
      return;
    }
    if (!types.includes(CODE_MIME)) return;
    const dragged = dragState.codeIds;
    if (!dragged.length) return;
    if (dragged.some((d) => d === row.code.id || isDescendant(project.codes, d, row.code.id))) {
      setDrop(null);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const y = (e.clientY - rect.top) / rect.height;
    const pos: DropPos = y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside';
    if (drop?.id !== row.code.id || drop.pos !== pos) setDrop({ id: row.code.id, pos });
  };

  const onDropRow = (e: DragEvent, row: FlatCode) => {
    e.preventDefault();
    e.stopPropagation();
    const target = row.code;
    const pos = drop?.id === target.id ? drop.pos : null;
    setDrop(null);
    const selData = e.dataTransfer.getData(SELECTION_MIME);
    if (selData) {
      try {
        const sel = JSON.parse(selData) as { documentId: ID; start: number; end: number };
        A.applyCode(target.id, sel);
        setPending(null);
        window.getSelection()?.removeAllRanges();
        select({ kind: 'code', id: target.id });
      } catch {
        /* ignorieren */
      }
      return;
    }
    const dragged = draggedCodes(e);
    if (!dragged.length || !pos || dragged.includes(target.id)) return;
    if (pos === 'inside') {
      A.moveCodesTo(dragged, target.id);
      return;
    }
    const siblings = getChildren(project.codes, target.parentId ?? null).filter((c) => !dragged.includes(c.id));
    const idx = siblings.findIndex((c) => c.id === target.id);
    A.moveCodesTo(dragged, target.parentId ?? null, pos === 'before' ? idx : idx + 1);
  };

  const onDropRoot = (e: DragEvent) => {
    setDrop(null);
    const dragged = draggedCodes(e);
    if (!dragged.length) return;
    e.preventDefault();
    A.moveCodesTo(dragged, null);
  };

  /* ---------------- Tastatur ---------------- */

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editingId) return;
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const idx = rows.findIndex((r) => r.code.id === selectedId);
    const cur = idx >= 0 ? rows[idx] : null;
    const mod = e.ctrlKey || e.metaKey;
    const multi = useStore.getState().codeMulti;
    const go = (i: number) => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, i))];
      if (!r) return;
      if (e.shiftKey) {
        select({ kind: 'code', id: r.code.id }, { keepMulti: true });
        setCodeMulti(rangeTo(r.code.id));
      } else {
        select({ kind: 'code', id: r.code.id });
        anchorRef.current = r.code.id;
      }
    };
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (e.altKey && cur) A.moveCodeDown(cur.code.id);
        else go(idx + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (e.altKey && cur) A.moveCodeUp(cur.code.id);
        else go(idx < 0 ? 0 : idx - 1);
        break;
      case 'ArrowRight':
        e.preventDefault();
        // Alt+→ / ← rückt ein bzw. aus, wie Alt+↑ / ↓ verschiebt (Tab bleibt der Weg aus dem Baum hinaus).
        // Alt+Umschalt+→ / ← geht weiterhin, schaltet unter Windows aber oft die Tastaturbelegung um.
        if (e.altKey) {
          if (cur) A.indentCode(cur.code.id);
          break;
        }
        if (cur?.hasChildren) {
          if (collapsed[cur.code.id]) toggleCollapsed(cur.code.id, false);
          else go(idx + 1);
        }
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (e.altKey) {
          if (cur) A.outdentCode(cur.code.id);
          break;
        }
        if (cur) {
          if (cur.hasChildren && !collapsed[cur.code.id]) toggleCollapsed(cur.code.id, true);
          else if (cur.code.parentId) select({ kind: 'code', id: cur.code.parentId });
        }
        break;
      case 'Home':
        e.preventDefault();
        go(0);
        break;
      case 'End':
        e.preventDefault();
        go(rows.length - 1);
        break;
      case 'Enter':
        e.preventDefault();
        if (codingTarget(useStore.getState()) && cur) A.applyCode(cur.code.id);
        else if (mod && cur) A.createChild(cur.code.id);
        else if (cur) A.createSiblingAfter(cur.code.id);
        else A.createCode();
        break;
      case 'Insert':
        e.preventDefault();
        if (cur) A.createChild(cur.code.id);
        else A.createCode();
        break;
      case 'F2':
        e.preventDefault();
        if (cur) useStore.setState({ editingCodeId: cur.code.id });
        break;
      case 'Delete':
      case 'Backspace':
        if (multi.length > 1) {
          e.preventDefault();
          void A.deleteCodesInteractive(multi);
        } else if (cur) {
          e.preventDefault();
          void A.deleteCodeInteractive(cur.code.id);
        }
        break;
      case ' ':
        if (cur?.hasChildren) {
          e.preventDefault();
          toggleCollapsed(cur.code.id);
        }
        break;
      case 'Escape':
        if (codingTarget(useStore.getState())) {
          setPending(null);
          window.getSelection()?.removeAllRanges();
        } else if (multi.length || useStore.getState().codeSelectMode) {
          e.preventDefault();
          setCodeSelectMode(false);
        }
        break;
      case 'ContextMenu':
        if (multi.length > 1) {
          e.preventDefault();
          const el = treeRef.current?.querySelector(`[data-code-id="${selectedId}"]`) ?? treeRef.current;
          const r = el!.getBoundingClientRect();
          openMultiCodeMenu(multi, r.left + 24, r.bottom);
        } else if (cur) {
          e.preventDefault();
          const el = treeRef.current?.querySelector(`[data-code-id="${cur.code.id}"]`);
          const r = el!.getBoundingClientRect();
          openCodeMenu(cur.code.id, r.left + 24, r.bottom);
        }
        break;
      default:
        if (mod && e.key.toLowerCase() === 'a' && rows.length) {
          e.preventDefault();
          // beim Filtern nur die Treffer auswählen, nicht die als Kontext gezeigten Oberkategorien
          // (Löschen oder Zusammenführen träfe sonst alle ausgeblendeten Subcodes mit)
          const hits = rows.filter((r) => matchesCodeFilter(r.code, filter));
          if (!hits.length) break;
          if (!selectedId || !hits.some((r) => r.code.id === selectedId)) select({ kind: 'code', id: hits[0].code.id }, { keepMulti: true });
          setCodeMulti(hits.map((r) => r.code.id));
        } else if (mod && e.key.toLowerCase() === 'm' && multi.length > 1) {
          e.preventDefault();
          void A.mergeCodesInteractive(multi);
        } else if (mod && e.key.toLowerCase() === 'd' && cur) {
          e.preventDefault();
          A.duplicateCode(cur.code.id);
        } else if (mod && e.key.toLowerCase() === 'm' && cur) {
          e.preventDefault();
          void A.mergeCodeInteractive(cur.code.id);
        }
    }
  };

  /* ---------------- Menüs ---------------- */

  const allParentIds = () => codePreorder(project.codes).filter((r) => r.hasChildren).map((r) => r.code.id);

  const expandToLevel = (level: number) => {
    const next: Record<ID, true> = {};
    for (const r of codePreorder(project.codes)) if (r.hasChildren && r.depth >= level - 1) next[r.code.id] = true;
    replaceCollapsed(next);
  };

  const moreMenu = (el: HTMLElement) =>
    openMenuAt(el, [
      { header: t("Ansicht") },
      { label: t("Alle aufklappen"), icon: <ChevronsUpDown size={15} />, onClick: () => setCollapsedAll(allParentIds(), false) },
      { label: t("Alle einklappen"), icon: <ChevronsDownUp size={15} />, onClick: () => setCollapsedAll(allParentIds(), true) },
      { label: t("Nur Hauptkategorien"), icon: <Layers size={15} />, onClick: () => expandToLevel(1) },
      { label: t("Bis Ebene 2"), icon: <Layers size={15} />, onClick: () => expandToLevel(2) },
      { label: t("Bis Ebene 3"), icon: <Layers size={15} />, onClick: () => expandToLevel(3) },
      {
        label: showNumbers ? t("Nummerierung ausblenden") : t("Nummerierung einblenden"),
        icon: <Hash size={15} />,
        onClick: () => setGlobalPref('showNumbers', !showNumbers),
      },
      { divider: true },
      { header: t("Organisieren") },
      lock
        ? { label: lockedForMe ? t("Sperre aufheben (gesetzt von {0}) …", [lock.byName]) : t("Sperre des Kategoriensystems aufheben"), icon: <LockOpen size={15} />, onClick: () => void A.unlockCodebookInteractive() }
        : { label: t("Kategoriensystem sperren …"), icon: <Lock size={15} />, onClick: () => void A.lockCodebookInteractive() },
      { label: t("Gliederung einfügen …"), icon: <ListTree size={15} />, onClick: () => openOutlineImport(selectedId) },
      { label: t("Hauptkategorien alphabetisch sortieren"), icon: <ArrowUpAZ size={15} />, onClick: () => A.sortChildren(null, false) },
      { label: t("Alle Ebenen alphabetisch sortieren"), icon: <ArrowUpAZ size={15} />, onClick: () => A.sortChildren(null, true) },
      { label: t("REFI-QDA-Codebuch importieren …"), icon: <FileUp size={15} />, onClick: importCodebookQdc },
      {
        label: t("Codesystem als Gliederung kopieren"),
        icon: <ClipboardCopy size={15} />,
        onClick: async () => {
          const ok = await copyToClipboard(toOutlineText(A.subtreeOutline(null)));
          toast(ok ? t("Gliederung kopiert") : t("Kopieren fehlgeschlagen"), ok ? 'success' : 'error');
        },
      },
    ]);

  const pendingText = pending ? project.documents[pending.documentId]?.text.slice(pending.start, pending.end) : '';

  return (
    <section className="panel code-panel">
      <div className="panel-header">
        <h2>
          {t("Codesystem")}{' '} <span className="count">{total}</span>
          {lock && (
            <span
              className={`codebook-lock ${lockedForMe ? 'foreign' : ''}`}
              title={
                lockedForMe
                  ? t("Gesperrt von {0}: Codes können nicht geändert werden – Codieren ist möglich.", [lock.byName])
                  : t("Von Ihnen gesperrt: Nur Sie können das Kategoriensystem ändern.")
              }
            >
              <Lock size={12} />
            </span>
          )}
        </h2>
        <div className="panel-actions">
          <button
            className="icon-btn"
            title={lockedForMe ? t("Kategoriensystem gesperrt") : t("Neuer Code auf oberster Ebene")}
            aria-label={t("Neuer Code")}
            disabled={lockedForMe}
            onClick={() => A.createCode({ parentId: null })}
          >
            <Plus size={16} />
          </button>
          <button
            className="icon-btn"
            title={t("Neuer Subcode des ausgewählten Codes (Strg+Enter)")}
            aria-label={t("Neuer Subcode")}
            disabled={!selectedId || lockedForMe}
            onClick={() => selectedId && A.createChild(selectedId)}
          >
            <CornerDownRight size={16} />
          </button>
          <button className="icon-btn" title={t("Codes aus Gliederung anlegen")} aria-label={t("Gliederung einfügen")} onClick={() => openOutlineImport(selectedId)}>
            <ListTree size={16} />
          </button>
          <button className="icon-btn" title={t("Weitere Optionen")} aria-label={t("Weitere Optionen")} onClick={(e) => moreMenu(e.currentTarget)}>
            <MoreHorizontal size={16} />
          </button>
        </div>
      </div>
      <div className="search-box">
        <Search size={14} />
        <input
          value={filter}
          placeholder={t("Codes filtern …")}
          onChange={(e) => useStore.setState({ codeFilter: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') useStore.setState({ codeFilter: '' });
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (rows[0]) select({ kind: 'code', id: rows[0].code.id });
              treeRef.current?.focus();
            }
          }}
        />
        {filter && (
          <button className="icon-btn small" onClick={() => useStore.setState({ codeFilter: '' })} aria-label={t("Filter löschen")}>
            <X size={13} />
          </button>
        )}
      </div>
      {pending && (
        <div className="apply-banner">
          <Highlighter size={14} />
          <span>
            {t('Code anklicken, um „{0}“ zu codieren', [pendingText && pendingText.length > 40 ? `${pendingText.slice(0, 40)}…` : pendingText])}
          </span>
          <button
            className="icon-btn small"
            aria-label={t("Markierung aufheben")}
            onClick={() => {
              setPending(null);
              window.getSelection()?.removeAllRanges();
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}
      {(codeMulti.length > 1 || selectMode) && (
        <div className="multi-banner" role="status">
          <span>
            {selectMode && t("Auswahlmodus: ")}
            <strong>{codeMulti.length}</strong> {codeMulti.length === 1 ? t("Code") : t("Codes")} {t("ausgewählt")}
          </span>
          <button
            className="small"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openMultiCodeMenu(codeMulti, r.left, r.bottom + 4);
            }}
          >
            {t("Aktionen")}{' '} <ChevronDown size={13} />
          </button>
          {selectMode ? (
            <button className="small" onClick={() => setCodeSelectMode(false)}>
              {t("Fertig")}
            </button>
          ) : (
            <button className="icon-btn small" aria-label={t("Auswahl aufheben")} title={t("Auswahl aufheben (Esc)")} onClick={() => setCodeMulti([])}>
              <X size={13} />
            </button>
          )}
        </div>
      )}
      <div
        className={`panel-body code-tree ${drop?.id === 'root' ? 'drop-inside' : ''}`}
        ref={treeRef}
        tabIndex={0}
        // ohne Einträge ist es (noch) kein Baum: ein leerer „tree“ verletzt die ARIA-Regeln
        role={rows.length ? 'tree' : 'region'}
        aria-label={t("Codesystem")}
        onKeyDown={onKeyDown}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(CODE_MIME)) {
            e.preventDefault();
            if (drop?.id !== 'root') setDrop({ id: 'root', pos: 'inside' });
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null);
        }}
        onDrop={onDropRoot}
      >
        {total === 0 ? (
          <div className="empty-hint">
            <p>
              <strong>{t("Noch keine Codes.")}</strong>
            </p>
            <p className="muted small">
              {t("Legen Sie Kategorien deduktiv aus Ihrer Theorie an oder entwickeln Sie sie induktiv beim Lesen des Materials.")}
            </p>
            <button className="primary small" onClick={() => A.createCode()}>
              <Plus size={14} /> {t("Ersten Code anlegen")}
            </button>
            <button className="small" onClick={() => openOutlineImport(null)}>
              <ListTree size={14} /> {t("Gliederung einfügen")}
            </button>
          </div>
        ) : rows.length === 0 ? (
          <div className="empty-hint muted">{t('Keine Codes passen zu „{0}“.', [filter])}</div>
        ) : (
          rows.map((row) => (
            <CodeRow
              key={row.code.id}
              row={row}
              selected={row.code.id === selectedId || multiSet.has(row.code.id)}
              inMulti={multiSet.has(row.code.id)}
              editing={row.code.id === editingId}
              collapsed={!!collapsed[row.code.id]}
              freq={freqs.get(row.code.id)}
              showNumbers={showNumbers}
              pendingActive={!!pending}
              drop={drop?.id === row.code.id ? drop.pos : null}
              filtering={!!filter.trim()}
              onRowClick={onRowClick}
              onDragOverRow={onDragOverRow}
              onDropRow={onDropRow}
            />
          ))
        )}
        {total > 0 && <div className="tree-drop-tail" />}
      </div>
      <div className="panel-footer tree-hint">
        <kbd>{t("Enter")}</kbd> {t("neuer Code ·")}{' '} <kbd>{t("{0}→", [MOD_ALT])}</kbd> {t("einrücken ·")}{' '} <kbd>{t("{0}←", [MOD_ALT])}</kbd> {t("ausrücken ·")}{' '} <kbd>F2</kbd> {t("umbenennen ·")}{' '} <kbd>{t("Strg")}</kbd>/<kbd>⇧</kbd>{t("+Klick Mehrfachauswahl")}
      </div>
    </section>
  );
}
