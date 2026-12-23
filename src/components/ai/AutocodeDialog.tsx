import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, AlertTriangle, Loader2 } from 'lucide-react';
import type { ID } from '../../model/types';
import { aiJson } from '../../ai/client';
import { serviceLabel, type AiSettings } from '../../ai/settings';
import { estimateCost, PRICES_AS_OF } from '../../ai/cost';
import { readableRange } from '../../model/timecodes';
import { autocodePrompt, chunkDocument, resolveAutocode, withoutExisting, type AutocodeResult, type Chunk, type ProposedSegment } from '../../ai/tasks';
import { listSpeakers } from '../../model/speakers';
import { getPath } from '../../model/codeTree';
import { allDocumentsOrdered } from '../../model/projectOps';
import { useStore, toast, updateGroup } from '../../store/store';
import * as A from '../../store/actions';
import { openModal, ModalHeader, confirmDialog } from '../common/modal';
import { coderFilterHint, requireAi } from './AiSettingsDialog';
import { viewProjectNow } from '../../store/derived';
import { t, tn, locale } from '../../i18n';

/**
 * Vorcodieren mit KI: Der Dienst schlägt für einen Code passende Stellen vor,
 * die Person prüft jede einzeln; übernommen wird nur, was angehakt ist.
 */
export async function openAutocode(codeId: ID) {
  const s = await requireAi();
  if (!s) return;
  phaseNow = 'setup';
  // während der Suche schließt nur „Abbrechen“; ungeprüfte Vorschläge gehen nicht ohne Rückfrage verloren
  const canClose = async () =>
    phaseNow === 'setup' ||
    (phaseNow === 'review' &&
      (await confirmDialog({
        title: t("Vorschläge verwerfen?"),
        message: t("Die Vorschläge wurden noch nicht übernommen. Eine neue Suche fragt den KI-Dienst erneut an."),
        confirmLabel: t("Verwerfen"),
        danger: true,
      })));
  void openModal<void>((close) => <Autocode codeId={codeId} settings={s} close={() => close(null)} cancel={() => void canClose().then((ok) => ok && close(null))} />, { canClose });
}
/** Stand des offenen Dialogs: was beim Schließen verloren ginge */
let phaseNow: 'setup' | 'running' | 'review' = 'setup';

interface Proposal extends ProposedSegment {
  key: string;
  checked: boolean;
}

