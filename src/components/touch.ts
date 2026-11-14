import { useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

/**
 * Touch-Bedienung (Tablet): Art der letzten Eingabe merken und langes
 * Drücken erkennen (ersetzt Rechtsklick, den iPadOS nicht auslöst).
 */

let lastType: string = 'mouse';
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => (lastType = e.pointerType || 'mouse'), { capture: true, passive: true });
}

/** „touch“, „pen“ oder „mouse“ – Art der zuletzt verwendeten Eingabe */
export const lastPointerType = () => lastType;
export const usingTouch = () => lastType === 'touch' || lastType === 'pen';

/** Langes Drücken (nur Touch/Stift): ruft `onLong(x, y)` nach `ms` auf, sofern der Finger ruhig bleibt. */
export function useLongPress(onLong: (x: number, y: number) => void, ms = 550) {
  const timer = useRef<number | undefined>(undefined);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const cancel = () => {
    window.clearTimeout(timer.current);
    start.current = null;
  };
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      fired.current = false;
      if (e.pointerType === 'mouse') return;
      start.current = { x: e.clientX, y: e.clientY };
      const { clientX, clientY } = e;
      timer.current = window.setTimeout(() => {
        fired.current = true;
        onLong(clientX, clientY);
      }, ms);
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    /** true, wenn der letzte Druck ein langer war (dann den folgenden Klick ignorieren) */
    wasLong: () => fired.current,
  };
}
