import type { Coder, ID, Project } from './types';
import { t } from '../i18n';

/** Farben zur Unterscheidung der codierenden Personen (bewusst anders als die Codefarben). */
export const CODER_COLORS = ['#3d5a80', '#d1495b', '#2a9d8f', '#9c6644', '#6d597a', '#c9a227', '#457b9d', '#b5838d'];

export const UNASSIGNED = '__unassigned__';

export function nextCoderColor(project: Project): string {
  const used = new Set(Object.values(project.coders ?? {}).map((c) => c.color));
  return CODER_COLORS.find((c) => !used.has(c)) ?? CODER_COLORS[Object.keys(project.coders ?? {}).length % CODER_COLORS.length];
}

/**
 * Stellt sicher, dass die Person im Projekt eingetragen ist (und ihr Name aktuell).
 * Mutiert das Projekt (Immer-Draft-tauglich).
 */
export function ensureCoder(project: Project, who: { id: ID; name: string }): Coder {
  project.coders ??= {};
  const existing = project.coders[who.id];
  const name = who.name.trim();
  if (existing) {
    if (name && existing.name !== name) existing.name = name;
    return existing;
  }
  const c: Coder = { id: who.id, name: name || t('Ohne Namen'), color: nextCoderColor(project) };
  project.coders[who.id] = c;
  return c;
}

export function coderName(project: Project, id: ID | undefined, me?: { id: ID; name: string }): string {
  if (!id || id === UNASSIGNED) return t('ohne Zuordnung');
  if (project.coders?.[id]?.name) return project.coders[id].name;
  if (me && me.id === id) return me.name || t('Sie');
  return t('Unbekannt');
}

export function initials(name: string): string {
  const parts = name
    .replace(/\([^)]*\)/g, ' ') // Zusätze wie „(Zweitcodierung)“ ignorieren
    .trim()
    .split(/[\s\-_.]+/)
    .map((p) => p.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Segment-Kennung für Filter: Person oder UNASSIGNED */
export function segmentCoderKey(s: { coderId?: ID }): ID {
  return s.coderId ?? UNASSIGNED;
}
