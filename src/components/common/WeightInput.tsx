import { X } from 'lucide-react';
import { t } from '../../i18n';

/** Gewicht 0–100 mit Schieberegler; leer = ungewichtet. */
export function WeightInput({ id, value, onChange }: { id?: string; value: number | undefined; onChange: (v: number | undefined) => void }) {
  const set = (v: number) => onChange(Math.max(0, Math.min(100, Math.round(v))));
  return (
    <div className={`weight-input ${value === undefined ? 'unset' : ''}`}>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        step={5}
        value={value ?? 0}
        aria-label={t("Gewicht")}
        onChange={(e) => set(Number(e.target.value))}
      />
      <input
        type="number"
        min={0}
        max={100}
        value={value ?? ''}
        placeholder="–"
        aria-label={t("Gewicht (Zahl)")}
        onChange={(e) => (e.target.value === '' ? onChange(undefined) : set(Number(e.target.value)))}
      />
      {value !== undefined ? (
        <button className="icon-btn small" title={t("Gewichtung entfernen")} aria-label={t("Gewichtung entfernen")} onClick={() => onChange(undefined)}>
          <X size={13} />
        </button>
      ) : (
        <span className="muted small">{t("ungewichtet")}</span>
      )}
    </div>
  );
}

/** Kleine Plakette für Listen */
export function WeightBadge({ weight }: { weight: number | undefined }) {
  if (weight === undefined) return null;
  return (
    <span className="weight-badge" title={t("Gewicht {0} von 100", [weight])}>
      <span className="weight-bar" style={{ width: `${Math.max(4, weight * 0.28)}px` }} />
      {weight}
    </span>
  );
}
