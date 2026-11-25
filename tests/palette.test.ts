import { describe, it, expect } from 'vitest';
import { fold, matchScore, searchPalette, type PaletteEntry } from '../src/model/palette';

const e = (label: string, rank = 0, hint?: string): PaletteEntry<string> => ({ label, rank, hint, data: label });

describe('Schnellzugriff: Suche', () => {
  it('ignoriert Groß-/Kleinschreibung, Umlaute und ß', () => {
    expect(fold('Überstraße')).toBe('uberstrasse');
    expect(matchScore('uber', 'Überschneidungen')).not.toBeNull();
    expect(matchScore('strasse', 'Hauptstraße 5')).not.toBeNull();
    expect(matchScore('xyz', 'Arbeit')).toBeNull();
  });

  it('verlangt alle Wörter und ordnet Anfangstreffer vor Treffern mitten im Wort', () => {
    const entries = [e('Homeoffice-Belastungen'), e('Belastungen'), e('Entlastung'), e('Interview B')];
    expect(searchPalette(entries, 'bel').map((x) => x.label)).toEqual(['Belastungen', 'Homeoffice-Belastungen']);
    expect(searchPalette(entries, 'last').map((x) => x.label)).toEqual(['Entlastung', 'Belastungen', 'Homeoffice-Belastungen']);
    expect(searchPalette(entries, 'home bel').map((x) => x.label)).toEqual(['Homeoffice-Belastungen']);
  });

  it('durchsucht den Zusatz (z. B. Codepfad), wertet ihn aber niedriger', () => {
    const entries = [e('Isolation', 2, 'Belastungen › psychisch'), e('Belastungen', 2)];
    expect(searchPalette(entries, 'belast').map((x) => x.label)).toEqual(['Belastungen', 'Isolation']);
  });

  it('ordnet bei gleicher Güte nach Gruppe und zeigt ohne Eingabe die ersten Einträge', () => {
    const entries = [e('Segmente exportieren', 3), e('Segmente', 0)];
    expect(searchPalette(entries, 'seg').map((x) => x.label)).toEqual(['Segmente', 'Segmente exportieren']);
    expect(searchPalette(entries, '', 1)).toHaveLength(1);
  });
});
