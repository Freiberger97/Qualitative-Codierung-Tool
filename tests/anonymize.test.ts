import { anonymizeProject, countHits, findHits, mapPosition, mappingCsv, parseMappingCsv, suggestReplacements, type Replacement } from '../src/model/anonymize';
import { addCode, addDocument, createEmptyProject } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import { setSummary } from '../src/model/summaries';

function project(text: string) {
  const p = createEmptyProject('T');
  const code = addCode(p, { name: 'Führung' }).id;
  const doc = addDocument(p, 'Interview Müller', text).id;
  return { p, code, doc };
}

describe('Anonymisierung', () => {
  const text = 'Frau Müller sagt: Herr Schmidt ruft an. Müllers Kollege Schmidt-Weber wohnt in 04109 Leipzig.\nMail: a.mueller@example.org';

  it('findet nur ganze Wörter und überlappungsfrei', () => {
    const rules: Replacement[] = [
      { find: 'Müller', replace: '[Person A]' },
      { find: 'Schmidt', replace: '[Person B]' },
      { find: 'Herr Schmidt', replace: '[Herr B]' },
    ];
    const hits = findHits(text, rules);
    expect(hits.map((h) => text.slice(h.start, h.end))).toEqual(['Müller', 'Herr Schmidt', 'Schmidt']);
    // „Müllers“ und „Schmidt-Weber“: ganzes Wort → Müllers nicht, Schmidt in Schmidt-Weber schon (Bindestrich trennt)
  });

  it('verschiebt Codierungen genau und schließt Pseudonyme am Rand ein', () => {
    const { p, code, doc } = project(text);
    const seg = (s: string) => {
      const at = text.indexOf(s);
      return addSegment(p.segments, doc, code, at, at + s.length)!;
    };
    const a = seg('Herr Schmidt ruft an.');
    const b = seg('wohnt in 04109 Leipzig.');
    const c = seg('Müller sagt'); // beginnt mit einer Ersetzung
    setSummary(p, doc, code, 'Frau Müller betont Vertrauen');
    p.segments[a].comment = 'Schmidt ist der Chef';
    const rules: Replacement[] = [
      { find: 'Müller', replace: '[Person A]' },
      { find: 'Schmidt', replace: '[Person B]' },
      { find: '04109 Leipzig', replace: '[Ort]' },
    ];
    expect(countHits(p, rules).counts).toEqual([1, 2, 1]);
    const r = anonymizeProject(p, rules, { includeNotes: true });
    expect(r.counts).toEqual([3, 3, 1]); // Müller: Text, Dokumentname, Zusammenfassung; Schmidt: 2× Text, Kommentar
    const t = p.documents[doc].text;
    expect(t).toBe('Frau [Person A] sagt: Herr [Person B] ruft an. Müllers Kollege [Person B]-Weber wohnt in [Ort].\nMail: a.mueller@example.org');
    expect(t.slice(p.segments[a].start, p.segments[a].end)).toBe('Herr [Person B] ruft an.');
    expect(t.slice(p.segments[b].start, p.segments[b].end)).toBe('wohnt in [Ort].');
    expect(t.slice(p.segments[c].start, p.segments[c].end)).toBe('[Person A] sagt');
    expect(p.documents[doc].name).toBe('Interview [Person A]');
    expect(p.segments[a].comment).toBe('[Person B] ist der Chef');
    expect(Object.values(p.summaries)[0].text).toBe('Frau [Person A] betont Vertrauen');
  });

  it('Position innerhalb einer ersetzten Stelle', () => {
    const hits = [{ start: 5, end: 11, replace: '[X]', rule: 0 }];
    expect(mapPosition(3, hits, false)).toBe(3);
    expect(mapPosition(8, hits, false)).toBe(5);
    expect(mapPosition(8, hits, true)).toBe(8);
    expect(mapPosition(11, hits, true)).toBe(8);
    expect(mapPosition(20, hits, false)).toBe(17);
  });

  it('schlägt typische personenbezogene Angaben vor', () => {
    const { p } = project(text + '\nTel. 0341 1234567, www.firma-mueller.de, Hauptstraße 12');
    const s = suggestReplacements(p);
    const byKind = (k: string) => s.filter((x) => x.kind === k).map((x) => x.text);
    expect(byKind('Person')).toEqual(expect.arrayContaining(['Müller', 'Schmidt']));
    expect(byKind('E-Mail')).toEqual(['a.mueller@example.org']);
    expect(byKind('Ort')).toEqual(['04109 Leipzig']);
    expect(byKind('Telefon')).toEqual(['0341 1234567']);
    expect(byKind('Internetadresse')).toEqual(['www.firma-mueller.de']);
    expect(byKind('Adresse')).toEqual(['Hauptstraße 12']);
    expect(s.find((x) => x.text === 'Müller')!.replace).toMatch(/^\[Person [A-Z]\]$/);
    // bereits erfasste Angaben werden nicht erneut vorgeschlagen
    expect(suggestReplacements(p, [{ find: 'müller', replace: 'x' }]).some((x) => x.text === 'Müller')).toBe(false);
  });

  it('Zuordnungsliste als CSV', () => {
    const csv = mappingCsv([{ find: 'Müller; Anna', replace: '[Person A]' }], [3]);
    expect(csv).toContain('"Müller; Anna";[Person A];3');
    expect(parseMappingCsv(csv)).toEqual([{ find: 'Müller; Anna', replace: '[Person A]', regex: false }]);
    expect(parseMappingCsv('Schmidt,[Person B]\nLeipzig\t[Ort]')).toEqual([
      { find: 'Schmidt', replace: '[Person B]', regex: false },
      { find: 'Leipzig', replace: '[Ort]', regex: false },
    ]);
  });
});
