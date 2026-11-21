import { describe, it, expect } from 'vitest';
import {
  findTimeMarks,
  timeAt,
  segmentTimeRange,
  offsetAtTime,
  formatF4,
  formatClock,
  maskTimeMarks,
  parseSubtitles,
  cuesToTranscript,
  looksLikeSubtitles,
  mediaKindOf,
  readableRange,
  maskedText,
} from '../src/model/timecodes';
import { wordCount } from '../src/model/stats';
import { documentSpeakers } from '../src/model/speakers';
import type { QDocument } from '../src/model/types';

describe('Zeitmarken', () => {
  it('erkennt f4-, Klammer- und Zeilenanfangsformate', () => {
    const text = 'I: Wie geht es? #00:00:05-3#\nB: Gut. [00:01:02] Weiter (01:10.5)\n00:02:00 Neuer Abschnitt um 10:30 Uhr';
    const marks = findTimeMarks(text);
    expect(marks.map((m) => m.t)).toEqual([5.3, 62, 70.5, 120]);
    expect(text.slice(marks[0].start, marks[0].end)).toBe('#00:00:05-3#');
    expect(text.slice(marks[3].start, marks[3].end)).toBe('00:02:00');
  });

  it('hält Uhrzeiten in gewöhnlichem Text nicht für Zeitmarken', () => {
    expect(findTimeMarks('Wir trafen uns (12:30) am Bahnhof. Die Sitzung dauerte bis [14:05].')).toEqual([]);
    expect(findTimeMarks('10:30:00 Uhr begann die Beobachtung im Büro.')).toEqual([]);
    // drei Uhrzeiten durcheinander: kein Transkript
    expect(findTimeMarks('(17:00) Abend\n(09:00) Morgen\n(12:30) Mittag\n(08:15) früh')).toEqual([]);
    // f4-Marken gelten immer, auch einzeln
    expect(findTimeMarks('B: Ja. #00:00:05-0#').map((m) => m.t)).toEqual([5]);
    // aufsteigende Klammermarken wie bei noScribe
    expect(findTimeMarks('[00:00:01] I: Frage\n[00:00:04] B: Antwort\n[00:00:09] I: Danke').map((m) => m.t)).toEqual([1, 4, 9]);
  });

  it('ignoriert ungültige Zeiten', () => {
    expect(findTimeMarks('#00:75:00-0# [12:99]')).toEqual([]);
  });

  it('ordnet Textstellen Zeiten zu (f4: Marke am Absatzende)', () => {
    const text = 'I: Frage eins #00:00:04-0#\nB: Antwort eins #00:00:10-5#\nI: Frage zwei #00:00:15-0#';
    const marks = findTimeMarks(text);
    const p2 = text.indexOf('B:');
    expect(timeAt(marks, 0)).toBe(0);
    expect(timeAt(marks, p2)).toBe(4);
    const segEnd = text.indexOf(' #00:00:10');
    expect(segmentTimeRange(marks, p2, segEnd)).toEqual({ from: 4, to: 10.5 });
    // ganzer Absatz einschließlich Marke
    expect(segmentTimeRange(marks, p2, segEnd + ' #00:00:10-5#'.length)).toEqual({ from: 4, to: 10.5 });
    // über zwei Absätze
    expect(segmentTimeRange(marks, p2, text.length - 1)).toEqual({ from: 4, to: 15 });
    // nach der letzten Marke offen
    expect(segmentTimeRange(marks, text.length - 1, text.length)).toEqual({ from: 15, to: null });
  });

  it('findet zur Abspielzeit die Textstelle', () => {
    const text = 'Eins #00:00:04-0#\nZwei #00:00:10-0#\nDrei';
    const marks = findTimeMarks(text);
    expect(offsetAtTime(marks, 2)).toBeNull();
    expect(offsetAtTime(marks, 5)).toBe(marks[0].end);
    expect(offsetAtTime(marks, 10)).toBe(marks[1].end);
  });

  it('formatiert Zeiten', () => {
    expect(formatF4(83.44)).toBe('#00:01:23-4#');
    expect(formatF4(3723.96)).toBe('#01:02:04-0#');
    expect(formatClock(83.9)).toBe('1:23');
    expect(formatClock(3723)).toBe('1:02:03');
  });

  it('blendet Zeitmarken für Zählungen aus, ohne Positionen zu verschieben', () => {
    const text = 'Hallo #00:00:01-0# Welt';
    const masked = maskTimeMarks(text);
    expect(masked.length).toBe(text.length);
    expect(masked.replace(/\s+/g, ' ')).toBe('Hallo Welt');
  });

  it('zeigt Zeitmarken in Zitaten und Exporten lesbar an oder entfernt sie', () => {
    const text = 'I: Frage #00:00:04-0#\nB: Antwort mit Inhalt. #00:01:12-5#\nI: Nächste';
    const a = text.indexOf('B:');
    const b = text.indexOf('\nI: Nächste');
    expect(readableRange(text, a, b)).toBe('B: Antwort mit Inhalt. [1:12]');
    expect(readableRange(text, a, b, 'strip')).toBe('B: Antwort mit Inhalt.');
    // angeschnittene Marke fällt weg
    expect(readableRange(text, a, b - 4)).toBe('B: Antwort mit Inhalt. ');
    // Wortzählung ohne Zeitmarken, Positionen bleiben erhalten
    expect(wordCount(maskedText(text))).toBe(8); // ohne die beiden Zeitmarken
    expect(maskedText(text).length).toBe(text.length);
  });

  it('Sprechererkennung funktioniert mit Zeitmarken', () => {
    const doc = { text: '#00:00:01-0# I: Frage\nB: Antwort #00:00:05-0#' } as QDocument;
    expect(documentSpeakers(doc).map((s) => s.speaker)).toEqual(['I', 'B']);
  });
});

