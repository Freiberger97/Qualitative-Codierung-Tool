import { useMemo, useState } from 'react';
import { Filter, Download, Crosshair, ArrowRight, Tags } from 'lucide-react';
import type { ID, Segment } from '../../model/types';
import { getDescendantIds, getPath } from '../../model/codeTree';
import { paragraphLabel, splitParagraphs } from '../../model/segments';
import { allDocumentsOrdered, sortedGroups } from '../../model/projectOps';
import { reductionCategories, mayringCsv, mayringHtml } from '../../model/mayring';
import { showSegment, useStore } from '../../store/store';
import { useViewProject, codePreorder, treeIndex } from '../../store/derived';
import * as A from '../../store/actions';
import { loadUiPref, saveUiPref } from '../../io/persistence';
import { downloadText, safeFilename } from '../../io/download';
import { openMenuAt } from '../common/Menu';
import { AutoTextarea } from '../common/AutoTextarea';
import { t, tn } from '../../i18n';
import { readableRange } from '../../model/timecodes';

interface Prefs {
  codeId: ID | '';
  includeSubcodes: boolean;
  groupId: ID | '';
}
const DEFAULTS: Prefs = { codeId: '', includeSubcodes: true, groupId: '' };

/**
 * Zusammenfassende Inhaltsanalyse nach Mayring: Analyseeinheiten (codierte
 * Stellen) paraphrasieren, generalisieren und reduzieren; aus den Reduktionen
 * entstehen induktive Kategorien.
 */
