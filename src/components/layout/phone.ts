import { useSyncExternalStore } from 'react';
import { create } from 'zustand';

/**
 * Handy-Layout (schmale Bildschirme): Für Dokumente, Codes und Text nebeneinander ist kein Platz.
 * Die Seitenleiste wird zur Schublade, die über die Kopfleiste ein- und ausgeblendet wird; der
 * Text bekommt die volle Breite. Tablets (ab 700 px) behalten die Spalten.
 */
export const PHONE = '(max-width: 700px)';

export const isPhone = () => typeof window !== 'undefined' && !!window.matchMedia?.(PHONE).matches;

const subscribe = (cb: () => void) => {
  const mq = window.matchMedia(PHONE);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};

export function usePhoneLayout(): boolean {
  return useSyncExternalStore(subscribe, isPhone, () => false);
}

/** Schublade mit Dokumenten und Codesystem – nur im Handy-Layout */
export const useSidebarDrawer = create<{ open: boolean }>(() => ({ open: false }));

export const setSidebarDrawer = (open: boolean) => useSidebarDrawer.setState({ open });