describe('Untertitel', () => {
  const vtt = `WEBVTT

00:00:01.000 --> 00:00:03.500
<v Anna Müller>Hallo und willkommen.</v>

00:00:03.600 --> 00:00:06.000
<v Anna Müller>Erzählen Sie mal.</v>

00:00:07.250 --> 00:00:12.000
<v Ben>Gern &amp; ausführlich.</v>
`;
  const srt = `1
00:00:01,000 --> 00:00:02,000
SPEAKER_00: Erste Zeile

2
00:00:02,500 --> 00:00:04,000
SPEAKER_01: Zweite Zeile
`;

  it('liest WebVTT mit Sprechern', () => {
    expect(looksLikeSubtitles(vtt)).toBe(true);
    const cues = parseSubtitles(vtt);
    expect(cues).toHaveLength(3);
    expect(cues[0]).toEqual({ start: 1, end: 3.5, speaker: 'Anna Müller', text: 'Hallo und willkommen.' });
    expect(cues[2].text).toBe('Gern & ausführlich.');
  });

  it('liest SRT mit Sprecherpräfix', () => {
    expect(looksLikeSubtitles(srt)).toBe(true);
    const cues = parseSubtitles(srt);
    expect(cues.map((c) => [c.speaker, c.text, c.start])).toEqual([
      ['SPEAKER_00', 'Erste Zeile', 1],
      ['SPEAKER_01', 'Zweite Zeile', 2.5],
    ]);
  });

  it('fasst Beiträge zu Absätzen mit f4-Zeitmarken zusammen', () => {
    const text = cuesToTranscript(parseSubtitles(vtt));
    expect(text).toBe('#00:00:01-0# Anna Müller: Hallo und willkommen. Erzählen Sie mal. #00:00:07-3#\nBen: Gern & ausführlich. #00:00:12-0#');
    const marks = findTimeMarks(text);
    const ben = text.indexOf('Ben:');
    expect(timeAt(marks, ben)).toBe(7.3);
    const twice = `${text}\nAnna Müller: Und weiter? #00:00:20-0#\nBen: Ja. #00:00:22-0#\nSPEAKER_01: x\nSPEAKER_01: y`;
    expect(documentSpeakers({ text: twice } as QDocument).map((s) => s.speaker)).toEqual(['Anna Müller', 'Ben', 'Anna Müller', 'Ben', 'SPEAKER_01', 'SPEAKER_01']);
  });

  it('erkennt Medienarten', () => {
    expect(mediaKindOf('a.mp3', '')).toBe('audio');
    expect(mediaKindOf('a.MOV', '')).toBe('video');
    expect(mediaKindOf('x', 'audio/wav')).toBe('audio');
    expect(mediaKindOf('a.docx', '')).toBeNull();
  });
});
