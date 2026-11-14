import { t } from './index';

/**
 * Texte, die als Daten gespeichert und erst bei der Anzeige übersetzt werden
 * (Logbuch-Kategorien, Arten von Anonymisierungs-Vorschlägen, Vergleiche in
 * Abfragen). Hier aufgeführt, damit die Katalogprüfung (scripts/i18n-missing.mjs)
 * sie kennt; die Funktion wird nicht aufgerufen.
 */
export const dynamicKeys = () => [
  t('Methode'),
  t('Kategoriensystem'),
  t('Material'),
  t('Team & Absprachen'),
  t('Reflexion'),
  t('Sonstiges'),
  t('Person'),
  t('E-Mail'),
  t('Telefon'),
  t('Internetadresse'),
  t('Adresse'),
  t('Ort'),
  t('enthält'),
];
