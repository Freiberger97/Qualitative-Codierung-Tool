import { useEffect, useLayoutEffect, useRef, useState } from 'react';

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  minRows?: number;
  className?: string;
  ariaLabel?: string;
  autoFocus?: boolean;
}

/**
 * Mitwachsendes Textfeld. Änderungen werden lokal gehalten und verzögert
 * gespeichert, damit nicht jeder Tastendruck einen Undo-Schritt erzeugt.
 */
export function AutoTextarea({ value, onChange, placeholder, minRows = 2, className, ariaLabel, autoFocus }: Props) {
  const [local, setLocal] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const focused = useRef(false);
  const pendingSave = useRef<(() => void) | null>(null);

  useEffect(() => {
    // Externe Änderungen (z. B. Undo) übernehmen, wenn nicht gerade getippt wird
    if (!focused.current) setLocal(value);
  }, [value]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [local]);

  const flush = (v: string) => {
    if (timer.current) clearTimeout(timer.current);
    pendingSave.current = null;
    if (v !== value) onChange(v);
  };

  // Beim Entfernen der Komponente ausstehende Eingaben noch speichern
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      pendingSave.current?.();
    },
    [],
  );

  return (
    <textarea
      ref={ref}
      className={className}
      rows={minRows}
      value={local}
      placeholder={placeholder}
      aria-label={ariaLabel}
      autoFocus={autoFocus}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        flush(local);
      }}
      onChange={(e) => {
        const v = e.target.value;
        setLocal(v);
        if (timer.current) clearTimeout(timer.current);
        pendingSave.current = () => onChange(v);
        timer.current = setTimeout(() => {
          pendingSave.current = null;
          onChange(v);
        }, 600);
      }}
    />
  );
}
