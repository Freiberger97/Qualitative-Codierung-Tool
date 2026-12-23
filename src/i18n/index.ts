import en from './en.json';

/**
 * Übersetzung der Oberfläche. Der deutsche Text ist zugleich der Schlüssel
 * (gettext-Prinzip): `t('Code löschen')` liefert im Englischen „Delete code“.
 * Platzhalter: `t('{0} Codes ausgewählt', [n])`.
 *
 * Die Sprache wird beim Start festgelegt; ein Wechsel lädt die Seite neu,
 * damit auch Texte auf Modulebene (Menüs, Beschriftungen) neu ausgewertet werden.
 */

export type Lang = 'de' | 'en';
const KEY = 'qualicode:lang';

function detect(): Lang {
  try {
    const stored = localStorage.getItem(KEY);
    if (stored === 'de' || stored === 'en') return stored;
  } catch {
    /* ignorieren */
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language || 'de' : 'de';
  return nav.toLowerCase().startsWith('de') ? 'de' : 'en';
}

let lang: Lang = detect();
const catalogs: Record<Lang, Record<string, string>> = { de: {}, en: en as Record<string, string> };

export const getLang = () => lang;

/** Sprache wechseln (lädt die Seite neu). */
export function setLang(next: Lang) {
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* ignorieren */
  }
  if (next !== lang) location.reload();
}

/** Nur für Tests */
export function _setLangForTests(next: Lang) {
  lang = next;
}

const fill = (s: string, vars?: readonly unknown[]) => (vars ? s.replace(/\{(\d+)\}/g, (m, i) => (Number(i) < vars.length ? String(vars[Number(i)]) : m)) : s);

/** Übersetzt einen deutschen Oberflächentext (Platzhalter {0}, {1} …). */
export function t(de: string, vars?: readonly unknown[]): string {
  if (lang === 'de') return fill(de, vars);
  const hit = catalogs[lang][de];
  return fill(hit === undefined || hit === '' ? de : hit, vars);
}

/** Gebietsschema für Datum und Zahlen */
export const locale = () => (lang === 'de' ? 'de-DE' : 'en-GB');

/** Zahl mit fester Zahl von Nachkommastellen in der Schreibweise der Sprache („0,49“ / “0.49”), ohne Tausendertrennung */
export const decimal = (v: number, digits: number) =>
  v.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });

/** Einzahl/Mehrzahl: `tn('{0} Code angelegt', '{0} Codes angelegt', n)` – n ist zugleich {0}. */
export function tn(one: string, other: string, n: number, more: readonly unknown[] = []): string {
  return t(n === 1 ? one : other, [n, ...more]);
}
