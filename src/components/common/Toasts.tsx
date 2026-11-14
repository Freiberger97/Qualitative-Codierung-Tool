import { useStore, dismissToast, undo } from '../../store/store';
import { CheckCircle2, Info, AlertTriangle, X } from 'lucide-react';
import { t as tr } from '../../i18n';

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind === 'success' ? <CheckCircle2 size={16} /> : t.kind === 'error' ? <AlertTriangle size={16} /> : <Info size={16} />}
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
          {t.undo && (
            <button
              className="link"
              onClick={() => {
                undo();
                dismissToast(t.id);
              }}
            >
              {tr("Rückgängig")}
            </button>
          )}
          <button className="icon-btn small" onClick={() => dismissToast(t.id)} aria-label={tr("Schließen")}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
