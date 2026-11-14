import { X } from 'lucide-react';

/** Gewicht 0–100 mit Schieberegler; leer = ungewichtet. */
export function WeightInput({ value, onChange }: { value: number | undefined; onChange: (v: number | undefined) => void }) {
  const set = (v: number) => onChange(Math.max(0, Math.min(100, Math.round(v))));
  return (
    <div className={`weight-input ${value === undefined ? 'unset' : ''}`}>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={value ?? 0}
        aria-label="Gewicht"
        onChange={(e) => set(Number(e.target.value))}
      />
      <input
        type="number"
        min={0}
        max={100}
        value={value ?? ''}
        placeholder="–"
        aria-label="Gewicht (Zahl)"
        onChange={(e) => (e.target.value === '' ? onChange(undefined) : set(Number(e.target.value)))}
      />
      {value !== undefined ? (
        <button className="icon-btn small" title="Gewichtung entfernen" aria-label="Gewichtung entfernen" onClick={() => onChange(undefined)}>
          <X size={13} />
        </button>
      ) : (
        <span className="muted small">ungewichtet</span>
      )}
    </div>
  );
}

/** Kleine Plakette für Listen */
export function WeightBadge({ weight }: { weight: number | undefined }) {
  if (weight === undefined) return null;
  return (
    <span className="weight-badge" title={`Gewicht ${weight} von 100`}>
      <span className="weight-bar" style={{ width: `${Math.max(4, weight * 0.28)}px` }} />
      {weight}
    </span>
  );
}
