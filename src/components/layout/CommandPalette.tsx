import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FileText, Headphones, Search, Upload, ClipboardPaste, Plus, ListTree, Undo2, Redo2, PanelRight, CornerDownLeft } from 'lucide-react';
import type { MenuItem } from '../common/Menu';
import type { ViewKind } from '../../store/store';
import { useStore, openDocument, select, setView, setGlobalPref, toggleCollapsed, undo, redo } from '../../store/store';
import * as A from '../../store/actions';
import { getAncestors, getPath } from '../../model/codeTree';
import { allDocumentsOrdered } from '../../model/projectOps';
import { codePreorder } from '../../store/derived';
import { searchPalette, type PaletteEntry } from '../../model/palette';
import { openModal } from '../common/modal';
import { importDocumentsInteractive, newDocumentFromText } from '../documents/DocumentPanel';
import { openOutlineImport } from '../codes/OutlineImport';
import { t } from '../../i18n';

/**
 * Schnellzugriff (Strg/⌘+K): Dokumente, Codes, Ansichten und Befehle per
 * Tastatur finden und öffnen.
 */

interface Cmd {
  key: string;
  group: string;
  icon?: ReactNode;
  run: () => void;
  /** Umschalt+Enter (z. B. Segmente eines Codes anzeigen) */
  alt?: { label: string; run: () => void };
}

type ViewDef = { id: ViewKind; label: string; icon: JSX.Element; title: string };

function buildEntries(views: ViewDef[], menu: MenuItem[]): PaletteEntry<Cmd>[] {
  const st = useStore.getState();
  const project = st.project!;
  const out: PaletteEntry<Cmd>[] = [];

  for (const v of views)
    out.push({ label: v.label, hint: v.title, rank: 0, data: { key: `view:${v.id}`, group: t('Ansicht'), icon: v.icon, run: () => setView(v.id) } });

  // zuletzt verwendete Codes zuerst, dann der Rest in Baumreihenfolge
  const recent = st.recentCodeIds.filter((id) => project.codes[id]);
  const order = [...recent, ...codePreorder(project.codes).map((r) => r.code.id).filter((id) => !recent.includes(id))];
  for (const id of order) {
    const c = project.codes[id];
    const path = getPath(project.codes, id).split(' › ').slice(0, -1).join(' › ');
    out.push({
      label: c.name,
      hint: path,
      rank: 2,
      data: {
        key: `code:${id}`,
        group: t('Code'),
        icon: <span className="swatch" style={{ background: c.color }} />,
        run: () => {
          for (const a of getAncestors(project.codes, id)) toggleCollapsed(a.id, false);
          select({ kind: 'code', id });
          setGlobalPref('inspectorOpen', true);
        },
        alt: { label: t('Segmente anzeigen'), run: () => A.showCodeSegments(id) },
      },
    });
  }

  for (const d of allDocumentsOrdered(project)) {
    const group = d.groupId ? project.documentGroups[d.groupId]?.name : '';
    out.push({
      label: d.name,
      hint: group ?? '',
      rank: 1,
      data: { key: `doc:${d.id}`, group: t('Dokument'), icon: d.media ? <Headphones size={15} /> : <FileText size={15} />, run: () => openDocument(d.id) },
    });
  }

  const action = (label: string, icon: ReactNode, run: () => void, hint = '') =>
    out.push({ label, hint, rank: 3, data: { key: `act:${hint}:${label}`, group: t('Befehl'), icon, run } });
  action(t('Dokumente importieren …'), <Upload size={15} />, () => void importDocumentsInteractive());
  action(t('Dokument aus eingefügtem Text erstellen …'), <ClipboardPaste size={15} />, newDocumentFromText);
  action(t('Neuer Code'), <Plus size={15} />, () => void A.createCode());
  action(t('Gliederung einfügen …'), <ListTree size={15} />, () => openOutlineImport(null));
  action(t('Rückgängig'), <Undo2 size={15} />, undo);
  action(t('Wiederholen'), <Redo2 size={15} />, redo);
  action(t('Detailbereich ein- oder ausblenden'), <PanelRight size={15} />, () => setGlobalPref('inspectorOpen', !useStore.getState().inspectorOpen));
  // alle Einträge des Projektmenüs; die Überschrift der Gruppe hilft beim Suchen („Codebuch Word“)
  let header = '';
  for (const it of menu) {
    if ('header' in it) header = it.header;
    else if ('label' in it && !it.disabled) action(it.label, it.icon, it.onClick, header === t('Projekt') ? '' : header);
  }
  return out;
}

