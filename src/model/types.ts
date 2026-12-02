/**
 * Kern-Datenmodell. Alle Textpositionen sind UTF-16-Indizes in `QDocument.text`
 * (halboffenes Intervall [start, end)). Bei REFI-QDA-Export werden sie in
 * Unicode-Codepoints umgerechnet.
 */

export type ID = string;

export interface Code {
  id: ID;
  name: string;
  parentId: ID | null;
  /** Position unter Geschwistern (0..n-1). */
  order: number;
  color: string;
  /** Definition / Beschreibung der Kategorie (Codierleitfaden). */
  description: string;
  /** Ankerbeispiele – prototypische Textstellen. */
  anchorExamples: string;
  /** Kodierregeln / Abgrenzung zu anderen Kategorien. */
  codingRules: string;
  memo: string;
  /** Kürzel für schnelles Codieren per Tastatur (1-9) */
  shortcut?: string;
  /** Codierende Person, die den Code angelegt hat */
  createdBy?: ID;
  createdAt: string;
  updatedAt: string;
  /** Änderungszeitpunkt je Feld (siehe model/fieldTimes.ts) */
  fieldTimes?: Record<string, string>;
}

export interface DocumentGroup {
  id: ID;
  name: string;
  order: number;
  updatedAt?: string;
  fieldTimes?: Record<string, string>;
}

export interface QDocument {
  id: ID;
  name: string;
  text: string;
  groupId: ID | null;
  order: number;
  memo: string;
  /** Dokumentvariablen / Fallmerkmale (z. B. Alter, Geschlecht). */
  variables: Record<string, string>;
  /** Verknüpfte Audio-/Videodatei (die Datei selbst liegt nur im Browser des jeweiligen Geräts). */
  media?: MediaRef;
  /** Original-PDF für die Ansicht im Originallayout (die Datei selbst liegt nur im Browser) */
  original?: OriginalRef;
  createdAt: string;
  updatedAt: string;
  fieldTimes?: Record<string, string>;
}

/** „Von dieser Person fertig codiert“ – je Dokument und Person ein Eintrag */
export interface DocProgress {
  id: string;
  documentId: ID;
  coderId: ID;
  done: true;
  updatedAt: string;
}

export interface OriginalRef {
  kind: 'pdf';
  name: string;
  size: number;
  pages?: number;
}

export interface MediaRef {
  name: string;
  type: string;
  size: number;
  kind: 'audio' | 'video';
}

export interface Segment {
  id: ID;
  documentId: ID;
  codeId: ID;
  start: number;
  end: number;
  comment: string;
  /** Codierende Person (fehlt bei älteren bzw. importierten Codierungen) */
  coderId?: ID;
  /** Gewicht 0–100, z. B. Relevanz oder Typikalität der Stelle (fehlt = ungewichtet) */
  weight?: number;
  /** Zusammenfassende Inhaltsanalyse (Mayring): Paraphrase → Generalisierung → Reduktion */
  paraphrase?: string;
  generalization?: string;
  reduction?: string;
  createdAt: string;
  /** letzte Änderung (entscheidet, wenn zwei Personen dieselbe Codierung ändern); fehlt bei älteren Codierungen */
  updatedAt?: string;
  fieldTimes?: Record<string, string>;
}

/**
 * Thematische Zusammenfassung eines Falls (Dokuments) zu einer Kategorie –
 * die Zellen der Themenmatrix nach Kuckartz. `codeId: null` steht für die
 * fallbezogene Gesamtzusammenfassung.
 */
export interface CaseSummary {
  /** `${documentId}|${codeId ?? '*'}` */
  id: string;
  documentId: ID;
  codeId: ID | null;
  text: string;
  updatedAt: string;
  fieldTimes?: Record<string, string>;
}

/** Person, die codiert (für Zuordnung und Intercoder-Übereinstimmung). */
export interface Coder {
  id: ID;
  name: string;
  color: string;
}

