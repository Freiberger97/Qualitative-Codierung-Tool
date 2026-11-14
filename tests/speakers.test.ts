import { documentSpeakers, interviewerTester, isInterviewer, listSpeakers, speakerRanges } from '../src/model/speakers';
import { addDocument, createEmptyProject } from '../src/model/projectOps';

const TEXT = [
  'Interview 7 – Pflegekraft',
  'I: Wie sieht Ihr Tag aus?',
  'B: Früh aufstehen, dann Übergabe.',
  'Danach die Runde auf Station.',
  'Fazit: anstrengend',
  '#00:02:13-4# I: Und abends?',
  'B: Erschöpft. #00:02:20-1#',
].join('\n');

function setup() {
  const p = createEmptyProject('S');
  const d = addDocument(p, 'Int 7', TEXT);
  return { p, d };
}

describe('Sprecher', () => {
  it('erkennt Kennungen, auch nach Zeitmarken; Folgeabsätze gehören zum Beitrag', () => {
    const { d } = setup();
    expect(documentSpeakers(d).map((s) => s.speaker)).toEqual([null, 'I', 'B', 'B', 'B', 'I', 'B']);
    const fazit = documentSpeakers(d)[4];
    expect(fazit.contentStart).toBe(fazit.paragraph.start); // „Fazit:“ ist keine Sprecherkennung
    expect(TEXT.slice(documentSpeakers(d)[5].contentStart, documentSpeakers(d)[5].paragraph.end)).toBe('Und abends?');
  });

  it('Rollen: Standard und Überschreibung', () => {
    const { p } = setup();
    expect(isInterviewer(p, 'I')).toBe(true);
    expect(isInterviewer(p, 'B')).toBe(false);
    p.speakerRoles = { B: 'interviewer' };
    expect(isInterviewer(p, 'B')).toBe(true);
  });

  it('Statistik, Bereiche zum Autocodieren und Filter für die Suche', () => {
    const { p, d } = setup();
    const list = listSpeakers(p);
    expect(list.map((s) => [s.label, s.contributions, s.interviewer])).toEqual([
      ['B', 2, false],
      ['I', 2, true],
    ]);
    const ranges = speakerRanges(p, 'B');
    expect(ranges.map((r) => TEXT.slice(r.start, r.end))).toEqual([
      'Früh aufstehen, dann Übergabe.',
      'Danach die Runde auf Station.',
      'Fazit: anstrengend',
      'Erschöpft. #00:02:20-1#',
    ]);
    const isI = interviewerTester(p, d);
    expect(isI(TEXT.indexOf('Tag'))).toBe(true);
    expect(isI(TEXT.indexOf('Übergabe'))).toBe(false);
    expect(isI(0)).toBe(false);
  });
});
