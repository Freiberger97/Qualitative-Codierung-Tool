import { useEffect, useMemo, useState } from 'react';
import { Plus, Upload, Download, Pencil, Trash2, TableProperties } from 'lucide-react';
import type { QDocument } from '../../model/types';
import { allDocumentsOrdered } from '../../model/projectOps';
import { parseCsv, toCsv } from '../../model/csv';
import { planPaste, planVariableImport, variablesRows } from '../../model/variables';
import { useStore, openDocument, toast } from '../../store/store';
import * as A from '../../store/actions';
import { usePendingInput } from '../../store/pendingInput';
import { downloadText, exportName, pickFiles } from '../../io/download';
import { decodeText } from '../../io/importDocs';
import { openModal, ModalHeader, confirmDialog, promptDialog } from '../common/modal';
import { openMenuAt } from '../common/Menu';
import { t, tn } from '../../i18n';

/**
 * Dokumentvariablen als Tabelle (Fallmerkmale): bearbeiten wie in einer
 * Tabellenkalkulation, Spalten aus Excel einfügen, CSV importieren/exportieren.
 */
export function showVariablesDialog() {
  void openModal<void>((close) => <VariablesBody close={() => close(null)} />);
}

async function importCsv() {
  const [file] = await pickFiles('.csv,.tsv,.txt');
  if (!file) return;
  const project = useStore.getState().project!;
  const plan = planVariableImport(project, parseCsv(decodeText(await file.arrayBuffer())));
  if (!plan.matchedDocuments && !plan.ambiguous.length) {
    toast(t("Kein Dokument der Datei passt zu einem Dokument im Projekt. Die erste Spalte muss die Dokumentnamen enthalten, die erste Zeile die Namen der Variablen."), 'error', { ms: 9000 });
    return;
  }
  const ok = await confirmDialog({
    title: t("Variablen importieren?"),
    message: (
      <>
        <p>
          {tn("{0} Dokument zugeordnet", "{0} Dokumente zugeordnet", plan.matchedDocuments)}, {tn("{0} Wert wird gesetzt oder geändert.", "{0} Werte werden gesetzt oder geändert.", plan.changes)}
        </p>
        {plan.newVariables.length > 0 && <p className="small">{t("Neue Variablen: {0}", [plan.newVariables.join(', ')])}</p>}
        {plan.unmatched.length > 0 && (
          <p className="small form-error">
            {t("Nicht gefunden ({0}): {1}", [plan.unmatched.length, plan.unmatched.slice(0, 8).join(', ') + (plan.unmatched.length > 8 ? ' …' : '')])}
          </p>
        )}
        {plan.ambiguous.length > 0 && (
          <p className="small form-error">
            {t("Nicht eindeutig, weil mehrere Dokumente so heißen: {0}", [plan.ambiguous.slice(0, 8).join(', ') + (plan.ambiguous.length > 8 ? ' …' : '')])}
          </p>
        )}
        <p className="small muted">{t("Leere Zellen der Datei lassen vorhandene Werte unverändert. Der Import lässt sich rückgängig machen.")}</p>
      </>
    ),
    confirmLabel: t("Importieren"),
  });
  if (!ok) return;
  A.importVariables(plan);
  toast(tn("{0} Wert importiert", "{0} Werte importiert", plan.changes), 'success', { undo: true });
}

function exportCsv() {
  const p = useStore.getState().project!;
  downloadText(toCsv(variablesRows(p, t('Dokument'))), `${exportName('Dokumentvariablen', p.name)}.csv`, 'text/csv;charset=utf-8');
}

function Cell({ doc, name, row, col, listId }: { doc: QDocument; name: string; row: number; col: number; listId: string }) {
  const value = doc.variables[name] ?? '';
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);
  const commit = () => local.trim() !== value && A.setDocumentVariable(doc.id, name, local.trim());
  usePendingInput(commit);
  const move = (el: HTMLElement, dr: number) => {
    const next = el.closest('table')?.querySelector<HTMLInputElement>(`input[data-row="${row + dr}"][data-col="${col}"]`);
    if (next) {
      next.focus();
      next.select();
    }
  };
  return (
    <input
      value={local}
      data-row={row}
      data-col={col}
      list={listId}
      aria-label={t('{0} von {1}', [name, doc.name])}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault();
          commit();
          move(e.currentTarget, 1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          commit();
          move(e.currentTarget, -1);
        } else if (e.key === 'Escape' && local !== value) {
          e.stopPropagation();
          setLocal(value);
        }
      }}
    />
  );
}

