import { t } from '../i18n';

/** Mac oder iPad (⌘ statt Strg) */
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Vorsatz für Tastenkürzel ohne Funktionstasten: „⌘“ bzw. „Strg+“ / „Ctrl+“ */
export const MOD = isMac ? '⌘' : t('Strg+');

/** Vorsatz für Alt-Kürzel: „⌥“ auf dem Mac, sonst „Alt+“ */
export const MOD_ALT = isMac ? '⌥' : 'Alt+';
