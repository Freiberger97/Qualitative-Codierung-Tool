import { wordFrequencies, wordsCsv } from '../src/model/words';
import { addCode, addDocument, createEmptyProject } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';

describe('Worthäufigkeiten', () => {
  const p = createEmptyProject('W');
  const code = addCode(p, { name: 'K' }).id;
  const d1 = addDocument(p, 'A', 'I: Wie ist das Homeoffice?\nB: Das Homeoffice ist ruhig, aber die Kollegen fehlen. Homeoffice!').id;
  const d2 = addDocument(p, 'B', 'B: Kollegen sehe ich selten. 2024 war schwierig.').id;
  addSegment(p.segments, d2, code, 3, 18);

  it('zählt Wörter ohne Stoppwörter und Zahlen, je Dokument', () => {
    const { words, total } = wordFrequencies(p);
    const get = (w: string) => words.find((x) => x.word === w);
    expect(get('homeoffice')).toMatchObject({ count: 3, documents: 1 });
    expect(get('kollegen')).toMatchObject({ count: 2, documents: 2 });
    expect(get('das')).toBeUndefined();
    expect(get('2024')).toBeUndefined();
    expect(words[0].word).toBe('homeoffice');
    expect(total).toBeGreaterThan(5);
  });

  it('ohne Interviewer, nur codierte Stellen, eigene Stoppwörter', () => {
    expect(wordFrequencies(p, { skipInterviewer: true }).words.find((w) => w.word === 'homeoffice')!.count).toBe(2);
    expect(wordFrequencies(p, { codeIds: [code] }).words.map((w) => w.word)).toEqual(['kollegen', 'sehe']);
    expect(wordFrequencies(p, { extraStopwords: ['Homeoffice'] }).words.some((w) => w.word === 'homeoffice')).toBe(false);
    expect(wordFrequencies(p, { stopwords: false }).words.some((w) => w.word === 'das')).toBe(true);
  });

  it('CSV mit Spalten je Dokument', () => {
    const { words } = wordFrequencies(p);
    const csv = wordsCsv(p, words, [d1, d2]);
    expect(csv.split('\r\n')[0]).toBe('﻿Wort;Häufigkeit;Dokumente;A;B');
    expect(csv).toContain('kollegen;2;2;1;1');
  });
});
