import { useMemo, useState } from 'react';
import type { ID } from '../../model/types';
import { parseOutline, countOutline, type OutlineNode } from '../../model/outline';
import { ModalHeader, openEditor, type EditGuard } from '../common/modal';
import { useStore } from '../../store/store';
import { importOutline } from '../../store/actions';
import { getPath } from '../../model/codeTree';
import { t, getLang, tn } from '../../i18n';

const EXAMPLE_DE = `Arbeitsbedingungen :: Rahmenbedingungen der Erwerbsarbeit
  Arbeitszeit
    Flexibilität
    Überstunden
  Arbeitsort
Belastungen
  psychisch
  körperlich
Ressourcen
  soziale Unterstützung
  Selbstorganisation`;
const EXAMPLE_EN = `Working conditions :: General conditions of paid work
  Working hours
    Flexibility
    Overtime
  Place of work
Strain
  mental
  physical
Resources
  social support
  self-organization`;
const example = () => (getLang() === 'en' ? EXAMPLE_EN : EXAMPLE_DE);

function Preview({ nodes, depth = 0 }: { nodes: OutlineNode[]; depth?: number }) {
  return (
    <ul className={depth === 0 ? 'outline-preview' : ''}>
      {nodes.map((n, i) => (
        <li key={i}>
          <span className={depth === 0 ? 'strong' : ''}>{n.name}</span>
          {n.description && <span className="muted"> – {n.description}</span>}
          {n.children.length > 0 && <Preview nodes={n.children} depth={depth + 1} />}
        </li>
      ))}
    </ul>
  );
}

function OutlineImportBody({ parentId, close, guard, cancel }: { parentId: ID | null; close: (v: boolean) => void; guard: EditGuard; cancel: () => void }) {
  const codes = useStore((s) => s.project!.codes);
  const [text, setText] = useState('');
  const [colon, setColon] = useState(false);
  const [target, setTarget] = useState<ID | null>(parentId);
  const nodes = useMemo(() => parseOutline(text, { colonAsDescription: colon }), [text, colon]);
  const count = countOutline(nodes);
  guard.dirty = !!text.trim();

  return (
    <>
      <ModalHeader title={t("Codes aus Gliederung anlegen")} onClose={cancel} />
      <div className="modal-body outline-import">
        <p className="muted">
          {t("Fügen Sie eine eingerückte Liste ein – z. B. aus Word, einem Theorie-Kapitel oder einem bestehenden Kategoriensystem. Einrückung (Leerzeichen/Tab), Aufzählungszeichen (–, •, *), Nummerierungen (1.2.3) und Markdown-Überschriften (#, ##) bestimmen die Ebene. Text nach")}{' '} <code>::</code> {t("wird als Definition übernommen.")}
        </p>
        <div className="outline-columns">
          <div>
            <div className="row-between">
              <label className="field-label" htmlFor="outline-text">{t("Gliederung")}</label>
              {!text && (
                <button className="link small" onClick={() => setText(example())}>
                  {t("Beispiel einfügen")}
                </button>
              )}
            </div>
            <textarea
              id="outline-text"
              data-autofocus
              className="mono"
              rows={16}
              value={text}
              placeholder={t("Hauptkategorie A\n  Subkategorie A1\n  Subkategorie A2\nHauptkategorie B")}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // Tab im Textfeld einfügen statt Fokuswechsel
                if (e.key === 'Tab') {
                  e.preventDefault();
                  const el = e.currentTarget;
                  const { selectionStart: s, selectionEnd: en } = el;
                  const next = text.slice(0, s) + '  ' + text.slice(en);
                  setText(next);
                  requestAnimationFrame(() => el.setSelectionRange(s + 2, s + 2));
                }
              }}
            />
            <label className="check">
              <input type="checkbox" checked={colon} onChange={(e) => setColon(e.target.checked)} />
              <span>{t("„Name: Definition“ – Text nach Doppelpunkt als Definition übernehmen")}</span>
            </label>
          </div>
          <div>
            <div className="field-label">{tn("Vorschau ({0} Code)", "Vorschau ({0} Codes)", count)}</div>
            <div className="outline-preview-box">{count ? <Preview nodes={nodes} /> : <p className="muted">{t("Noch keine Einträge.")}</p>}</div>
          </div>
        </div>
        <label className="field-label" htmlFor="outline-target">{t("Einfügen unter")}</label>
        <select id="outline-target" value={target ?? ''} onChange={(e) => setTarget(e.target.value || null)}>
          <option value="">{t("Oberste Ebene (Hauptkategorien)")}</option>
          {parentId && <option value={parentId}>{getPath(codes, parentId)}</option>}
        </select>
        <p className="muted small">{t("Gleichnamige Codes auf derselben Ebene werden nicht doppelt angelegt, sondern ergänzt.")}</p>
      </div>
      <div className="modal-footer">
        <button onClick={cancel}>{t("Abbrechen")}</button>
        <button
          className="primary"
          disabled={!count}
          onClick={() => {
            importOutline(nodes, target);
            close(true);
          }}
        >
          {tn("{0} Code anlegen", "{0} Codes anlegen", count)}
        </button>
      </div>
    </>
  );
}

export function openOutlineImport(parentId: ID | null) {
  void openEditor<boolean>((close, guard, cancel) => <OutlineImportBody parentId={parentId} close={close} guard={guard} cancel={cancel} />);
}
