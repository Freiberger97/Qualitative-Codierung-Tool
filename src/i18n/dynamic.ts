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
  // Spaltenköpfe des Intercoder-Exports
  t('Nr'),
  t('Segmente A übereinst.'),
  t('Segmente A'),
  t('Segmente B übereinst.'),
  t('Segmente B'),
  t('Segmente %'),
  t('Absätze %'),
  t('Absätze Kappa'),
  t('Dokumente %'),
  t('Dokumente Kappa'),
  // Bezeichnungen in Dateinamen (exportName)
  t('Codierleitfaden'),
  t('Logbuch'),
  t('Worthäufigkeiten'),
  t('Code-Überschneidungen'),
  t('Intercoder'),
  t('Themenmatrix'),
  t('Codesystem'),
  t('Memos'),
  t('Code-Matrix'),
  t('Zuordnungsliste'),
  t('Dokumentvariablen'),
];
