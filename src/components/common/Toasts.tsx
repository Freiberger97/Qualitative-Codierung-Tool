import { useStore, dismissToast, undo } from '../../store/store';
import { CheckCircle2, Info, AlertTriangle, Loader2, X } from 'lucide-react';
import { t as tr } from '../../i18n';

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  // „Rückgängig“ gilt nur, solange der gemeldete Schritt der letzte ist – sonst träfe es einen späteren
  const latest = useStore((s) => s.past[s.past.length - 1]);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.busy ? <Loader2 size={16} className="spin" /> : t.kind === 'success' ? <CheckCircle2 size={16} /> : t.kind === 'error' ? <AlertTriangle size={16} /> : <Info size={16} />}
          <span>{t.text}</span>
          {t.action && (
            <button
              className="link"
              onClick={() => {
                dismissToast(t.id);
                t.action!.run();
              }}
            >
              {t.action.label}
            </button>
          )}
          {t.undo && t.undoEntry && t.undoEntry === latest && (
            <button
              className="link"
              title={tr("Rückgängig machen: {0}", [t.undoEntry.label])}
              aria-label={tr("Rückgängig machen: {0}", [t.undoEntry.label])}
              onClick={() => {
                undo();
                dismissToast(t.id);
              }}
            >
              {tr("Rückgängig")}
            </button>
          )}
          {!t.busy && (
            <button className="icon-btn small" onClick={() => dismissToast(t.id)} aria-label={tr("Schließen")}>
              <X size={14} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
