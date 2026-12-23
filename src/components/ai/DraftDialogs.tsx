import { useEffect, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import type { ID } from '../../model/types';
import { aiJson } from '../../ai/client';
import { serviceLabel, type AiSettings } from '../../ai/settings';
import { definitionPrompt, summaryPrompt, type DefinitionResult } from '../../ai/tasks';
import { getSummary } from '../../model/summaries';
import { useStore, toast, updateGroup } from '../../store/store';
import * as A from '../../store/actions';
import { openModal, ModalHeader, choiceDialog } from '../common/modal';
import { AutoTextarea } from '../common/AutoTextarea';
import { coderFilterHint, requireAi } from './AiSettingsDialog';
import { mayEditCodebook } from '../../model/codebookLock';
import { getCoderIdentity } from '../../io/participant';
import { viewProjectNow } from '../../store/derived';
import { t } from '../../i18n';

/* ------------------------------------------------------------------ */
/* Definition, Kodierregeln und Ankerbeispiel entwerfen                 */
/* ------------------------------------------------------------------ */

/** Ist das Kategoriensystem von jemand anderem gesperrt, wird nichts gesendet. */
export function definitionDraftBlocked(): string | null {
  const lock = useStore.getState().project?.codebookLock;
  if (lock && !mayEditCodebook(lock, getCoderIdentity().id)) return t("Das Kategoriensystem ist von {0} gesperrt – Definitionen lassen sich nicht ändern.", [lock.byName]);
  return null;
}

export async function openDefinitionDraft(codeId: ID) {
  const blocked = definitionDraftBlocked();
  if (blocked) {
    toast(blocked, 'info', { ms: 6000 });
    return;
  }
  const s = await requireAi();
  if (!s) return;
  void openModal<void>((close) => <DefinitionDraft codeId={codeId} settings={s} close={() => close(null)} />);
}

type Field = 'description' | 'codingRules' | 'anchorExamples';

function DefinitionDraft({ codeId, settings, close }: { codeId: ID; settings: AiSettings; close: () => void }) {
  const code = useStore((st) => st.project?.codes[codeId]);
  const [draft, setDraft] = useState<Record<Field, string> | null>(null);
  const [use, setUse] = useState<Record<Field, boolean>>({ description: true, codingRules: true, anchorExamples: true });
  const [error, setError] = useState('');

  useEffect(() => {
    const ctrl = new AbortController();
    const project = viewProjectNow()!; // nur sichtbare Codierungen (unabhängiges Codieren)
    aiJson<DefinitionResult>(settings, { ...definitionPrompt(project, codeId), effort: 'medium', signal: ctrl.signal })
      .then((r) =>
        setDraft({ description: String(r.definition ?? '').trim(), codingRules: String(r.codingRules ?? '').trim(), anchorExamples: String(r.anchorExample ?? '').trim() }),
      )
      .catch((e) => !ctrl.signal.aborted && setError((e as Error).message));
    return () => ctrl.abort();
  }, [codeId, settings]);

  // Code inzwischen gelöscht (Abgleich, anderer Tab): Ein Entwurf hätte kein Ziel mehr
  const gone = !code;
  useEffect(() => {
    if (gone) close();
  }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!code) return null;
  const labels: Record<Field, string> = { description: t("Definition"), codingRules: t("Kodierregeln / Abgrenzung"), anchorExamples: t("Ankerbeispiel") };

  const apply = () => {
    if (!draft) return;
    const blocked = definitionDraftBlocked(); // die Sperre kann seit dem Öffnen dazugekommen sein
    if (blocked) {
      toast(blocked, 'info', { ms: 6000 });
      return;
    }
    // ein Schritt: „Rückgängig“ nimmt alle übernommenen Felder und den Logbuch-Eintrag zurück
    updateGroup(t("KI-Entwurf für „{0}“ übernommen", [code.name]), () => {
      for (const f of ['description', 'codingRules'] as const) if (use[f] && draft[f]) A.setCodeField(codeId, f, draft[f]);
      if (use.anchorExamples && draft.anchorExamples) {
        const cur = code.anchorExamples.trim();
        A.setCodeField(codeId, 'anchorExamples', cur ? `${cur}\n${draft.anchorExamples}` : draft.anchorExamples);
      }
      A.addLogEntry('Kategoriensystem', t("Definition von „{0}“ mit KI-Entwurf überarbeitet ({1}).", [code.name, serviceLabel(settings)]));
    });
    toast(t("Entwurf übernommen"), 'success', { undo: true });
    close();
  };

  return (
    <>
      <ModalHeader title={t("Definition entwerfen: {0}", [code.name])} onClose={close} />
      <div className="modal-body ai-draft">
        {!draft && !error && (
          <p className="muted">
            <Loader2 size={14} className="spin" /> {t("Der KI-Dienst liest die codierten Stellen …")}
          </p>
        )}
        {error && <p className="form-error">{error}</p>}
        {draft &&
          (['description', 'codingRules', 'anchorExamples'] as const).map((f) => (
            <div key={f} className="ai-draft-field">
              <label className="check">
                <input type="checkbox" checked={use[f]} onChange={(e) => setUse({ ...use, [f]: e.target.checked })} disabled={!draft[f]} />
                <span className="field-label">{labels[f]}</span>
                {f === 'anchorExamples' && <span className="muted small">{t("(wird angehängt)")}</span>}
              </label>
              {f !== 'anchorExamples' && code[f].trim() && <p className="small muted ai-draft-old">{t("Bisher: {0}", [code[f].trim()])}</p>}
              <AutoTextarea value={draft[f]} onChange={(v) => setDraft({ ...draft, [f]: v })} minRows={2} ariaLabel={labels[f]} />
            </div>
          ))}
        {coderFilterHint() && <p className="small muted">{coderFilterHint()}</p>}
        <p className="small muted">{t("Ein Entwurf – bitte prüfen und an Ihr Verständnis der Kategorie anpassen.")}</p>
      </div>
      <div className="modal-footer">
        <button onClick={close}>{t("Abbrechen")}</button>
        <button className="primary" disabled={!draft || !(Object.keys(use) as Field[]).some((f) => use[f] && draft[f])} onClick={apply}>
          <Sparkles size={14} /> {t("Übernehmen")}
        </button>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Fallzusammenfassung entwerfen (Themenmatrix)                          */
/* ------------------------------------------------------------------ */

export async function draftCaseSummary(docId: ID, codeId: ID): Promise<void> {
  const s = await requireAi();
  if (!s) return;
  const project = viewProjectNow()!; // nur sichtbare Codierungen (unabhängiges Codieren)
  let text: string;
  try {
    const r = await aiJson<{ summary: string }>(s, { ...summaryPrompt(project, docId, codeId), effort: 'medium' });
    text = String(r.summary ?? '').trim();
  } catch (e) {
    toast((e as Error).message, 'error', { ms: 7000 });
    return;
  }
  if (!text) {
    toast(t("Der KI-Dienst hat keinen Text geliefert."), 'info', { ms: 6000 });
    return;
  }
  // Projekt gewechselt, Fall oder Kategorie gelöscht: Der Entwurf hat kein Ziel mehr
  const target = () => {
    const p = useStore.getState().project;
    return p?.id === project.id && p.documents[docId] && p.codes[codeId] ? p : null;
  };
  const p = target();
  if (!p) return;
  const current = getSummary(p, docId, codeId).trim();
  // den Entwurf immer erst zeigen – auch in einer leeren Zelle wird nichts ungesehen eingefügt
  const choice = await choiceDialog(
    t("Entwurf einfügen"),
    <p className="small ai-draft-preview">{text}</p>,
    current
      ? [
          { value: 'append', label: t("Anhängen"), description: t("Unter die bisherige Zusammenfassung setzen") },
          { value: 'replace', label: t("Ersetzen"), description: t("Bisherige Zusammenfassung ersetzen (rückgängig machbar)"), danger: true },
        ]
      : [{ value: 'replace', label: t("Einfügen"), description: t("Als Zusammenfassung übernehmen (rückgängig machbar)") }],
  );
  if (!choice || !target()) return;
  const mode: 'replace' | 'append' = choice;
  A.setCaseSummary(docId, codeId, mode === 'append' ? `${current}\n\n${text}` : text);
  toast(t("KI-Entwurf eingefügt – bitte prüfen"), 'success', { undo: true });
}
