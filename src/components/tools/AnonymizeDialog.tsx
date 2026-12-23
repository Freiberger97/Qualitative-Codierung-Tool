import { useMemo, useState } from 'react';
import { Plus, Trash2, Wand2, Download, Upload, UserX, AlertTriangle } from 'lucide-react';
import { anonymizeProject, countHits, mappingCsv, parseMappingCsv, ruleRegex, suggestReplacements, type Replacement, type Suggestion } from '../../model/anonymize';
import { useStore, update, toast } from '../../store/store';
import { openModal, ModalHeader, confirmDialog } from '../common/modal';
import { downloadText, pickFiles, dateStamp, exportName } from '../../io/download';
import { t, tn } from '../../i18n';
import type { ID } from '../../model/types';
import { removeMedia, removeOriginal } from '../../io/mediaStore';

/** Entwurf bleibt nur bis zum Neuladen erhalten – die Zuordnung gehört nicht ins Projekt. */
let draft: Replacement[] = [];

function AnonymizeBody({ close, initialFind }: { close: () => void; initialFind?: string }) {
  const project = useStore((s) => s.project)!;
  const [rules, setRules] = useState<Replacement[]>(() => {
    const base = draft.length ? draft : [];
    if (initialFind && !base.some((r) => r.find === initialFind)) return [...base, { find: initialFind, replace: '' }];
    return base.length ? base : [{ find: '', replace: '' }];
  });
  const [includeNotes, setIncludeNotes] = useState(true);
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const set = (next: Replacement[]) => {
    draft = next;
    setRules(next);
  };
  const patch = (i: number, p: Partial<Replacement>) => set(rules.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const active = rules.filter((r) => r.find.trim());
  const { counts, documents } = useMemo(() => countHits(project, rules, { includeNotes }), [project, rules, includeNotes]);
  const total = counts.reduce((a, b) => a + b, 0);
  // Dokumente mit Original-PDF oder Aufnahme, in denen ersetzt wird: diese Dateien bleiben unverändert
  const linked = useMemo(() => {
    const pdf: ID[] = [];
    const media: ID[] = [];
    for (const d of Object.values(project.documents)) {
      if (!d.original && !d.media) continue;
      const hits = countHits({ ...project, documents: { [d.id]: d } }, rules, { includeNotes: false }).counts.reduce((a, b) => a + b, 0);
      if (!hits) continue;
      if (d.original) pdf.push(d.id);
      if (d.media) media.push(d.id);
    }
    return { pdf, media };
  }, [project, rules]);
  const [dropPdf, setDropPdf] = useState(true);
  const [dropMedia, setDropMedia] = useState(false);
  const missingPseudonym = active.some((r) => !r.replace.trim());

  const apply = async () => {
    const ok = await confirmDialog({
      title: t("{0} Stellen ersetzen?", [total]),
      message:
        t("Die Ersetzung lässt sich mit Strg+Z rückgängig machen. Die automatischen Sicherungspunkte im Browser enthalten aber weiterhin die Originaltexte – löschen Sie diese nach dem Prüfen unter „Sicherungen“, wenn das Projekt weitergegeben wird. Laden Sie vorher die Zuordnungsliste herunter und bewahren Sie sie getrennt auf."),
      confirmLabel: t("Ersetzen"),
      danger: true,
    });
    if (!ok) return;
    let res = { counts: [] as number[], documents: 0, removedSegments: 0 };
    const pdfIds = dropPdf ? linked.pdf : [];
    const mediaIds = dropMedia ? linked.media : [];
    update(t("Anonymisiert"), (p) => {
      res = anonymizeProject(p, rules, { includeNotes });
      for (const id of pdfIds) if (p.documents[id]) delete p.documents[id].original;
      for (const id of mediaIds) if (p.documents[id]) delete p.documents[id].media;
    });
    // die Dateien selbst sofort aus dem Browser löschen – sie enthalten die echten Namen
    await Promise.all([...pdfIds.map((id) => removeOriginal(id).catch(() => undefined)), ...mediaIds.map((id) => removeMedia(id).catch(() => undefined))]);
    const n = res.counts.reduce((a, b) => a + b, 0);
    toast(t("{0} in {1} ersetzt", [tn("{0} Stelle", "{0} Stellen", n), tn("{0} Dokument", "{0} Dokumenten", res.documents)]), 'success', { undo: true });
    if (pdfIds.length || mediaIds.length)
      toast(t("Original-PDFs: {0} entfernt, Aufnahmen: {1} entfernt (nicht rückgängig zu machen).", [pdfIds.length, mediaIds.length]), 'info', { ms: 7000 });
    close();
  };

  const downloadMapping = () =>
    downloadText(mappingCsv(active, counts.filter((_, i) => rules[i].find.trim())), `${exportName('Zuordnungsliste', project.name)}_${dateStamp()}.csv`, 'text/csv;charset=utf-8');

  const loadMapping = async () => {
    const [f] = await pickFiles('.csv,.txt');
    if (!f) return;
    const loaded = parseMappingCsv(await f.text());
    if (!loaded.length) return toast(t("Keine Einträge in der Datei gefunden"), 'error');
    const known = new Set(active.map((r) => r.find));
    set([...active, ...loaded.filter((r) => !known.has(r.find))]);
    toast(t("{0} Einträge geladen", [loaded.length]), 'success');
  };

  return (
    <>
      <ModalHeader title={t("Anonymisieren")} onClose={close} />
      <div className="modal-body anon-dialog">
        <p className="small muted">
          {t("Ersetzt Namen, Orte und Kontaktdaten in allen Dokumenten durch Pseudonyme. Codierungen bleiben an der richtigen Stelle. Die Liste wird nicht im Projekt gespeichert – laden Sie die Zuordnungsliste herunter, um später weitere Interviews einheitlich zu pseudonymisieren.")}
        </p>
        <table className="anon-table">
          <thead>
            <tr>
              <th>{t("Original")}</th>
              <th>{t("Pseudonym")}</th>
              <th title={t("Regulärer Ausdruck")}>{t("Regex")}</th>
              <th>{t("Treffer")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rules.map((r, i) => (
              <tr key={i}>
                <td>
                  <input value={r.find} onChange={(e) => patch(i, { find: e.target.value })} placeholder={t("z. B. Müller")} aria-label={t("Original")} />
                </td>
                <td>
                  <input value={r.replace} onChange={(e) => patch(i, { replace: e.target.value })} placeholder={t("z. B. [Person A]")} aria-label={t("Pseudonym")} />
                </td>
                <td className="center">
                  <input type="checkbox" checked={!!r.regex} onChange={(e) => patch(i, { regex: e.target.checked })} aria-label={t("Regulärer Ausdruck")} />
                </td>
                <td className={`num ${r.find.trim() && !counts[i] ? 'muted' : ''}`}>
                  {!r.find.trim() ? '' : r.regex && !ruleRegex(r) ? <span className="form-error" role="alert">{t("ungültig")}</span> : counts[i]}
                </td>
                <td>
                  <button className="icon-btn small" aria-label={t("Zeile entfernen")} onClick={() => set(rules.length > 1 ? rules.filter((_, j) => j !== i) : [{ find: '', replace: '' }])}>
                    <Trash2 size={13} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row-gap-sm anon-tools">
          <button className="small" onClick={() => set([...rules, { find: '', replace: '' }])}>
            <Plus size={13} /> {t("Zeile")}
          </button>
          <button className="small" onClick={() => setSuggestions(suggestReplacements(project, active))}>
            <Wand2 size={13} /> {t("Vorschläge suchen")}
          </button>
          <button className="small" onClick={() => void loadMapping()}>
            <Upload size={13} /> {t("Zuordnungsliste laden")}
          </button>
          <button className="small" disabled={!active.length} onClick={downloadMapping}>
            <Download size={13} /> {t("Zuordnungsliste herunterladen")}
          </button>
        </div>
        {suggestions && (
          <div className="anon-suggestions">
            {suggestions.length === 0 ? (
              <p className="small muted">{t("Keine weiteren typischen Angaben gefunden. Namen ohne Anrede (z. B. „Anna“) bitte selbst eintragen.")}</p>
            ) : (
              <>
                <p className="small muted">
                  {t("Gefundene Kandidaten (automatisch erkannt, ohne Gewähr – Namen ohne Anrede werden nicht erkannt):")}
                </p>
                <div className="anon-sugg-list">
                  {suggestions.map((s) => (
                    <label key={s.text} className="check small">
                      <input
                        type="checkbox"
                        checked={picked.has(s.text)}
                        onChange={() => {
                          const next = new Set(picked);
                          if (next.has(s.text)) next.delete(s.text);
                          else next.add(s.text);
                          setPicked(next);
                        }}
                      />
                      <span>
                        <span className="tag">{t(s.kind)}</span> {s.text} <span className="muted">({s.count}×) → {s.replace}</span>
                      </span>
                    </label>
                  ))}
                </div>
                <div className="row-gap-sm">
                  <button className="link small" onClick={() => setPicked(new Set(suggestions.map((s) => s.text)))}>
                    {t("alle")}
                  </button>
                  <button
                    className="small primary"
                    disabled={!picked.size}
                    onClick={() => {
                      const add = suggestions.filter((s) => picked.has(s.text)).map((s) => ({ find: s.text, replace: s.replace }));
                      set([...active, ...add]);
                      setSuggestions(null);
                      setPicked(new Set());
                    }}
                  >
                    {t('{0} übernehmen', [picked.size])}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        <label className="check small">
          <input type="checkbox" checked={includeNotes} onChange={(e) => setIncludeNotes(e.target.checked)} />
          <span>{t("Auch außerhalb der Texte ersetzen: Namen von Dokumenten, Gruppen, Codes und Projekt, Memos, Kommentare, Paraphrasen, Zusammenfassungen, Codedefinitionen, Variablenwerte, Logbuch und Änderungsverlauf")}</span>
        </label>
        {(linked.pdf.length > 0 || linked.media.length > 0) && (
          <div className="enc-warning small anonymize-linked">
            <AlertTriangle size={15} />
            <div>
              <strong>{t("Verknüpfte Dateien werden nicht anonymisiert.")}</strong>
              {linked.pdf.length > 0 && (
                <label className="check">
                  <input type="checkbox" checked={dropPdf} onChange={(e) => setDropPdf(e.target.checked)} />
                  <span>{tn("Original-PDF des betroffenen Dokuments entfernen ({0}) – es zeigt weiterhin die echten Namen.", "Original-PDFs der betroffenen Dokumente entfernen ({0}) – sie zeigen weiterhin die echten Namen.", linked.pdf.length)}</span>
                </label>
              )}
              {linked.media.length > 0 && (
                <label className="check">
                  <input type="checkbox" checked={dropMedia} onChange={(e) => setDropMedia(e.target.checked)} />
                  <span>{tn("Aufnahme des betroffenen Dokuments entfernen ({0}) – Namen und Stimmen bleiben darin erkennbar.", "Aufnahmen der betroffenen Dokumente entfernen ({0}) – Namen und Stimmen bleiben darin erkennbar.", linked.media.length)}</span>
                </label>
              )}
            </div>
          </div>
        )}
        {missingPseudonym && (
          <p className="small form-error">
            <AlertTriangle size={13} /> {t("Bei mindestens einem Eintrag fehlt das Pseudonym – die Stelle würde gelöscht.")}
          </p>
        )}
      </div>
      <div className="modal-footer">
        <span className="muted small">
          {t("{0} in {1}", [tn("{0} Stelle", "{0} Stellen", total), tn("{0} Dokument", "{0} Dokumenten", documents)])}
        </span>
        <button onClick={close}>{t("Abbrechen")}</button>
        <button className="primary danger" disabled={!total || missingPseudonym} onClick={() => void apply()}>
          <UserX size={14} /> {t("Ersetzen")}
        </button>
      </div>
    </>
  );
}

export function showAnonymizeDialog(initialFind?: string) {
  void openModal<void>((close) => <AnonymizeBody close={() => close(null)} initialFind={initialFind} />);
}

