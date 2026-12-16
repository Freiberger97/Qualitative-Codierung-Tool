import { App } from '@capacitor/app';
import { setGlobalPref, useStore } from '../store/store';
import { setSidebarDrawer, useSidebarDrawer } from '../components/layout/phone';
import { isNativeApp } from './platform';

/**
 * Zurück-Taste (bzw. Zurück-Geste) von Android: schließt, was gerade obenauf liegt – Menü, Dialog,
 * Schnellcodier-Fenster, Schublade –, und legt die App erst dann in den Hintergrund. Ohne diese
 * Behandlung täte die Taste in der App nichts.
 */

const NARROW = '(max-width: 1000px)';

function pressEscape(target: EventTarget) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
}

/** Schließt die oberste Ebene. Gibt false zurück, wenn nichts offen war. */
export function closeTopLayer(): boolean {
  // Menüs und Dialoge schließen selbst auf Esc (ein Dialog fragt ggf. nach ungesicherten Änderungen)
  if (document.querySelector('.menu, .modal-backdrop')) {
    pressEscape(document.activeElement ?? document.body);
    return true;
  }
  const quickCode = document.querySelector<HTMLElement>('.quick-code input');
  if (quickCode) {
    pressEscape(quickCode);
    return true;
  }
  if (useSidebarDrawer.getState().open) {
    setSidebarDrawer(false);
    return true;
  }
  // Detailbereich als Schublade (schmale Bildschirme) – als Spalte bleibt er stehen
  if (useStore.getState().inspectorOpen && window.matchMedia?.(NARROW).matches && document.querySelector('.inspector-drawer')) {
    setGlobalPref('inspectorOpen', false);
    return true;
  }
  return false;
}

/** Startet die Behandlung der Zurück-Taste (nur in der Android-App). Gibt eine Aufräumfunktion zurück. */
export function startBackButton(): () => void {
  if (!isNativeApp()) return () => undefined;
  const listener = App.addListener('backButton', () => {
    if (!closeTopLayer()) void App.minimizeApp();
  });
  return () => void listener.then((l) => l.remove());
}