export function openCommandPalette() {
  if (!useStore.getState().project || document.querySelector('.palette, .modal-backdrop')) return;
  // Ansichten und Projektmenü erst jetzt laden (vermeidet einen Importkreis mit der Kopfleiste)
  void import('./TopBar').then(({ VIEWS, projectMenuItems }) => {
    const entries = buildEntries(VIEWS, projectMenuItems());
    void openModal<void>((close) => <Palette entries={entries} close={() => close(null)} />);
  });
}

function Palette({ entries, close }: { entries: PaletteEntry<Cmd>[]; close: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const hits = useMemo(() => {
    if (query.trim()) return searchPalette(entries, query, 40);
    // ohne Eingabe: Ansichten, einige Dokumente, zuletzt verwendete Codes, wichtigste Befehle
    const take = (rank: number, n: number) => entries.filter((e) => e.rank === rank).slice(0, n);
    return [...take(0, 11), ...take(1, 6), ...take(2, 5), ...take(3, 4)];
  }, [entries, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector('.palette-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [active, hits]);

  const run = (e: PaletteEntry<Cmd> | undefined, alt = false) => {
    if (!e) return;
    close();
    // nach dem Schließen ausführen: Dialoge, die der Befehl öffnet, erhalten so den Fokus
    setTimeout(() => (alt && e.data.alt ? e.data.alt.run() : e.data.run()), 0);
  };

  const current = hits[active];
  return (
    <div className="palette">
      {/* unsichtbare Überschrift: gibt dem Dialog seinen Namen für Bildschirmleser */}
      <div className="modal-header sr-only">
        <h2>{t('Schnellzugriff')}</h2>
      </div>
      <div className="palette-input">
        <Search size={16} />
        <input
          data-autofocus
          value={query}
          onChange={(ev) => setQuery(ev.target.value)}
          placeholder={t('Dokument, Code, Ansicht oder Befehl suchen …')}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={current ? `palette-${active}` : undefined}
          aria-label={t('Schnellzugriff')}
          autoComplete="off"
          spellCheck={false}
          onKeyDown={(ev) => {
            if (ev.key === 'ArrowDown') {
              ev.preventDefault();
              setActive((a) => Math.min(hits.length - 1, a + 1));
            } else if (ev.key === 'ArrowUp') {
              ev.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (ev.key === 'Enter') {
              ev.preventDefault();
              run(current, ev.shiftKey);
            }
          }}
        />
      </div>
      <div className="palette-list" id="palette-list" role="listbox" aria-label={t('Treffer')} ref={listRef}>
        {hits.length === 0 && <div className="palette-empty muted">{t('Nichts gefunden.')}</div>}
        {hits.map((e, i) => (
          <div
            key={e.data.key}
            id={`palette-${i}`}
            role="option"
            aria-selected={i === active}
            className={`palette-item ${i === active ? 'active' : ''}`}
            onMouseMove={() => i !== active && setActive(i)}
            onClick={(ev) => run(e, ev.shiftKey)}
          >
            <span className="palette-icon">{e.data.icon}</span>
            <span className="palette-label">{e.label}</span>
            {e.hint && <span className="palette-hint">{e.hint}</span>}
            <span className="palette-group">{e.data.group}</span>
          </div>
        ))}
      </div>
      <div className="palette-foot small muted">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> {t('auswählen')}
        </span>
        <span>
          <kbd>
            <CornerDownLeft size={11} />
          </kbd>{' '}
          {t('öffnen')}
        </span>
        {current?.data.alt && (
          <span>
            <kbd>⇧</kbd>{' '}
            <kbd>
              <CornerDownLeft size={11} />
            </kbd>{' '}
            {current.data.alt.label}
          </span>
        )}
        <span>
          <kbd>Esc</kbd> {t('schließen')}
        </span>
      </div>
    </div>
  );
}
