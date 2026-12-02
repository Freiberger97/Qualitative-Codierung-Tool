// KI-Antworten → Segmente/Codes.
// 1) locateQuote findet die Stelle auch nach Zeichen, deren Kleinschreibung länger ist
//    (z. B. „İ“ in türkischen Namen: „İlknur“, „İzmir“).
// 2) resolveCodeRefs rät bei gleichnamigen Subcodes („negativ“ unter mehreren Hauptkategorien) nicht.
import { locateQuote, resolveAutocode, chunkDocument, resolveCodeRefs } from '../src/ai/tasks';
import { addCode, addDocument, createEmptyProject } from '../src/model/projectOps';
import { getPath } from '../src/model/codeTree';

describe('KI-Zitat wird an der richtigen Stelle codiert', () => {
  it('tolerante Suche (andere Groß-/Kleinschreibung) nach „İ“ im Text – Zitat am Absatzende', () => {
    const text = 'B: Meine Schwester İlknur wohnt in İzmir. Ich habe oft Heimweh gehabt.';
    const quote = 'ich habe oft heimweh gehabt'; // Modell kopiert nicht exakt (Kleinschreibung)
    const r = locateQuote(text, 0, text.length, quote);
    expect(r).not.toBeNull();
    expect(text.slice(r![0], r![1])).toBe('Ich habe oft Heimweh gehabt');
  });

  it('tolerante Suche nach „İ“ – Zitat mitten im Absatz wird nicht verschoben', () => {
    const text = 'B: İlknur sagt, ich habe Heimweh. Das ist der Rest des Absatzes.';
    const r = locateQuote(text, 0, text.length, 'Ich habe Heimweh')!;
    expect(text.slice(r[0], r[1])).toBe('ich habe Heimweh');
  });

  it('resolveAutocode liefert für dieses Zitat genau die Textstelle', () => {
    const p = createEmptyProject('P');
    const d = addDocument(p, 'Interview', 'B: Meine Schwester İlknur wohnt in İzmir. Ich habe oft Heimweh gehabt.');
    const [chunk] = chunkDocument(p, d, false);
    const [seg] = resolveAutocode(d, chunk, { matches: [{ paragraph: 1, quote: 'ich habe oft heimweh gehabt', reason: 'x' }] });
    expect(seg).toBeTruthy();
    expect(d.text.slice(seg.start, seg.end)).toBe('Ich habe oft Heimweh gehabt');
  });
});

describe('KI-Codevorschlag mit mehrdeutigem Namen', () => {
  function project() {
    const p = createEmptyProject('P');
    const fam = addCode(p, { name: 'Familie', parentId: null });
    addCode(p, { name: 'negativ', parentId: fam.id });
    const arb = addCode(p, { name: 'Arbeit', parentId: null });
    addCode(p, { name: 'negativ', parentId: arb.id });
    return p;
  }

  it('leicht abweichender Pfad landet nicht beim gleichnamigen Code einer anderen Kategorie', () => {
    const p = project();
    const [id] = resolveCodeRefs(p, ['Arbeitsbedingungen > negativ']);
    if (id) expect(getPath(p.codes, id, ' > ')).toBe('Arbeit > negativ');
  });

  it('nur der mehrdeutige Name: kein willkürlicher Treffer', () => {
    const p = project();
    const [id] = resolveCodeRefs(p, ['negativ']);
    expect(id).toBeNull();
  });

  it('eindeutige Namen und Pfadenden werden weiterhin zugeordnet', () => {
    const p = project();
    const fam = Object.values(p.codes).find((c) => c.name === 'Familie')!;
    const sub = addCode(p, { name: 'Pflege der Eltern', parentId: fam.id });
    const [a, b, c, d] = resolveCodeRefs(p, ['Familie > negativ', 'pflege der eltern', '– Arbeit › negativ', 'Gibt es nicht']);
    expect(getPath(p.codes, a!, ' > ')).toBe('Familie > negativ');
    expect(b).toBe(sub.id);
    expect(getPath(p.codes, c!, ' > ')).toBe('Arbeit > negativ');
    expect(d).toBeNull();
  });
});

describe('KI-Vorschlag mit nicht gefundenem Zitat', () => {
  it('wird als ganzer Absatz vorgeschlagen und als solcher gekennzeichnet', () => {
    const p = createEmptyProject('P');
    const d = addDocument(p, 'Interview', 'B: Ich arbeite gern zu Hause.\nB: Aber manchmal fehlt mir das Team.');
    const [chunk] = chunkDocument(p, d, false);
    const res = resolveAutocode(d, chunk, {
      matches: [
        { paragraph: 1, quote: 'arbeite gern', reason: 'a' },
        { paragraph: 2, quote: 'das steht nirgends', reason: 'b' },
      ],
    });
    expect(res[0].quoteNotFound).toBeUndefined();
    expect(res[1].quoteNotFound).toBe(true);
    expect(d.text.slice(res[1].start, res[1].end)).toBe('Aber manchmal fehlt mir das Team.');
  });
});
