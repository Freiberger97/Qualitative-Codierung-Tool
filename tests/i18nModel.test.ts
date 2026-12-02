import { _setLangForTests } from '../src/i18n';
import { kappaLabel } from '../src/model/agreement';
import { coderName, UNASSIGNED } from '../src/model/coders';
import { mergeCodes } from '../src/model/projectOps';
import { createSampleProject } from '../src/model/sample';

describe('Texte aus dem Datenmodell folgen der Sprache der Oberfläche', () => {
  afterEach(() => _setLangForTests('de'));
  it('Englisch: Kappa-Einordnung, Personennamen, Hinweise beim Zusammenführen', () => {
    _setLangForTests('en');
    expect(kappaLabel(0.5)).toBe('moderate');
    expect(kappaLabel(0.9)).toBe('almost perfect');
    const p = createSampleProject();
    expect(coderName(p, UNASSIGNED)).toBe('unassigned');
    expect(coderName(p, 'gibt-es-nicht')).toBe('Unknown');
    const id = Object.keys(p.codes)[0];
    expect(mergeCodes(p, id, id)).toEqual({ ok: false, reason: 'A code cannot be merged with itself.' });
  });
  it('Deutsch bleibt Deutsch', () => {
    expect(kappaLabel(0.5)).toBe('mittelmäßig');
  });
});
