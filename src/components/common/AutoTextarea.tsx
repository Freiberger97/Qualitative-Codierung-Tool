import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { usePendingInput } from '../../store/pendingInput';

export function fitHeight(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + 2}px`;
}

/** Höhe an den Inhalt anpassen – auch, wenn sich die Breite ändert (Spalten oder Panels verändert) */
export function useFitHeight(ref: RefObject<HTMLTextAreaElement>, value: string) {
  useLayoutEffect(() => {
    if (ref.current) fitHeight(ref.current);
  }, [ref, value]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== w) {
        w = el.clientWidth;
        fitHeight(el);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
}

interface Props {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  minRows?: number;
  className?: string;
  ariaLabel?: string;
  autoFocus?: boolean;
  /** z. B. Codedefinitionen bei gesperrtem Kategoriensystem */
  readOnly?: boolean;
  title?: string;
}

/**
 * Mitwachsendes Textfeld. Änderungen werden lokal gehalten und verzögert
 * gespeichert, damit nicht jeder Tastendruck einen Undo-Schritt erzeugt.
 */
export function AutoTextarea({ id, value, onChange, placeholder, minRows = 2, className, ariaLabel, autoFocus, readOnly, title }: Props) {
  const [local, setLocal] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const focused = useRef(false);
  const pendingSave = useRef<(() => void) | null>(null);

  useEffect(() => {
    // Externe Änderungen (z. B. Undo) übernehmen, wenn nicht gerade getippt wird
    if (!focused.current) setLocal(value);
  }, [value]);

  useFitHeight(ref, local);

  const flush = (v: string) => {
    if (timer.current) clearTimeout(timer.current);
    pendingSave.current = null;
    if (v !== value) onChange(v);
  };

  usePendingInput(() => pendingSave.current && flush(local));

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
      id={id}
      className={className}
      rows={minRows}
      value={local}
      placeholder={placeholder}
      aria-label={ariaLabel}
      autoFocus={autoFocus}
      readOnly={readOnly}
      title={title}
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
