/**
 * Zeitmarken in Transkripten.
 *
 * Eine Zeitmarke steht im Text selbst (wie in f4transkript, MAXQDA, noScribe)
 * und bedeutet: „An dieser Stelle ist die Aufnahme bei t Sekunden.“ Erkannt
 * werden
 *   #00:01:23-4#   (f4/f5: Stunden:Minuten:Sekunden-Zehntel)
 *   #00:01:23#
 *   [00:01:23] [01:23] [00:01:23.456] (00:01:23)
 *   00:01:23       (nur am Absatzanfang)
 *
 * Das f4-Format ist eindeutig und gilt immer. Die übrigen Formate sehen aus wie
 * gewöhnliche Uhrzeiten („Treffen um (12:30)“); sie zählen nur, wenn ein Text
 * mindestens drei davon enthält und sie überwiegend aufsteigen – so wie in
 * einem Transkript.
 * QualiCode selbst schreibt das f4-Format ans Absatzende – das lesen auch
 * f4analyse und MAXQDA als Zeitmarke.
 */

export interface TimeMark {
  /** Position der Zeitmarke im Text */
  start: number;
  end: number;
  /** Sekunden */
  t: number;
}

const HASH = /#(\d{1,2}):(\d{2}):(\d{2})(?:[-.,](\d{1,3}))?#/g;
const BRACKET = /[[(](?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?[\])]/g;
const LINE_START = /^([ \t]*)(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d{1,3}))?(?=[ \t]|$)/gm;

function seconds(h: string | undefined, m: string, s: string, frac: string | undefined): number {
  const f = frac ? Number(frac) / 10 ** frac.length : 0;
  return (Number(h ?? 0) * 60 + Number(m)) * 60 + Number(s) + f;
}

const cache = new Map<string, TimeMark[]>();

/** Alle Zeitmarken eines Textes, nach Position sortiert (zwischengespeichert). */
export function findTimeMarks(text: string): TimeMark[] {
  const hit = cache.get(text);
  if (hit) return hit;
  const out: TimeMark[] = [];
  for (const m of text.matchAll(HASH)) {
    if (Number(m[2]) < 60 && Number(m[3]) < 60) out.push({ start: m.index!, end: m.index! + m[0].length, t: seconds(m[1], m[2], m[3], m[4]) });
  }
  const loose: TimeMark[] = [];
  for (const m of text.matchAll(BRACKET)) {
    if ((m[1] !== undefined && Number(m[2]) >= 60) || Number(m[3]) >= 60) continue;
    loose.push({ start: m.index!, end: m.index! + m[0].length, t: seconds(m[1], m[2], m[3], m[4]) });
  }
  for (const m of text.matchAll(LINE_START)) {
    if (Number(m[3]) >= 60 || Number(m[4]) >= 60) continue;
    const start = m.index! + m[1].length;
    loose.push({ start, end: m.index! + m[0].length, t: seconds(m[2], m[3], m[4], m[5]) });
  }
  if (looksLikeTranscript(loose)) out.push(...loose);
  out.sort((a, b) => a.start - b.start);
  // Überlappungen (z. B. „[00:01:23]“ zusätzlich am Zeilenanfang) entfernen
  const clean: TimeMark[] = [];
  for (const m of out) if (!clean.length || m.start >= clean[clean.length - 1].end) clean.push(m);
  Object.freeze(clean);
  if (cache.size > 200) cache.clear();
  cache.set(text, clean);
  return clean;
}

/** mindestens drei Marken, überwiegend (≥ 80 %) aufsteigend */
function looksLikeTranscript(marks: TimeMark[]): boolean {
  if (marks.length < 3) return false;
  const sorted = [...marks].sort((a, b) => a.start - b.start);
  let rising = 0;
  for (let i = 1; i < sorted.length; i++) if (sorted[i].t >= sorted[i - 1].t) rising++;
  return rising / (sorted.length - 1) >= 0.8;
}

export function hasTimeMarks(text: string): boolean {
  return findTimeMarks(text).length > 0;
}

