import { useSyncExternalStore } from 'react';
import { useStore, toast } from './store/store';
import { saveProject } from './io/persistence';
import { t } from './i18n';
import { isNativeApp } from './native/platform';

/**
 * Installierbare App (PWA): Service Worker registrieren, Updates anbieten,
 * Installationsangebot des Browsers aufheben und per Doppelklick geöffnete
 * Projektdateien (installierte App, Chrome/Edge) entgegennehmen.
 */

/** Ungespeicherte Änderungen sofort sichern (vor Neuladen oder Projektwechsel). */
export async function flushCurrentProject() {
  const s = useStore.getState();
  if (s.project && s.saveState !== 'saved') await saveProject(s.project);
}

export function startServiceWorker() {
  // Android-App: alle Dateien liegen im Paket, aktualisiert wird mit der App – kein Service Worker
  if (import.meta.env.DEV || isNativeApp() || !('serviceWorker' in navigator)) return;
  void import('virtual:pwa-register').then(({ registerSW }) => {
    const updateSW = registerSW({
      onNeedRefresh() {
        toast(t("Eine neue Version von QualiCode ist verfügbar."), 'info', {
          ms: 0,
          action: {
            label: t("Jetzt aktualisieren"),
            run: async () => {
              await flushCurrentProject().catch(console.error);
              await updateSW(true);
            },
          },
        });
      },
      onOfflineReady() {
        toast(t("QualiCode ist jetzt auch ohne Internetverbindung nutzbar."), 'success', { ms: 5000 });
      },
    });
  });
}

/* ---------------- Installationsangebot ---------------- */

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
    toast(t("QualiCode wurde als App installiert."), 'success');
  });
}

export const canInstall = () => !!deferred;
export function onInstallChange(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export async function installApp() {
  if (!deferred) return;
  const ev = deferred;
  deferred = null;
  notify();
  await ev.prompt();
  await ev.userChoice.catch(() => undefined);
}

/** Läuft QualiCode als installierte App (eigenes Fenster)? */
export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/* ---------------- Dateien aus dem Betriebssystem ---------------- */

interface LaunchParams {
  files?: FileSystemFileHandle[];
}

export function handleLaunchedFiles(open: (file: File) => Promise<unknown>) {
  const lq = (window as { launchQueue?: { setConsumer(fn: (p: LaunchParams) => void): void } }).launchQueue;
  if (!lq) return;
  lq.setConsumer(async (params) => {
    for (const handle of params.files ?? []) {
      try {
        await flushCurrentProject();
        await open(await handle.getFile());
      } catch (e) {
        console.error(e);
        toast(t("„{0}“ konnte nicht geöffnet werden.", [handle.name]), 'error');
      }
    }
  });
}

/** React-Hook: Bietet der Browser gerade die Installation an? */
export function useCanInstall(): boolean {
  return useSyncExternalStore(onInstallChange, canInstall, () => false);
}
