import type { KeyboardEvent } from 'react';
import { t } from '../i18n';

/** Mac oder iPad (⌘ statt Strg) */
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Vorsatz für Tastenkürzel ohne Funktionstasten: „⌘“ bzw. „Strg+“ / „Ctrl+“ */
export const MOD = isMac ? '⌘' : t('Strg+');

/** Vorsatz für Alt-Kürzel: „⌥“ auf dem Mac, sonst „Alt+“ */
export const MOD_ALT = isMac ? '⌥' : 'Alt+';

/**
 * Macht ein Element ohne eigene Schaltfläche (Tabellenzelle, Listenzeile) per Tastatur bedienbar:
 * Enter und Leertaste wirken wie ein Klick. Kein echtes <button>, weil Firefox Zeilen sonst nicht ziehen lässt.
 */
export const asButton = (tabIndex = 0) => ({
  role: 'button' as const,
  tabIndex,
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.click();
  },
});

/** Pfeiltasten in Auswertungstabellen: springen zur nächsten bedienbaren Zelle in dieser Richtung */
export function onGridKeyDown(e: KeyboardEvent<HTMLElement>) {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!step || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const cell = (e.target as HTMLElement).closest<HTMLTableCellElement>('td, th');
  const row = cell?.closest('tr');
  const rows = row && [...e.currentTarget.querySelectorAll<HTMLTableRowElement>('tbody tr')];
  if (!cell || !row || !rows) return;
  let x = cell.cellIndex;
  let y = rows.indexOf(row as HTMLTableRowElement);
  for (;;) {
    x += step[0];
    y += step[1];
    const next = rows[y]?.cells[x];
    if (!next) return;
    const target = next.querySelector<HTMLElement>('[role="button"], button');
    if (!target) continue;
    e.preventDefault();
    target.focus();
    return;
  }
}
