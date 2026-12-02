import type { ID } from '../../model/types';

/**
 * CSS-Klasse einer Codierung im Text („s-<ID>“). IDs stammen auch aus fremden Dateien (REFI-QDA,
 * gemeinsamer Ordner); ein Zeichen wie „}“ würde sonst in die erzeugte Hervorhebungsregel
 * ausbrechen (CSS-Injektion). Alles außer Buchstaben, Ziffern und „-“ wird als „_<hex>_“
 * geschrieben – UUIDs bleiben unverändert.
 */
export function segClass(id: ID): string {
  return `s-${id.replace(/[^A-Za-z0-9-]/g, (ch) => `_${ch.codePointAt(0)!.toString(16)}_`)}`;
}

/** Umkehrung von segClass; null, wenn die Klasse keine Codierung bezeichnet */
export function segIdOfClass(cls: string): ID | null {
  if (!cls.startsWith('s-')) return null;
  return cls.slice(2).replace(/_([0-9a-f]+)_/g, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)));
}
