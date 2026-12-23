// Bleibt ein codiertes Wort im Text, muss die Codierung auf diesem Wort bleiben – egal, was daneben passiert.
import { diffHunks, mapPosition } from '../src/model/textDiff';

const moved = (before: string, after: string, word: string) => {
  const hunks = diffHunks(before, after);
  const at = before.indexOf(word);
  return after.slice(mapPosition(hunks, at, false), mapPosition(hunks, at + word.length, true));
};

describe('Codierungen nach Textänderungen', () => {
  it('Wort davor eingefügt und danach gelöscht', () => {
    expect(moved('B: Das war Stress pur für mich.', 'B: Das war echt Stress für mich.', 'Stress')).toBe('Stress');
    expect(moved('Ich arbeite gern zu Hause.', 'Ich arbeite sehr gern Hause.', 'arbeite gern')).toBe('arbeite sehr gern');
  });

  it('alle Kombinationen aus Behalten, Löschen, Ersetzen und Einfügen auf fünf Wörtern', () => {
    const words = ['eins', 'zwei', 'drei', 'vier', 'fünf'];
    let wrong = 0;
    for (let k = 0; k < 4 ** 5; k++) {
      const ops = words.map((_, i) => Math.floor(k / 4 ** i) % 4);
      const after = words.flatMap((w, i) => [[w], [], [`X${i}`], [`N${i}`, w]][ops[i]]).join(' ');
      const before = words.join(' ');
      ops.forEach((op, i) => {
        if ((op === 0 || op === 3) && moved(before, after, words[i]) !== words[i]) wrong++;
      });
    }
    expect(wrong).toBe(0);
  });
});
