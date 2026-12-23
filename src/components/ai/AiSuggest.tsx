import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Sparkles, Plus, Loader2 } from 'lucide-react';
import type { ID } from '../../model/types';
import { getPath } from '../../model/codeTree';
import { aiJson } from '../../ai/client';
import { resolveCodeRefs, suggestPrompt, type SuggestResult } from '../../ai/tasks';
import { useStore } from '../../store/store';
import * as A from '../../store/actions';
import { requireAi, useAiConfigured } from './AiSettingsDialog';
import { t } from '../../i18n';

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'done'; items: { id: ID; reason: string }[]; newCode: string };

/** KI-Vorschläge im Schnellcodier-Fenster (nur auf Knopfdruck): Knopf für die Fußleiste und Ergebnisliste */
export function useAiSuggest(docId: ID, start: number, end: number): { button: ReactNode; panel: ReactNode } {
  const configured = useAiConfigured();
  const [state, setState] = useState<State>({ kind: 'idle' });
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    setState({ kind: 'idle' });
    return () => abort.current?.abort();
  }, [docId, start, end]);

  if (!configured) return { button: null, panel: null };

  const ask = async () => {
    const s = await requireAi();
    if (!s) return;
    const project = useStore.getState().project!;
    const doc = project.documents[docId];
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setState({ kind: 'loading' });
    try {
      const pr = suggestPrompt(project, doc, start, end);
      const res = await aiJson<SuggestResult>(s, {
        ...pr,
        effort: 'low',
        maxTokens: 4000,
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      const list = Array.isArray(res.suggestions) ? res.suggestions : [];
      const ids = resolveCodeRefs(
        project,
        list.map((x) => String(x.code ?? '')),
      );
      const items = ids
        .map((id, i) => (id ? { id, reason: String(list[i].reason ?? '') } : null))
        .filter((x): x is { id: ID; reason: string } => !!x)
        .filter((x, i, arr) => arr.findIndex((y) => y.id === x.id) === i);
      setState({
        kind: 'done',
        items,
        newCode: String(res.newCode ?? '').trim(),
      });
    } catch (e) {
      if (ctrl.signal.aborted) return; // andere Markierung oder Fenster geschlossen
      setState({ kind: 'error', message: (e as Error).message });
    }
  };

  const codes = useStore.getState().project?.codes ?? {};
  const parentPath = (id: ID) => (codes[id] ? getPath(codes, id).split(' › ').slice(0, -1).join(' › ') : '');
  const panel =
    state.kind === 'idle' ? null : (
      <div className="qc-ai" aria-live="polite">
        <div className="qc-section">
          <Sparkles size={12} /> {t('KI-Vorschläge')}
        </div>
        {state.kind === 'loading' && (
          <div className="qc-empty muted">
            <Loader2 size={13} className="spin" /> {t('Frage den KI-Dienst …')}
          </div>
        )}
        {state.kind === 'error' && <div className="qc-empty form-error">{state.message}</div>}
        {state.kind === 'done' && (
          <>
            {state.items.length === 0 && !state.newCode && <div className="qc-empty muted">{t('Kein passender Code gefunden.')}</div>}
            {state.items.map((it) => (
              <button key={it.id} className="qc-item qc-ai-item" onClick={() => A.applyCode(it.id)} title={it.reason}>
                <span className="swatch" style={{ background: codes[it.id]?.color }} />
                <span className="qc-label">{codes[it.id]?.name}</span>
                {/* bei gleichnamigen Codes zählt die Kategorie darüber */}
                <span className="qc-hint">{[parentPath(it.id), it.reason].filter(Boolean).join(' · ')}</span>
              </button>
            ))}
            {state.newCode && (
              <button className="qc-item qc-ai-item" onClick={() => A.createCodeAndApply(state.newCode, null)}>
                <Plus size={14} />
                <span className="qc-label">{t('„{0}“ als neuen Code', [state.newCode])}</span>
                <span className="qc-hint">{t('Vorschlag')}</span>
              </button>
            )}
          </>
        )}
      </div>
    );
  const button = (
    <button
      className="small"
      onClick={() => void ask()}
      disabled={state.kind === 'loading'}
      title={t('Passende Codes vom KI-Dienst vorschlagen lassen')}
    >
      <Sparkles size={13} /> {t('KI')}
    </button>
  );
  return { button, panel };
}
