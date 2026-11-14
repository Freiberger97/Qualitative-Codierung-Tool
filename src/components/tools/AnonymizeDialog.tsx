import { useMemo, useState } from 'react';
import { Plus, Trash2, Wand2, Download, Upload, UserX, AlertTriangle } from 'lucide-react';
import { anonymizeProject, countHits, mappingCsv, parseMappingCsv, suggestReplacements, type Replacement, type Suggestion } from '../../model/anonymize';
import { useStore, update, toast } from '../../store/store';
import { openModal, ModalHeader, confirmDialog } from '../common/modal';
import { downloadText, pickFiles, safeFilename, dateStamp } from '../../io/download';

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
  const missingPseudonym = active.some((r) => !r.replace.trim());

  const apply = async () => {
    const ok = await confirmDialog({
      title: `${total} Stellen ersetzen?`,
      message:
        'Die Ersetzung lässt sich mit Strg+Z rückgängig machen. Die automatischen Sicherungspunkte im Browser enthalten aber weiterhin die Originaltexte – löschen Sie diese nach dem Prüfen unter „Sicherungen“, wenn das Projekt weitergegeben wird. Laden Sie vorher die Zuordnungsliste herunter und bewahren Sie sie getrennt auf.',
      confirmLabel: 'Ersetzen',
      danger: true,
    });
    if (!ok) return;
    let res = { counts: [] as number[], documents: 0, removedSegments: 0 };
    update('Anonymisiert', (p) => {
      res = anonymizeProject(p, rules, { includeNotes });
    });
    const n = res.counts.reduce((a, b) => a + b, 0);
    toast(`${n} Stellen in ${res.documents} Dokument(en) ersetzt`, 'success', { undo: true });
    close();
  };

  const downloadMapping = () =>
    downloadText(mappingCsv(active, counts.filter((_, i) => rules[i].find.trim())), `Zuordnungsliste_${safeFilename(project.name)}_${dateStamp()}.csv`, 'text/csv;charset=utf-8');

  const loadMapping = async () => {
    const [f] = await pickFiles('.csv,.txt');
    if (!f) return;
    const loaded = parseMappingCsv(await f.text());
    if (!loaded.length) return toast('Keine Einträge in der Datei gefunden', 'error');
    const known = new Set(active.map((r) => r.find));
    set([...active, ...loaded.filter((r) => !known.has(r.find))]);
    toast(`${loaded.length} Einträge geladen`, 'success');
  };

  return (
    <>
      <ModalHeader title="Anonymisieren" onClose={close} />
      <div className="modal-body anon-dialog">
        <p className="small muted">
          Ersetzt Namen, Orte und Kontaktdaten in allen Dokumenten durch Pseudonyme. Codierungen bleiben an der richtigen Stelle. Die Liste
          wird nicht im Projekt gespeichert – laden Sie die Zuordnungsliste herunter, um später weitere Interviews einheitlich zu
          pseudonymisieren.
        </p>
        <table className="anon-table">
          <thead>
            <tr>
              <th>Original</th>
              <th>Pseudonym</th>
              <th title="Regulärer Ausdruck">Regex</th>
              <th>Treffer</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rules.map((r, i) => (
              <tr key={i}>
                <td>
                  <input value={r.find} onChange={(e) => patch(i, { find: e.target.value })} placeholder="z. B. Müller" aria-label="Original" />
                </td>
                <td>
                  <input value={r.replace} onChange={(e) => patch(i, { replace: e.target.value })} placeholder="z. B. [Person A]" aria-label="Pseudonym" />
                </td>
                <td className="center">
                  <input type="checkbox" checked={!!r.regex} onChange={(e) => patch(i, { regex: e.target.checked })} aria-label="Regulärer Ausdruck" />
                </td>
                <td className={`num ${r.find.trim() && !counts[i] ? 'muted' : ''}`}>{r.find.trim() ? counts[i] : ''}</td>
                <td>
                  <button className="icon-btn small" aria-label="Zeile entfernen" onClick={() => set(rules.length > 1 ? rules.filter((_, j) => j !== i) : [{ find: '', replace: '' }])}>
                    <Trash2 size={13} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row-gap-sm anon-tools">
          <button className="small" onClick={() => set([...rules, { find: '', replace: '' }])}>
            <Plus size={13} /> Zeile
          </button>
          <button className="small" onClick={() => setSuggestions(suggestReplacements(project, active))}>
            <Wand2 size={13} /> Vorschläge suchen
          </button>
          <button className="small" onClick={() => void loadMapping()}>
            <Upload size={13} /> Zuordnungsliste laden
          </button>
          <button className="small" disabled={!active.length} onClick={downloadMapping}>
            <Download size={13} /> Zuordnungsliste herunterladen
          </button>
        </div>
        {suggestions && (
          <div className="anon-suggestions">
            {suggestions.length === 0 ? (
              <p className="small muted">Keine weiteren typischen Angaben gefunden. Namen ohne Anrede (z. B. „Anna“) bitte selbst eintragen.</p>
            ) : (
              <>
                <p className="small muted">
                  Gefundene Kandidaten (automatisch erkannt, ohne Gewähr – Namen ohne Anrede werden nicht erkannt):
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
                        <span className="tag">{s.kind}</span> {s.text} <span className="muted">({s.count}×) → {s.replace}</span>
                      </span>
                    </label>
                  ))}
                </div>
                <div className="row-gap-sm">
                  <button className="link small" onClick={() => setPicked(new Set(suggestions.map((s) => s.text)))}>
                    alle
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
                    {picked.size} übernehmen
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        <label className="check small">
          <input type="checkbox" checked={includeNotes} onChange={(e) => setIncludeNotes(e.target.checked)} />
          <span>Auch in Dokumentnamen, Memos, Kommentaren, Zusammenfassungen und Codedefinitionen (z. B. Ankerbeispiele) ersetzen</span>
        </label>
        {missingPseudonym && (
          <p className="small form-error">
            <AlertTriangle size={13} /> Bei mindestens einem Eintrag fehlt das Pseudonym – die Stelle würde gelöscht.
          </p>
        )}
      </div>
      <div className="modal-footer">
        <span className="muted small">
          {total} Stellen in {documents} Dokument(en)
        </span>
        <button onClick={close}>Abbrechen</button>
        <button className="primary danger" disabled={!total || missingPseudonym} onClick={() => void apply()}>
          <UserX size={14} /> Ersetzen
        </button>
      </div>
    </>
  );
}

export function showAnonymizeDialog(initialFind?: string) {
  void openModal<void>((close) => <AnonymizeBody close={() => close(null)} initialFind={initialFind} />);
}