export function MayringView() {
  const project = useViewProject();
  const abstraction = useStore((s) => s.project?.abstractionLevel ?? '');
  const [stored, setPrefsState] = useState<Prefs>(() => ({ ...DEFAULTS, ...loadUiPref(project.id, 'mayring', DEFAULTS) }));
  // gelöschte Codes und Gruppen gelten nicht mehr als Auswahl
  const prefs: Prefs = { ...stored, codeId: project.codes[stored.codeId] ? stored.codeId : '', groupId: project.documentGroups[stored.groupId] ? stored.groupId : '' };
  const setPrefs = (patch: Partial<Prefs>) => {
    const next = { ...prefs, ...patch };
    setPrefsState(next);
    saveUiPref(project.id, 'mayring', next);
  };
  const codeRows = codePreorder(project.codes);
  const docs = useMemo(() => allDocumentsOrdered(project).filter((d) => !prefs.groupId || d.groupId === prefs.groupId), [project, prefs.groupId]);

  const segments = useMemo(() => {
    if (!prefs.codeId || !project.codes[prefs.codeId]) return [] as Segment[];
    const codes = new Set(prefs.includeSubcodes ? [prefs.codeId, ...getDescendantIds(project.codes, prefs.codeId, treeIndex(project.codes))] : [prefs.codeId]);
    const order = new Map(docs.map((d, i) => [d.id, i]));
    return Object.values(project.segments)
      .filter((s) => codes.has(s.codeId) && order.has(s.documentId))
      .sort((a, b) => order.get(a.documentId)! - order.get(b.documentId)! || a.start - b.start);
  }, [project, prefs.codeId, prefs.includeSubcodes, docs]);

  const paraCache = useMemo(() => new Map<ID, ReturnType<typeof splitParagraphs>>(), [project.documents]);
  const parasOf = (id: ID) => {
    let p = paraCache.get(id);
    if (!p) paraCache.set(id, (p = splitParagraphs(project.documents[id].text)));
    return p;
  };
  const cats = useMemo(() => reductionCategories(segments), [segments]);
  const done = segments.filter((s) => s.reduction?.trim()).length;
  const title = prefs.codeId && project.codes[prefs.codeId] ? t("Zusammenfassung: {0}", [project.codes[prefs.codeId].name]) : t("Zusammenfassende Inhaltsanalyse");

  const exportMenu = (el: HTMLElement) =>
    openMenuAt(
      el,
      [
        { label: t("Als Tabelle (CSV/Excel)"), onClick: () => downloadText(mayringCsv(project, segments), `${safeFilename(title)}.csv`, 'text/csv;charset=utf-8') },
        { label: t("Als Word-Dokument (.doc)"), onClick: () => downloadText(mayringHtml(project, segments, title), `${safeFilename(title)}.doc`, 'application/msword') },
      ],
      'right',
    );

  let lastDoc: ID | null = null;
  return (
    <div className="view mayring-view">
      <div className="view-toolbar">
        <div className="toolbar-title">
          <Filter size={18} className="accent" />
          <div>
            <h2>{title}</h2>
            <span className="muted small">
              {tn("{0} Analyseeinheit", "{0} Analyseeinheiten", segments.length)} · {done} {t("reduziert ·")}{' '} {tn("{0} Kategorie", "{0} Kategorien", cats.length)}
            </span>
          </div>
        </div>
        <div className="toolbar-group">
          <select value={prefs.codeId} onChange={(e) => setPrefs({ codeId: e.target.value })} aria-label={t("Material (Code)")}>
            <option value="">{t("Code wählen …")}</option>
            {codeRows.map((r) => (
              <option key={r.code.id} value={r.code.id}>
                {' '.repeat(r.depth)}
                {r.code.name}
              </option>
            ))}
          </select>
          <label className="check small">
            <input type="checkbox" checked={prefs.includeSubcodes} onChange={(e) => setPrefs({ includeSubcodes: e.target.checked })} />
            <span>{t("Subcodes")}</span>
          </label>
          {sortedGroups(project).length > 0 && (
            <select value={prefs.groupId} onChange={(e) => setPrefs({ groupId: e.target.value })} aria-label={t("Fälle")}>
              <option value="">{t("Alle Fälle")}</option>
              {sortedGroups(project).map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          )}
          <button className="small" disabled={!cats.length} onClick={() => void A.reductionToCodesInteractive(segments.map((s) => s.id))}>
            <Tags size={14} /> {t("Kategorien anlegen …")}
          </button>
          <button className="small primary" disabled={!segments.length} onClick={(e) => exportMenu(e.currentTarget)}>
            <Download size={14} /> {t("Export")}
          </button>
        </div>
      </div>
      {!prefs.codeId ? (
        <div className="view-empty">
          <Filter size={32} />
          <h2>{t("Zusammenfassende Inhaltsanalyse")}</h2>
          <p className="muted">
            {t("Wählen Sie oben einen Code als Material, z. B. eine Hauptkategorie. Jede codierte Stelle wird zur Analyseeinheit: Sie paraphrasieren sie (Z1), generalisieren sie auf das festgelegte Abstraktionsniveau (Z2) und reduzieren gleichbedeutende Aussagen (Z3/Z4). Gleichlautende Reduktionen bilden Kategorien, die Sie per Klick als Codes anlegen und codieren lassen.")}
          </p>
        </div>
      ) : (
        <div className="view-scroll mayring-body" tabIndex={0}>
          <label className="mayring-level">
            <span className="field-label">{t("Abstraktionsniveau")}</span>
            <AutoTextarea
              value={abstraction}
              onChange={(v) => A.setAbstractionLevel(v)}
              minRows={1}
              ariaLabel="Abstraktionsniveau"
              placeholder={t("z. B. „Möglichst allgemeine Aussagen über Belastungen im Homeoffice“")}
            />
          </label>
          {segments.length === 0 ? (
            <p className="muted">{t("Keine codierten Stellen für diese Auswahl.")}</p>
          ) : (
            <table className="mayring-table">
              <thead>
                <tr>
                  <th className="col-text">{t("Textstelle")}</th>
                  <th>{t("Paraphrase (Z1)")}</th>
                  <th>{t("Generalisierung (Z2)")}</th>
                  <th className="col-red">{t("Reduktion (Z3/Z4)")}</th>
                </tr>
              </thead>
              <tbody>
                {segments.map((s) => {
                  const d = project.documents[s.documentId];
                  const head = s.documentId !== lastDoc ? (
                    <tr key={`h-${s.documentId}`} className="case-row">
                      <td colSpan={4}>{d.name}</td>
                    </tr>
                  ) : null;
                  lastDoc = s.documentId;
                  return [
                    head,
                    <tr key={s.id}>
                      <td className="col-text">
                        <div className="seg-meta">
                          <span className="muted">{paragraphLabel(parasOf(d.id), s.start, s.end)}</span>
                          {s.codeId !== prefs.codeId && <span className="muted"> · {getPath(project.codes, s.codeId)}</span>}
                          <button className="icon-btn small" title={t("Im Dokument zeigen")} aria-label={t("Im Dokument zeigen")} onClick={() => showSegment(s.id)}>
                            <Crosshair size={12} />
                          </button>
                        </div>
                        <div className="seg-text">{readableRange(d.text, s.start, s.end)}</div>
                      </td>
                      <td>
                        <AutoTextarea value={s.paraphrase ?? ''} onChange={(v) => A.setSegmentAnalysis(s.id, 'paraphrase', v)} minRows={2} ariaLabel="Paraphrase" placeholder={t("Inhalt in eigenen, knappen Worten")} />
                      </td>
                      <td>
                        <AutoTextarea value={s.generalization ?? ''} onChange={(v) => A.setSegmentAnalysis(s.id, 'generalization', v)} minRows={2} ariaLabel="Generalisierung" placeholder={t("auf das Abstraktionsniveau gehoben")} />
                        {!s.generalization && s.paraphrase && (
                          <button className="link small" onClick={() => A.setSegmentAnalysis(s.id, 'generalization', s.paraphrase!)}>
                            <ArrowRight size={12} /> {t("Paraphrase übernehmen")}
                          </button>
                        )}
                      </td>
                      <td className="col-red">
                        <input
                          list="mayring-reductions"
                          value={s.reduction ?? ''}
                          onChange={(e) => A.setSegmentAnalysis(s.id, 'reduction', e.target.value)}
                          aria-label={t("Reduktion")}
                          placeholder={t("Kategorie")}
                        />
                      </td>
                    </tr>,
                  ];
                })}
              </tbody>
            </table>
          )}
          <datalist id="mayring-reductions">
            {cats.map((c) => (
              <option key={c.label} value={c.label} />
            ))}
          </datalist>
          {cats.length > 0 && (
            <section className="mayring-cats">
              <h3>{t("Kategorien aus der Reduktion")}</h3>
              <ul>
                {cats.map((c) => (
                  <li key={c.label}>
                    <strong>{c.label}</strong> <span className="badge">{c.segments.length}</span>
                    {c.generalizations.length > 0 && <div className="muted small">{c.generalizations.join(' · ')}</div>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