function Autocode({ codeId, settings, close, cancel }: { codeId: ID; settings: AiSettings; close: () => void; cancel: () => void }) {
  const project = useStore((st) => st.project)!;
  const activeDoc = useStore((st) => st.activeDocumentId);
  // wird der Code währenddessen gelöscht (Abgleich, anderer Tab), bleibt der Dialog bedienbar
  const [first] = useState(() => project.codes[codeId]);
  const code = project.codes[codeId] ?? first;
  const [scope, setScope] = useState<'current' | 'all'>(activeDoc && project.documents[activeDoc] ? 'current' : 'all');
  const hasSpeakers = useMemo(() => listSpeakers(project).length > 0, [project]);
  const [skipInterviewer, setSkipInterviewer] = useState(true);
  const [phase, setPhase] = useState<'setup' | 'running' | 'review'>('setup');
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [errors, setErrors] = useState<string[]>([]);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const abort = useRef<AbortController | null>(null);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      abort.current?.abort();
    };
  }, []);
  // nichts gefunden: Es gibt nichts zu verlieren, der Dialog schließt ohne Rückfrage
  useEffect(() => {
    phaseNow = phase === 'review' && !proposals.length ? 'setup' : phase;
  }, [phase, proposals]);

  const docs = scope === 'current' && activeDoc && project.documents[activeDoc] ? [project.documents[activeDoc]] : allDocumentsOrdered(project);
  const chunks: Chunk[] = useMemo(
    () => docs.flatMap((d) => chunkDocument(project, d, hasSpeakers && skipInterviewer)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scope, skipInterviewer, project.documents],
  );
  const chars = chunks.reduce((n, c) => n + c.paras.reduce((m, p) => m + p.end - p.start, 0), 0);
  // vollständige Anfragen (mit Anweisung und Kategorie) für die Kostenschätzung
  const cost = useMemo(() => {
    let promptChars = 0;
    if (!project.codes[codeId]) return estimateCost(settings, 0, 0);
    for (const c of chunks) {
      const pr = autocodePrompt(project, codeId, project.documents[c.docId], c);
      promptChars += pr.system.length + pr.user.length + JSON.stringify(pr.schema).length;
    }
    return estimateCost(settings, promptChars, chunks.length);
  }, [chunks, project, codeId, settings]);

  const start = async () => {
    setPhase('running');
    abort.current = new AbortController();
    setProgress({ done: 0, total: chunks.length });
    const found: ProposedSegment[] = [];
    const errs: string[] = [];
    for (let i = 0; i < chunks.length; i++) {
      if (abort.current.signal.aborted) break;
      const chunk = chunks[i];
      const doc = project.documents[chunk.docId];
      try {
        const res = await aiJson<AutocodeResult>(settings, { ...autocodePrompt(project, codeId, doc, chunk), effort: 'medium', signal: abort.current.signal });
        found.push(...resolveAutocode(doc, chunk, res));
      } catch (e) {
        if (abort.current.signal.aborted) break;
        errs.push(`${doc.name}: ${(e as Error).message}`);
        if (errs.length >= 3 && found.length === 0) break; // Dienst funktioniert offenbar nicht
      }
      setProgress({ done: i + 1, total: chunks.length });
    }
    const now = viewProjectNow();
    if (!open.current || !now) return; // Dialog oder Projekt inzwischen geschlossen
    // nur gegen sichtbare Codierungen abgleichen: beim unabhängigen Codieren zählen fremde nicht
    const fresh = withoutExisting(now, codeId, found);
    // nicht gefundene Zitate: ganzer Absatz vorgeschlagen – erst nach Prüfung übernehmen
    setProposals(fresh.map((p, k) => ({ ...p, key: `${p.docId}-${p.start}-${k}`, checked: !p.quoteNotFound })));
    setErrors(errs);
    setPhase('review');
  };

  const apply = () => {
    const chosen = proposals.filter((p) => p.checked);
    const stats = { stale: 0 };
    const label = t("KI-Vorschläge für „{0}“ übernommen", [code.name]);
    let n = 0;
    // Codierungen und Logbuch-Eintrag gehören zusammen: „Rückgängig“ nimmt beides zurück
    updateGroup(label, () => {
      n = A.addSegmentsBulk(
        codeId,
        chosen.map((p) => ({ documentId: p.docId, start: p.start, end: p.end, text: p.text, comment: t("KI-Vorschlag ({0}): {1}", [settings.model, p.reason]).trim() })),
        label,
        stats,
      );
      if (n)
        A.addLogEntry(
          'Methode',
          t("KI-Vorcodierung „{0}“: {1} von {2} Vorschlägen nach Prüfung übernommen ({3}; {4}).", [
            getPath(project.codes, codeId),
            n,
            proposals.length,
            scope === 'current' ? docs[0]?.name ?? '' : t("alle Dokumente"),
            serviceLabel(settings),
          ]),
        );
    });
    if (stats.stale)
      toast(
        tn(
          "{0} Vorschlag passt nicht mehr zum Text (das Dokument wurde inzwischen geändert) und wurde übersprungen.",
          "{0} Vorschläge passen nicht mehr zum Text (das Dokument wurde inzwischen geändert) und wurden übersprungen.",
          stats.stale,
        ),
        'info',
        { ms: 8000 },
      );
    if (n) toast(tn("{0} Stelle codiert", "{0} Stellen codiert", n), 'success', { undo: true });
    close();
  };

  const toggleAll = (v: boolean) => setProposals((ps) => ps.map((p) => ({ ...p, checked: v })));
  const checkedCount = proposals.filter((p) => p.checked).length;

  return (
    <>
      <ModalHeader title={t("Mit KI Stellen finden: {0}", [code.name])} onClose={() => (phase === 'running' ? abort.current?.abort() : cancel())} />
      <div className="modal-body autocode">
        {phase === 'setup' && (
          <>
            <p className="small">{t("Der KI-Dienst liest die Dokumente absatzweise und schlägt Stellen vor, die zur Kategorie passen. Sie prüfen jeden Vorschlag, bevor er codiert wird.")}</p>
            {!code.description.trim() && (
              <p className="hint warn small">
                <AlertTriangle size={13} /> {t("Die Kategorie hat noch keine Definition – die Vorschläge werden dadurch ungenauer. Definition, Ankerbeispiele und Kodierregeln werden mitgesendet.")}
              </p>
            )}
            {coderFilterHint() && <p className="small muted">{coderFilterHint()}</p>}
            <fieldset className="ai-provider">
              <legend className="field-label">{t("Material")}</legend>
              {activeDoc && project.documents[activeDoc] && (
                <label className="check">
                  <input type="radio" name="ac-scope" checked={scope === 'current'} onChange={() => setScope('current')} />
                  <span>{t("Aktuelles Dokument: {0}", [project.documents[activeDoc].name])}</span>
                </label>
              )}
              <label className="check">
                <input type="radio" name="ac-scope" checked={scope === 'all'} onChange={() => setScope('all')} />
                <span>{tn("Alle Dokumente ({0})", "Alle Dokumente ({0})", Object.keys(project.documents).length)}</span>
              </label>
              {hasSpeakers && (
                <label className="check">
                  <input type="checkbox" checked={skipInterviewer} onChange={(e) => setSkipInterviewer(e.target.checked)} />
                  <span>{t("Interviewer-Beiträge auslassen")}</span>
                </label>
              )}
            </fieldset>
            <p className="small muted">
              {tn("{0} Anfrage an {1}, rund {2} Zeichen Text.", "{0} Anfragen an {1}, rund {2} Zeichen Text.", chunks.length, [
                serviceLabel(settings),
                chars.toLocaleString(locale()),
              ])}{' '}
              {t("Geschätzt ≈ {0} Token Eingabe und ≈ {1} Token Ausgabe.", [cost.inputTokens.toLocaleString(locale()), cost.outputTokens.toLocaleString(locale())])}{' '}
              {cost.usd !== null
                ? t("Kosten etwa {0} US-$ (Listenpreis {1}, Stand {2}; ohne Gewähr).", [
                    `${cost.usd < 0.01 ? '< ' : ''}${Math.max(cost.usd, 0.01).toLocaleString(locale(), { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`,
                    settings.model,
                    PRICES_AS_OF,
                  ])
                : settings.provider === 'openai'
                  ? t("Kosten je nach Dienst – lokale Modelle (z. B. Ollama) kosten nichts.")
                  : t("Für dieses Modell ist kein Preis hinterlegt.")}
            </p>
          </>
        )}
        {phase === 'running' && (
          <div className="autocode-progress" aria-live="polite">
            <Loader2 size={16} className="spin" /> {t("Paket {0} von {1} …", [Math.min(progress.done + 1, progress.total), progress.total])}
            <progress max={progress.total} value={progress.done} />
          </div>
        )}
        {phase === 'review' && (
          <>
            {errors.length > 0 && (
              <div className="hint warn small">
                {[...new Set(errors)].slice(0, 3).map((e) => (
                  <div key={e}>{e}</div>
                ))}
              </div>
            )}
            {progress.done < progress.total && (
              <p className="hint warn small">{t("Die Suche ist unvollständig: {0} von {1} Paketen wurden geprüft.", [progress.done, progress.total])}</p>
            )}
            {proposals.length === 0 ? (
              <p className="muted">{errors.length ? t("Es konnten keine Stellen ermittelt werden.") : t("Keine neuen Stellen gefunden.")}</p>
            ) : (
              <>
                <div className="autocode-bar small">
                  <span>{tn("{0} Vorschlag", "{0} Vorschläge", proposals.length)}</span>
                  <button className="link small" onClick={() => toggleAll(true)}>
                    {t("alle")}
                  </button>
                  <button className="link small" onClick={() => toggleAll(false)}>
                    {t("keine")}
                  </button>
                </div>
                <ul className="autocode-list">
                  {proposals.map((p) => {
                    const doc = project.documents[p.docId];
                    const text = doc ? readableRange(doc.text, p.start, p.end) : '';
                    return (
                      <li key={p.key} className={p.checked ? '' : 'off'}>
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={p.checked}
                            onChange={(e) => setProposals((ps) => ps.map((x) => (x.key === p.key ? { ...x, checked: e.target.checked } : x)))}
                          />
                          <span>
                            <span className="muted small">{t("{0}, Abs. {1}", [doc?.name ?? '', p.paragraph])}</span>
                            <span className="autocode-text">{text.length > 500 ? `${text.slice(0, 500)} …` : text}</span>
                            {p.reason && <span className="autocode-reason small">{p.reason}</span>}
                            {p.quoteNotFound && (
                              <span className="autocode-warn small">{t("Das genannte Zitat steht nicht im Text – vorgeschlagen ist der ganze Absatz. Bitte prüfen.")}</span>
                            )}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </>
        )}
      </div>
      <div className="modal-footer">
        {phase === 'running' ? (
          <button onClick={() => abort.current?.abort()}>{t("Abbrechen")}</button>
        ) : (
          <button onClick={cancel}>{t("Schließen")}</button>
        )}
        {phase === 'setup' && (
          <button className="primary" onClick={() => void start()} disabled={!chunks.length}>
            <Sparkles size={14} /> {t("Stellen suchen")}
          </button>
        )}
        {phase === 'review' && proposals.length > 0 && (
          <button className="primary" onClick={apply} disabled={!checkedCount}>
            {tn("{0} Stelle codieren", "{0} Stellen codieren", checkedCount)}
          </button>
        )}
      </div>
    </>
  );
}