/** Letzte Zeitmarke, die vor (oder an) dieser Textstelle endet. */
function lastMarkBefore(marks: readonly TimeMark[], offset: number): number {
  let lo = 0;
  let hi = marks.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (marks[mid].start <= offset) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** Aufnahmezeit an einer Textstelle: die letzte Zeitmarke davor (0, wenn es keine gibt). */
export function timeAt(marks: readonly TimeMark[], offset: number): number {
  const i = lastMarkBefore(marks, offset);
  return i < 0 ? 0 : marks[i].t;
}

/** Zeitspanne eines Segments: von der letzten Marke davor bis zur ersten Marke danach. */
export function segmentTimeRange(marks: readonly TimeMark[], start: number, end: number): { from: number; to: number | null } {
  const from = timeAt(marks, start);
  // Ende: die erste Marke, die am Segmentende steht oder danach kommt (Marken mitten im Segment zählen nicht)
  for (let k = Math.max(0, lastMarkBefore(marks, start)); k < marks.length; k++) {
    const m = marks[k];
    if (m.start > start && m.end >= end && m.t > from) return { from, to: m.t };
  }
  return { from, to: null };
}

/** Textstelle zu einer Aufnahmezeit: direkt hinter der letzten Zeitmarke ≤ t. */
export function offsetAtTime(marks: readonly TimeMark[], t: number): number | null {
  let found: TimeMark | null = null;
  for (const m of marks) {
    if (m.t <= t + 0.05) {
      if (!found || m.t >= found.t) found = m;
    } else if (found) break;
  }
  return found ? found.end : null;
}

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, '0');

/** f4-Zeitmarke, z. B. „#00:01:23-4#“ */
export function formatF4(t: number): string {
  const total = Math.max(0, Math.round(t * 10)) / 10;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.floor(total % 60);
  const tenth = Math.round((total - Math.floor(total)) * 10) % 10;
  return `#${pad(h)}:${pad(m)}:${pad(s)}-${tenth}#`;
}

/** Anzeige: „1:23“ bzw. „1:02:03“ */
export function formatClock(t: number): string {
  const total = Math.max(0, Math.floor(t));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Zeitmarken für die Wortzählung o. Ä. durch Leerzeichen gleicher Länge ersetzen. */
export function maskTimeMarks(text: string): string {
  const marks = findTimeMarks(text);
  if (!marks.length) return text;
  let out = '';
  let pos = 0;
  for (const m of marks) {
    out += text.slice(pos, m.start) + ' '.repeat(m.end - m.start);
    pos = m.end;
  }
  return out + text.slice(pos);
}

const maskCache = new Map<string, string>();
/** wie maskTimeMarks, für ganze Dokumente zwischengespeichert (für Wortzählungen) */
export function maskedText(text: string): string {
  const hit = maskCache.get(text);
  if (hit !== undefined) return hit;
  const masked = maskTimeMarks(text);
  if (maskCache.size > 50) maskCache.clear();
  maskCache.set(text, masked);
  return masked;
}

/**
 * Text eines Bereichs zum Lesen und Exportieren: Zeitmarken werden zu „[1:23]“
 * (compact) oder ganz entfernt (strip, z. B. für Ankerbeispiele). Die Marken
 * werden im ganzen Dokument gesucht, damit die Erkennung dieselbe ist wie in
 * der Dokumentansicht.
 */
export function readableRange(docText: string, start: number, end: number, mode: 'compact' | 'strip' = 'compact'): string {
  const marks = findTimeMarks(docText).filter((m) => m.end > start && m.start < end);
  if (!marks.length) return docText.slice(start, end);
  let out = '';
  let pos = start;
  for (const m of marks) {
    out += docText.slice(pos, Math.max(pos, m.start));
    // nur ganz enthaltene Marken anzeigen, angeschnittene weglassen
    if (mode === 'compact' && m.start >= start && m.end <= end) out += `[${formatClock(m.t)}]`;
    pos = Math.max(pos, m.end);
  }
  out += docText.slice(pos, end);
  return mode === 'strip' ? out.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/gm, '').trim() : out;
}

/* ------------------------------------------------------------------ */
/* Untertitel (WebVTT, SRT) → Transkript                               */
/* ------------------------------------------------------------------ */

export interface Cue {
  start: number;
  end: number;
  speaker: string | null;
  text: string;
}

