import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Quote, X, CornerDownRight, Pilcrow, Type, UserX } from 'lucide-react';
import { showAnonymizeDialog } from '../tools/AnonymizeDialog';
import { getCoderIdentity } from '../../io/participant';
import { usingTouch } from '../touch';
import type { ID } from '../../model/types';
import { useStore, setPending } from '../../store/store';
import { codePreorder } from '../../store/derived';
import { getPath } from '../../model/codeTree';
import { expandToSentence, trimRange } from '../../model/segments';
import { expandToCodableParagraphs } from '../../model/progress';
import * as A from '../../store/actions';
import { mayEditCodebook } from '../../model/codebookLock';
import { t } from '../../i18n';
import { useAiSuggest } from '../ai/AiSuggest';

interface Item {
  kind: 'code' | 'new' | 'newSub';
  id?: ID;
  label: string;
  hint?: string;
  color?: string;
  shortcut?: string;
}

interface Props {
  top: number;
  left: number;
  /** oberhalb der Markierung anzeigen */
  above?: boolean;
  /** verfügbare Höhe – ist sie knapp, wird die Codeliste kürzer (kleine Bildschirme) */
  maxHeight?: number;
  onExpand: (start: number, end: number) => void;
}

/** Schnellcodier-Fenster: erscheint beim Markieren von Text. */
export function QuickCode({ top, left, above, maxHeight, onExpand }: Props) {
  const project = useStore((s) => s.project)!;
  const pending = useStore((s) => s.pending)!;
  const recent = useStore((s) => s.recentCodeIds);
  const selection = useStore((s) => s.selection);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const selectedCodeId = selection?.kind === 'code' && project.codes[selection.id] ? selection.id : null;

  useEffect(() => {
    // auf dem Tablet nicht sofort die Bildschirmtastatur öffnen – Codes lassen sich antippen
    if (!usingTouch()) inputRef.current?.focus({ preventScroll: true });
  }, [pending.start, pending.end]);

  const lock = project.codebookLock;
  const items = useMemo<Item[]>(() => {
    const q = query.trim().toLowerCase();
    const out: Item[] = [];
    if (!q) {
      const ids = [...(selectedCodeId ? [selectedCodeId] : []), ...recent.filter((id) => id !== selectedCodeId)];
      // Wenig Verlauf: mit Codes aus dem Codesystem auffüllen
      if (ids.length < 6)
        for (const r of codePreorder(project.codes)) {
          if (ids.length >= 9) break;
          if (!ids.includes(r.code.id)) ids.push(r.code.id);
        }
      ids
        .filter((id) => project.codes[id])
        .slice(0, 9)
        .forEach((id, i) => {
          const c = project.codes[id];
          out.push({
            kind: 'code',
            id,
            label: c.name,
            hint: id === selectedCodeId ? t("ausgewählt") : getPath(project.codes, id).split(' › ').slice(0, -1).join(' › '),
            color: c.color,
            shortcut: String(i + 1),
          });
        });
      return out;
    }
    const all = codePreorder(project.codes);
    const starts = all.filter((r) => r.code.name.toLowerCase().startsWith(q));
    const contains = all.filter((r) => !r.code.name.toLowerCase().startsWith(q) && r.code.name.toLowerCase().includes(q));
    for (const r of [...starts, ...contains].slice(0, 8)) {
      out.push({
        kind: 'code',
        id: r.code.id,
        label: r.code.name,
        hint: getPath(project.codes, r.code.id).split(' › ').slice(0, -1).join(' › '),
        color: r.code.color,
      });
    }
    const exact = all.some((r) => r.code.name.toLowerCase() === q);
    // „neuer Code“ nur anbieten, wenn das Kategoriensystem für mich nicht gesperrt ist
    if (!exact && mayEditCodebook(lock, getCoderIdentity().id)) {
      if (selectedCodeId)
        out.push({ kind: 'newSub', label: t("„{0}“ als Subcode", [query.trim()]), hint: t("unter {0}", [project.codes[selectedCodeId].name]) });
      out.push({ kind: 'new', label: t("„{0}“ als neuen Code", [query.trim()]), hint: t("oberste Ebene") });
    }
    return out;
  }, [query, project.codes, recent, selectedCodeId, lock]);

  useEffect(() => setActive(0), [query]);

  const run = (item: Item | undefined) => {
    if (!item) return;
    if (item.kind === 'code' && item.id) {
      A.applyCode(item.id);
      return;
    }
    const name = query.trim();
    if (!name) return;
    if (item.kind === 'newSub') A.createCodeAndApply(name, selectedCodeId);
    else A.createCodeAndApply(name, null);
  };

  const close = () => {
    setPending(null);
    window.getSelection()?.removeAllRanges();
  };

  const doc = project.documents[pending.documentId];
  const [s, e] = trimRange(doc.text, pending.start, pending.end);
  const snippet = doc.text.slice(s, e).replace(/\s+/g, ' ');
  const ai = useAiSuggest(pending.documentId, s, e);

  return (
    <div
      className={`quick-code ${above ? 'above' : ''}`}
      style={{ top, left, maxHeight }}
      onMouseDown={(ev) => ev.stopPropagation()}
      onMouseUp={(ev) => ev.stopPropagation()}
      role="dialog"
      aria-label={t("Schnell codieren")}
    >
      <div className="qc-head">
        <span className="qc-snippet" title={snippet}>
          „{snippet.length > 60 ? `${snippet.slice(0, 60)}…` : snippet}“
        </span>
        <button className="icon-btn small" onClick={close} aria-label={t("Schließen")} title={t("Schließen (Esc)")}>
          <X size={14} />
        </button>
      </div>
      <input
        ref={inputRef}
        value={query}
        placeholder={t("Code suchen oder neu anlegen …")}
        onChange={(ev) => setQuery(ev.target.value)}
        onKeyDown={(ev) => {
          if (ev.key === 'ArrowDown') {
            ev.preventDefault();
            setActive((a) => Math.min(items.length - 1, a + 1));
          } else if (ev.key === 'ArrowUp') {
            ev.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (ev.key === 'Enter') {
            ev.preventDefault();
            run(items[active]);
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            close();
          } else if (!query && /^[1-9]$/.test(ev.key) && !Object.values(project.codes).some((c) => c.name.startsWith(ev.key))) {
            // Ziffer = Kürzel – außer ein Codename beginnt mit ihr („2020 Pandemie“): dann wird gesucht
            const it = items.find((i) => i.shortcut === ev.key);
            if (it) {
              ev.preventDefault();
              run(it);
            }
          }
        }}
      />
      <div className="qc-list">
        {items.length === 0 && (
          <div className="qc-empty muted">
            {t("Tippen Sie, um einen Code zu suchen oder neu anzulegen – oder klicken Sie im Codebaum auf einen Code.")}
          </div>
        )}
        {!query && items.length > 0 && <div className="qc-section">{recent.length ? t("Zuletzt verwendet & Vorschläge") : t("Codes")}</div>}
        {items.map((it, i) => (
          <button
            key={`${it.kind}-${it.id ?? i}`}
            className={`qc-item ${i === active ? 'active' : ''}`}
            onMouseEnter={() => setActive(i)}
            onClick={() => run(it)}
          >
            {it.kind === 'code' ? (
              <span className="swatch" style={{ background: it.color }} />
            ) : it.kind === 'newSub' ? (
              <CornerDownRight size={14} />
            ) : (
              <Plus size={14} />
            )}
            <span className="qc-label">{it.label}</span>
            {it.hint && <span className="qc-hint">{it.hint}</span>}
            {it.shortcut && <kbd>{it.shortcut}</kbd>}
          </button>
        ))}
      </div>
      {ai.panel}
      <div className="qc-foot">
        {ai.button}
        {mayEditCodebook(lock, getCoderIdentity().id) && (
          <button className="small" onClick={() => A.inVivoCode(null)} title={t("Markierten Text als Codenamen verwenden")}>
            <Quote size={13} /> {t("In-Vivo")}
          </button>
        )}
        <button
          className="small"
          onClick={() => onExpand(...expandToSentence(doc.text, pending.start, pending.end))}
          title={t("Markierung auf ganze Sätze erweitern")}
        >
          <Type size={13} /> {t("Satz")}
        </button>
        <button
          className="small"
          onClick={() => onExpand(...expandToCodableParagraphs(doc, pending.start, pending.end))}
          title={t("Markierung auf ganze Absätze erweitern")}
        >
          <Pilcrow size={13} /> {t("Absatz")}
        </button>
        <button
          className="small"
          onClick={() => {
            const sel = doc.text.slice(pending.start, pending.end).trim();
            setPending(null);
            showAnonymizeDialog(sel);
          }}
          title={t("Markierten Namen o. Ä. in allen Dokumenten durch ein Pseudonym ersetzen")}
        >
          <UserX size={13} /> {t("Pseudonym")}
        </button>
      </div>
    </div>
  );
}
