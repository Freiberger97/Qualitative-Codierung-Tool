import { t } from '../../i18n';
const loaded = new Map<string, Promise<void>>();

/** Lädt ein externes Skript einmalig. */
export function loadScript(src: string): Promise<void> {
  let p = loaded.get(src);
  if (!p) {
    p = new Promise<void>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        loaded.delete(src);
        reject(new Error(t("Skript konnte nicht geladen werden: {0} (offline oder blockiert?)", [src])));
      };
      document.head.appendChild(s);
    });
    loaded.set(src, p);
  }
  return p;
}
