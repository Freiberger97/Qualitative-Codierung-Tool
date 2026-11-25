/**
 * Schnellzugriff (Befehlspalette): Treffer suchen und ordnen. Reine Logik –
 * die Einträge (Dokumente, Codes, Ansichten, Befehle) liefert die Oberfläche.
 */

export interface PaletteEntry<T = unknown> {
  /** Text, in dem gesucht wird (Name) */
  label: string;
  /** Zusatz (z. B. Pfad des Codes) – wird mit durchsucht, zählt aber weniger */
  hint?: string;
  /** Reihenfolge der Gruppen bei gleicher Güte: kleiner = weiter oben */
  rank: number;
  data: T;
}

/** Kleinschreibung ohne Akzente/Umlautpunkte, ß → ss: „Uber“ findet „Über“ */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

/**
 * Güte eines Treffers; null = passt nicht. Jedes Wort der Eingabe muss
 * vorkommen (in Name oder Zusatz). Besser: am Anfang des Namens, dann am
 * Wortanfang, dann irgendwo im Namen, zuletzt nur im Zusatz.
 */
export function matchScore(query: string, label: string, hint = ''): number | null {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return 0;
  const l = fold(label);
  const h = fold(hint);
  let score = 0;
  for (const tok of tokens) {
    const at = l.indexOf(tok);
    if (at === 0) score += 0;
    else if (at > 0 && /[\s\-_/.,:(„"]/.test(l[at - 1])) score += 1;
    else if (at > 0) score += 2;
    else if (h.includes(tok)) score += 4;
    else return null;
  }
  // kürzere Namen zuerst (genauerer Treffer)
  return score * 1000 + Math.min(999, l.length);
}

export function searchPalette<T>(entries: readonly PaletteEntry<T>[], query: string, limit = 40): PaletteEntry<T>[] {
  if (!query.trim()) return entries.slice(0, limit);
  const hits: { e: PaletteEntry<T>; s: number; i: number }[] = [];
  entries.forEach((e, i) => {
    const s = matchScore(query, e.label, e.hint);
    if (s !== null) hits.push({ e, s, i });
  });
  hits.sort((a, b) => Math.floor(a.s / 1000) - Math.floor(b.s / 1000) || a.e.rank - b.e.rank || a.s - b.s || a.i - b.i);
  return hits.slice(0, limit).map((h) => h.e);
}