function cueTime(s: string): number | null {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(s.trim());
  if (!m) return null;
  return seconds(m[1], m[2], m[3], m[4]);
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Auszeichnungen in Untertiteln – ein „<“ im Text („a < b“) ist keine */
const CUE_TAGS = /<\/?(?:[cbiuv]|ruby|rt|lang|font)(?:[\s.][^<>]*)?>|<[\d:.]+>/gi;
const VOICE = /<v(?:\.[^\s>]*)?\s+([^>]+)>/gi;
/** „Name: Text“ (SRT/Whisper mit Sprechererkennung), „[SPEAKER_00]: Text“ */
const NAMED = /^\[?([\p{L}][\p{L}\d _.-]{0,30}?)\]?:\s+(.*)$/u;

/** Beiträge eines Abschnitts: Sprechen zwei Personen darin, sind es zwei. */
function cueParts(body: string[]): { speaker: string | null; text: string }[] {
  const clean = (s: string) => decodeEntities(s.replace(CUE_TAGS, '')).replace(/\s+/g, ' ').trim();
  const joined = body.join('\n');
  const parts: { speaker: string | null; text: string }[] = [];
  const voices = [...joined.matchAll(VOICE)];
  if (voices.length) {
    const lead = clean(joined.slice(0, voices[0].index));
    if (lead) parts.push({ speaker: null, text: lead });
    voices.forEach((v, k) => {
      const text = clean(joined.slice(v.index! + v[0].length, voices[k + 1]?.index));
      if (text) parts.push({ speaker: v[1].trim(), text });
    });
    return parts;
  }
  for (const line of body) {
    const text = clean(line);
    if (!text) continue;
    const named = NAMED.exec(text);
    const last = parts[parts.length - 1];
    // Eine weitere Zeile „Name: …“ beginnt nur dann einen neuen Beitrag, wenn schon die erste so beginnt
    if (named && (!last || last.speaker)) parts.push({ speaker: named[1].trim(), text: named[2] });
    else if (last) last.text += ` ${text}`;
    else parts.push({ speaker: null, text });
  }
  return parts;
}

/** WebVTT (Teams, Zoom, Whisper, noScribe) und SRT einlesen. */
export function parseSubtitles(src: string): Cue[] {
  const lines = src.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const cues: Cue[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const m = /^\s*([\d:.,]+)\s+-->\s+([\d:.,]+)/.exec(line);
    if (!m) {
      i++;
      continue;
    }
    const start = cueTime(m[1]);
    const end = cueTime(m[2]);
    i++;
    const body: string[] = [];
    while (i < lines.length && lines[i].trim() !== '' && !/-->/.test(lines[i])) body.push(lines[i++]);
    if (start === null || end === null) continue;
    for (const part of cueParts(body)) cues.push({ start, end, ...part });
  }
  return cues;
}

export function looksLikeSubtitles(src: string): boolean {
  return /^\s*(WEBVTT|\d+\s*\n\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s+-->)/.test(src.replace(/^﻿/, ''));
}

/**
 * Untertitel als Transkript: aufeinanderfolgende Beiträge derselben Person
 * werden zu einem Absatz („Name: …“); ans Absatzende kommt eine f4-Zeitmarke
 * mit dem Beginn des nächsten Beitrags (beim letzten: dessen Ende).
 */
export function cuesToTranscript(cues: Cue[]): string {
  const paras: { speaker: string | null; parts: string[]; start: number; end: number }[] = [];
  for (const c of cues) {
    const last = paras[paras.length - 1];
    if (last && last.speaker === c.speaker && (c.speaker !== null || c.start - last.end < 2)) {
      last.parts.push(c.text);
      last.end = c.end;
    } else paras.push({ speaker: c.speaker, parts: [c.text], start: c.start, end: c.end });
  }
  const lines: string[] = [];
  paras.forEach((p, k) => {
    const next = paras[k + 1];
    const mark = formatF4(next ? next.start : p.end);
    // Beginnt die Aufnahme nicht sofort, bekommt der erste Absatz zusätzlich eine Anfangsmarke
    const lead = k === 0 && p.start >= 1 ? `${formatF4(p.start)} ` : '';
    lines.push(`${lead}${p.speaker ? `${p.speaker}: ` : ''}${p.parts.join(' ')} ${mark}`);
  });
  return lines.join('\n');
}

/* ------------------------------------------------------------------ */
/* Medien                                                              */
/* ------------------------------------------------------------------ */

export const MEDIA_EXTENSIONS = ['mp3', 'm4a', 'wav', 'ogg', 'oga', 'opus', 'aac', 'flac', 'weba', 'mp4', 'm4v', 'webm', 'mov', 'ogv', 'mkv'];
const VIDEO_EXT = new Set(['mp4', 'm4v', 'webm', 'mov', 'ogv', 'mkv']);

export function mediaKindOf(name: string, type: string): 'audio' | 'video' | null {
  if (type.startsWith('audio/')) return 'audio';
  if (type.startsWith('video/')) return 'video';
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (!MEDIA_EXTENSIONS.includes(ext)) return null;
  return VIDEO_EXT.has(ext) ? 'video' : 'audio';
}
