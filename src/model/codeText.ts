import type { Code } from './types';

/**
 * Zusammenfassung von Definition, Ankerbeispielen und Kodierregeln in einem
 * Beschreibungsfeld – für Formate ohne eigene Felder (REFI-QDA, Taguette).
 */
export function composeCodeDescription(c: Pick<Code, 'description' | 'anchorExamples' | 'codingRules'>): string {
  const parts: string[] = [];
  if (c.description.trim()) parts.push(c.description.trim());
  if (c.anchorExamples.trim()) parts.push(`Ankerbeispiel(e):\n${c.anchorExamples.trim()}`);
  if (c.codingRules.trim()) parts.push(`Kodierregeln:\n${c.codingRules.trim()}`);
  return parts.join('\n\n');
}

const ANCHOR = 'Ankerbeispiel(e):\n';
const RULES = 'Kodierregeln:\n';

/** Zerlegt eine zusammengefasste Beschreibung wieder in ihre Felder. */
export function splitCodeDescription(desc: string): Pick<Code, 'description' | 'anchorExamples' | 'codingRules'> {
  const anchorIdx = desc.indexOf(ANCHOR);
  const rulesIdx = desc.indexOf(RULES);
  if (anchorIdx < 0 && rulesIdx < 0) return { description: desc.trim(), anchorExamples: '', codingRules: '' };
  const cut = [anchorIdx, rulesIdx].filter((i) => i >= 0);
  const descEnd = Math.min(...cut);
  const anchor = anchorIdx >= 0 ? desc.slice(anchorIdx + ANCHOR.length, rulesIdx > anchorIdx ? rulesIdx : undefined).trim() : '';
  const rules = rulesIdx >= 0 ? desc.slice(rulesIdx + RULES.length, anchorIdx > rulesIdx ? anchorIdx : undefined).trim() : '';
  return { description: desc.slice(0, descEnd).trim(), anchorExamples: anchor, codingRules: rules };
}