function VariablesBody({ close }: { close: () => void }) {
  const project = useStore((s) => s.project)!;
  const docs = useMemo(() => allDocumentsOrdered(project), [project]);
  const vars = project.variableNames;
  const [filter, setFilter] = useState('');
  const shown = filter.trim() ? docs.filter((d) => d.name.toLowerCase().includes(filter.trim().toLowerCase())) : docs;
  // vorhandene Werte je Variable als Vorschläge (einheitliche Schreibweise)
  const suggestions = useMemo(() => vars.map((v) => Array.from(new Set(docs.map((d) => d.variables[v] ?? '').filter(Boolean))).sort()), [vars, docs]);

  const addVariable = async () => {
    const n = await promptDialog({ title: t("Neue Dokumentvariable"), label: t("Name (z. B. Alter, Geschlecht, Gruppe)") });
    if (n) A.addVariable(n);
  };

  /** aus einer Tabellenkalkulation kopierte Zellen ab der aktuellen Zelle eintragen */
  const onPaste = (e: React.ClipboardEvent) => {
    const el = e.target as HTMLInputElement;
    const text = e.clipboardData.getData('text/plain');
    if (el.dataset.row === undefined || !/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return; // einzelner Wert: normales Einfügen
    e.preventDefault();
    const block = text
      .replace(/\r?\n$/, '')
      .split(/\r?\n/)
      .map((line) => line.split('\t'));
    const changes = planPaste(
      shown.map((d) => d.id),
      vars,
      Number(el.dataset.row),
      Number(el.dataset.col),
      block,
    );
    const n = A.setVariablesBulk(changes, t("Werte eingefügt"));
    toast(tn("{0} Wert eingefügt", "{0} Werte eingefügt", n), n ? 'success' : 'info', n ? { undo: true } : undefined);
  };

  const headerMenu = (el: HTMLElement, v: string) =>
    openMenuAt(el, [
      { header: v },
      {
        label: t("Umbenennen …"),
        icon: <Pencil size={15} />,
        onClick: async () => {
          const n = await promptDialog({ title: t("Variable umbenennen"), initial: v });
          if (n && n.trim() !== v && !A.renameVariableTo(v, n)) toast(t("Eine Variable mit diesem Namen gibt es schon."), 'error');
        },
      },
      {
        label: t("Löschen …"),
        icon: <Trash2 size={15} />,
        danger: true,
        onClick: async () => {
          const used = docs.filter((d) => (d.variables[v] ?? '').trim()).length;
          const ok = await confirmDialog({
            title: t("Variable „{0}“ löschen?", [v]),
            message: used ? tn("{0} Dokument hat einen Wert für diese Variable.", "{0} Dokumente haben einen Wert für diese Variable.", used) : t("Die Variable hat noch keine Werte."),
            confirmLabel: t("Löschen"),
            danger: true,
          });
          if (ok) A.removeVariable(v);
        },
      },
    ]);

  return (
    <>
      <ModalHeader title={t("Dokumentvariablen")} onClose={close} />
      <div className="modal-body variables-dialog">
        <p className="small muted">
          {t("Fallmerkmale wie Alter, Geschlecht oder Gruppe – für Vergleiche in der Code-Matrix und für die Fallauswahl bei Abfragen. Aus einer Tabellenkalkulation kopierte Zellen lassen sich direkt einfügen.")}
        </p>
        <div className="variables-tools">
          <button className="small" onClick={() => void addVariable()}>
            <Plus size={14} /> {t("Variable")}
          </button>
          <button className="small" onClick={() => void importCsv()} title={t("CSV-Datei: erste Spalte Dokumentname, erste Zeile Namen der Variablen")}>
            <Upload size={14} /> {t("CSV importieren …")}
          </button>
          <button className="small" onClick={exportCsv} disabled={!docs.length}>
            <Download size={14} /> {t("CSV exportieren")}
          </button>
          {docs.length > 12 && <input className="variables-filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("Dokumente filtern …")} aria-label={t("Dokumente filtern …")} />}
        </div>
        {docs.length === 0 ? (
          <p className="muted">{t("Noch keine Dokumente im Projekt.")}</p>
        ) : (
          <div className="variables-scroll" tabIndex={0} aria-label={t("Tabelle der Dokumentvariablen")}>
            <table className="variables-table" onPaste={onPaste}>
              <thead>
                <tr>
                  <th scope="col">{t("Dokument")}</th>
                  {vars.map((v) => (
                    <th key={v} scope="col">
                      <button className="link var-head" onClick={(e) => headerMenu(e.currentTarget, v)} title={t("Umbenennen oder löschen")}>
                        {v}
                      </button>
                    </th>
                  ))}
                  {vars.length === 0 && <th scope="col" className="muted">{t("Noch keine Variablen – legen Sie eine an oder importieren Sie eine CSV-Datei.")}</th>}
                </tr>
              </thead>
              <tbody>
                {shown.map((d, r) => (
                  <tr key={d.id}>
                    <th scope="row">
                      <button
                        className="link"
                        title={t("Dokument öffnen")}
                        onClick={() => {
                          close();
                          openDocument(d.id);
                        }}
                      >
                        {d.name}
                      </button>
                      {d.groupId && <span className="muted small"> · {project.documentGroups[d.groupId]?.name}</span>}
                    </th>
                    {vars.map((v, c) => (
                      <td key={v}>
                        <Cell doc={d} name={v} row={r} col={c} listId={`var-values-${c}`} />
                      </td>
                    ))}
                    {vars.length === 0 && <td />}
                  </tr>
                ))}
              </tbody>
            </table>
            {suggestions.map((values, c) => (
              <datalist key={c} id={`var-values-${c}`}>
                {values.map((x) => (
                  <option key={x} value={x} />
                ))}
              </datalist>
            ))}
          </div>
        )}
      </div>
      <div className="modal-footer">
        <span className="muted small">
          <TableProperties size={13} /> {tn("{0} Dokument", "{0} Dokumente", docs.length)} × {tn("{0} Variable", "{0} Variablen", vars.length)}
        </span>
        <span className="spacer" />
        <button className="primary" onClick={close}>
          {t("Fertig")}
        </button>
      </div>
    </>
  );
}