export interface Project {
  schemaVersion: number;
  id: ID;
  name: string;
  /** Projektmemo / Forschungsfrage */
  memo: string;
  author: string;
  createdAt: string;
  updatedAt: string;
  codes: Record<ID, Code>;
  documents: Record<ID, QDocument>;
  documentGroups: Record<ID, DocumentGroup>;
  segments: Record<ID, Segment>;
  /** Namen der Dokumentvariablen in Reihenfolge */
  variableNames: string[];
  /** Codierende Personen */
  coders: Record<ID, Coder>;
  /** Fallzusammenfassungen (Themenmatrix) */
  summaries: Record<string, CaseSummary>;
  /** Codierfortschritt: wer hat welches Dokument als fertig codiert markiert */
  progress?: Record<string, DocProgress>;
  /** Projektlogbuch: datierte Einträge zu Methodenentscheidungen */
  logbook: Record<ID, LogEntry>;
  /** Änderungsverlauf (wer hat wann was geändert), begrenzt auf die letzten Einträge */
  changelog: Record<ID, ChangeEntry>;
  /** Verschlüsselung der Dateien außerhalb des Browsers (gemeinsamer Ordner, Drive, Sicherungsdatei, Export) */
  encryption?: ProjectEncryption;
  /**
   * Nachweis, dass die Verschlüsselung absichtlich ausgeschaltet wurde (von jemandem mit dem Passwort).
   * Ohne ihn übernimmt niemand „unverschlüsselt“ aus einer Datei von außen.
   */
  encryptionOff?: { keyId: string; at: string; proof: string };
  /** Löschmarken: Kürzel der Sammlung + ID → Zeitpunkt (ms); siehe model/tombstones.ts */
  deleted?: Record<string, number>;
  /** Rolle von Sprecherkennungen (überschreibt die Erkennung, z. B. „I“ = Interviewer) */
  speakerRoles?: Record<string, 'interviewer' | 'respondent'>;
  /** Abstraktionsniveau der Generalisierung (zusammenfassende Inhaltsanalyse) */
  abstractionLevel?: string;
  /** Gesperrtes Kategoriensystem (nur die sperrende Person darf Codes ändern) */
  codebookLock?: { by: ID; byName: string; since: string };
}

export const LOG_CATEGORIES = ['Methode', 'Kategoriensystem', 'Material', 'Team & Absprachen', 'Reflexion', 'Sonstiges'] as const;
export type LogCategory = (typeof LOG_CATEGORIES)[number];

/** Eintrag im Projektlogbuch */
export interface LogEntry {
  id: ID;
  /** Datum der Entscheidung (JJJJ-MM-TT) */
  date: string;
  category: LogCategory;
  text: string;
  /** codierende Person, die den Eintrag angelegt hat */
  authorId?: ID;
  createdAt: string;
  updatedAt: string;
  fieldTimes?: Record<string, string>;
}

/** Eintrag im Änderungsverlauf */
export interface ChangeEntry {
  id: ID;
  /** Zeitpunkt der (letzten zusammengefassten) Änderung */
  at: string;
  /** Person (Codierende) */
  by: ID;
  /** Beschreibung wie im Rückgängig-Menü, z. B. „„Isolation“ verschoben“ */
  label: string;
  /** Anzahl zusammengefasster gleichartiger Änderungen */
  count: number;
}

/** Parameter der Schlüsselableitung aus dem Passwort */
export interface KdfParams {
  name: 'PBKDF2';
  hash: 'SHA-256';
  iterations: number;
  /** Base64 */
  salt: string;
}

/** Verschlüsselungseinstellung des Projekts (wird mit synchronisiert, enthält kein Geheimnis). */
export interface ProjectEncryption {
  kdf: KdfParams;
  /** Kennung des aus dem Passwort abgeleiteten Schlüssels */
  keyId: string;
  /** Zeitpunkt des Einschaltens bzw. der letzten Passwortänderung */
  since: string;
}

export const SCHEMA_VERSION = 2;

export interface ProjectMeta {
  id: ID;
  name: string;
  updatedAt: string;
  documentCount: number;
  codeCount: number;
  segmentCount: number;
}
