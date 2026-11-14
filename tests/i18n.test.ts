import { t, _setLangForTests } from '../src/i18n';
import en from '../src/i18n/en.json';

describe('Übersetzung', () => {
  afterEach(() => _setLangForTests('de'));

  it('Deutsch: Schlüssel mit Platzhaltern', () => {
    _setLangForTests('de');
    expect(t('{0} Codes ausgewählt', [3])).toBe('3 Codes ausgewählt');
  });

  it('Englisch: Katalog, Rückfall auf Deutsch bei fehlender Übersetzung', () => {
    _setLangForTests('en');
    expect(t('gibt es nicht im Katalog')).toBe('gibt es nicht im Katalog');
    const [key, value] = Object.entries(en as Record<string, string>).find(([k]) => k.includes('{0}')) ?? ['{0}', '{0}'];
    expect(t(key, ['X'])).toBe(value.replace('{0}', 'X'));
  });

  it('Katalog: Platzhalter stimmen mit dem deutschen Text überein', () => {
    const ph = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort().join(',');
    const bad = Object.entries(en as Record<string, string>).filter(([k, v]) => v && ph(k) !== ph(v));
    expect(bad).toEqual([]);
  });
});

describe('Vollständigkeit des englischen Katalogs', () => {
  it('jeder Oberflächentext mit t() hat eine Übersetzung', async () => {
    const { execFileSync } = await import('node:child_process');
    const out = execFileSync('node', ['scripts/i18n-missing.mjs'], { encoding: 'utf8' });
    expect(out).toMatch(/fehlend 0\b/);
  });
});
