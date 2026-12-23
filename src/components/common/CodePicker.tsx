import { useMemo, useRef, useState, useEffect } from 'react';
import type { ID, Project } from '../../model/types';
import { getDescendantIds, getPath } from '../../model/codeTree';
import { useStore } from '../../store/store';
import { codePreorder, treeIndex } from '../../store/derived';
import { openModal, ModalHeader } from './modal';
import { CornerDownRight } from 'lucide-react';
import { t } from '../../i18n';

export interface PickCodeOptions {
  title: string;
  /** Diese Codes (und ihre Nachfahren, wenn excludeDescendants) sind nicht wählbar. */
  excludeIds?: ID[];
  excludeDescendants?: boolean;
  allowRoot?: boolean;
  rootLabel?: string;
  confirmLabel?: string;
  hint?: string;
}

export const ROOT_CHOICE = '__root__';

/** Öffnet einen Dialog zur Auswahl eines Codes. Gibt die Code-ID, ROOT_CHOICE oder null zurück. */
export function pickCode(opts: PickCodeOptions): Promise<ID | null> {
  return openModal<ID>((close) => <CodePickerBody opts={opts} close={close} />);
}

function CodePickerBody({ opts, close }: { opts: PickCodeOptions; close: (v: ID | null) => void }) {
  const project = useStore((s) => s.project) as Project;
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const excluded = useMemo(() => {
    const set = new Set<ID>(opts.excludeIds ?? []);
    if (opts.excludeDescendants)
      for (const id of opts.excludeIds ?? []) getDescendantIds(project.codes, id, treeIndex(project.codes)).forEach((d) => set.add(d));
    return set;
  }, [project.codes, opts.excludeIds, opts.excludeDescendants]);

  const rows = useMemo(() => {
    const all = codePreorder(project.codes);
    const q = query.trim().toLowerCase();
    const list = all
      .filter((r) => !excluded.has(r.code.id))
      .filter((r) => !q || r.code.name.toLowerCase().includes(q));
    const items: { id: ID; name: string; depth: number; color: string; path?: string }[] = list.map((r) => ({
      id: r.code.id,
      name: r.code.name,
      depth: q ? 0 : r.depth,
      color: r.code.color,
      // die Trefferliste ist flach – ohne Oberkategorie wären gleichnamige Codes nicht zu unterscheiden
      path: q && r.code.parentId ? getPath(project.codes, r.code.parentId) : undefined,
    }));
    if (opts.allowRoot && !q) items.unshift({ id: ROOT_CHOICE, name: opts.rootLabel ?? t('Oberste Ebene'), depth: 0, color: '' });
    return items;
  }, [project.codes, query, excluded, opts.allowRoot, opts.rootLabel]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  return (
    <>
      <ModalHeader title={opts.title} onClose={() => close(null)} />
      <div className="modal-body">
        {opts.hint && <p className="muted">{opts.hint}</p>}
        <input
          data-autofocus
          placeholder={t("Code suchen…")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(rows.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Enter' && rows[active]) {
              close(rows[active].id);
            }
          }}
        />
        <div className="picker-list" ref={listRef}>
          {rows.length === 0 && <div className="muted pad">{t("Keine passenden Codes.")}</div>}
          {rows.map((r, i) => (
            <div
              key={r.id}
              className={`picker-row ${i === active ? 'active' : ''}`}
              style={{ paddingLeft: 8 + r.depth * 16 }}
              onMouseEnter={() => setActive(i)}
              onClick={() => close(r.id)}
            >
              {r.id === ROOT_CHOICE ? (
                <CornerDownRight size={14} />
              ) : (
                <span className="swatch" style={{ background: r.color }} />
              )}
              <span className={r.id === ROOT_CHOICE ? 'em' : ''}>{r.name}</span>
              {r.path && <span className="muted small picker-path">{r.path}</span>}
            </div>
          ))}
        </div>
      </div>
      <div className="modal-footer">
        <button onClick={() => close(null)}>{t("Abbrechen")}</button>
        <button className="primary" disabled={!rows[active]} onClick={() => rows[active] && close(rows[active].id)}>
          {opts.confirmLabel ?? t("Auswählen")}
        </button>
      </div>
    </>
  );
}
