// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { parseJsonLoose } from '../src/ai/json';
import { aiJson, AiError } from '../src/ai/client';
import type { AiSettings } from '../src/ai/settings';
import {
  autocodePrompt,
  chunkDocument,
  codebookText,
  locateQuote,
  resolveAutocode,
  resolveCodeRefs,
  suggestPrompt,
  withoutExisting,
} from '../src/ai/tasks';
import { createEmptyProject, addDocument, addCode } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';

function sample() {
  const p = createEmptyProject('KI-Test');
  const arbeit = addCode(p, { name: 'Arbeit' });
  arbeit.description = 'Alles zur Erwerbsarbeit.';
  const zeit = addCode(p, { name: 'Arbeitszeit', parentId: arbeit.id });
  const familie = addCode(p, { name: 'Familie' });
  const doc = addDocument(
    p,
    'Interview A',
    'I: Wie sieht Ihr Tag aus?\nB: Ich arbeite von acht bis vier, danach hole ich die Kinder.\nI: Und am Wochenende?\nB: Da gehört die Zeit der Familie.',
  );
  return { p, arbeit, zeit, familie, doc };
}

describe('KI: Hilfsfunktionen', () => {
  it('liest JSON auch aus Zäunen und Begleittext', () => {
    expect(parseJsonLoose('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonLoose('Gern! {"a": [2]} Viel Erfolg.')).toEqual({ a: [2] });
    expect(() => parseJsonLoose('kein json')).toThrow();
  });

  it('beschreibt das Kategoriensystem mit Pfaden und Definitionen', () => {
    const { p } = sample();
    const text = codebookText(p);
    expect(text).toContain('- Arbeit: Alles zur Erwerbsarbeit.');
    expect(text).toContain('- Arbeit > Arbeitszeit');
  });

  it('ordnet genannte Kategorien den Codes zu', () => {
    const { p, zeit, familie } = sample();
    expect(resolveCodeRefs(p, ['Arbeit > Arbeitszeit', 'familie', 'Arbeit › Arbeitszeit', 'Unbekannt'])).toEqual([
      zeit.id,
      familie.id,
      zeit.id,
      null,
    ]);
  });

  it('baut den Vorschlags-Prompt mit Kontext', () => {
    const { p, doc } = sample();
    const start = doc.text.indexOf('Ich arbeite');
    const pr = suggestPrompt(p, doc, start, start + 30);
    expect(pr.user).toContain('Zu codierende Textstelle');
    expect(pr.user).toContain('Ich arbeite von acht bis vier');
  });

  it('teilt Dokumente in Pakete und lässt Interviewer aus', () => {
    const { p, doc } = sample();
    const chunks = chunkDocument(p, doc, true, 60);
    const paras = chunks.flatMap((c) => c.paras.map((x) => x.index));
    expect(paras).toEqual([1, 3]);
    expect(chunks.length).toBe(2);
    expect(chunkDocument(p, doc, false).flatMap((c) => c.paras).length).toBe(4);
  });

  it('findet Zitate tolerant', () => {
    const text = 'B: Ich arbeite  von acht bis vier.';
    expect(locateQuote(text, 0, text.length, '„von acht bis vier“')).toEqual([text.indexOf('von'), text.indexOf('.')]);
    expect(locateQuote(text, 0, text.length, 'ICH ARBEITE VON')).toEqual([3, 19]);
    expect(locateQuote(text, 0, text.length, 'gibt es nicht')).toBeNull();
  });

  it('bildet Fundstellen auf Segmente ab (ganzer Absatz ohne Sprecherkennung, Zitat, fremde Absätze verworfen)', () => {
    const { p, doc, zeit } = sample();
    const [chunk] = chunkDocument(p, doc, false);
    const prompt = autocodePrompt(p, zeit.id, doc, chunk);
    expect(prompt.user).toContain('[2] B: Ich arbeite');
    const res = resolveAutocode(doc, chunk, {
      matches: [
        { paragraph: 2, quote: 'von acht bis vier', reason: 'Arbeitszeiten' },
        { paragraph: 4, quote: '', reason: 'Wochenende' },
        { paragraph: 99, quote: '', reason: 'gibt es nicht' },
      ],
    });
    expect(res.map((r) => doc.text.slice(r.start, r.end))).toEqual(['von acht bis vier', 'Da gehört die Zeit der Familie.']);
    // bereits codierte Stellen fallen weg
    addSegment(p.segments, doc.id, zeit.id, res[0].start, res[0].end, '', undefined);
    expect(withoutExisting(p, zeit.id, res).length).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* Anbindungen                                                          */
/* ------------------------------------------------------------------ */

const SCHEMA = { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'], additionalProperties: false };

function sse(events: unknown[]): Response {
  const body = events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': 'req_test' } });
}

function messageEvents(text: string, stop = 'end_turn') {
  return [
    {
      type: 'message_start',
      message: {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-opus-5-5',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 5, output_tokens: 1 },
      },
    },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 7 } },
    { type: 'message_stop' },
  ];
}

describe('KI: Anthropic (Claude)', () => {
  const settings: AiSettings = { provider: 'anthropic', baseUrl: '', model: 'claude-opus-5-5', apiKey: 'sk-test' };

  it('sendet strukturierte Ausgabe, Denktiefe und Ausweichmodell und liest die Antwort', async () => {
    let seen: { url: string; headers: Headers; body: Record<string, unknown> } | null = null;
    const fake = (async (url: RequestInfo | URL, init?: RequestInit) => {
      seen = { url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) };
      return sse(messageEvents('{"summary":"Kurz gefasst."}'));
    }) as typeof fetch;
    const res = await aiJson<{ summary: string }>(settings, { system: 'S', user: 'U', schema: SCHEMA, effort: 'low' }, fake);
    expect(res.summary).toBe('Kurz gefasst.');
    expect(seen!.url).toContain('/v1/messages');
    expect(seen!.headers.get('authorization') ?? seen!.headers.get('x-api-key')).toMatch(/sk-test$/);
    expect(seen!.headers.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(seen!.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(seen!.body).toMatchObject({
      model: 'claude-opus-5-5',
      fallbacks: 'default',
      stream: true,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: 'U' }],
    });
    expect(String(seen!.body.system)).toContain('JSON');
  });

  it('meldet Ablehnungen und ungültige Schlüssel verständlich', async () => {
    const refusing = (async () => sse(messageEvents('', 'refusal'))) as typeof fetch;
    await expect(aiJson(settings, { system: 'S', user: 'U', schema: SCHEMA }, refusing)).rejects.toMatchObject({ kind: 'refusal' });
    const unauthorized = (async () =>
      new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    await expect(aiJson(settings, { system: 'S', user: 'U', schema: SCHEMA }, unauthorized)).rejects.toBeInstanceOf(AiError);
    await expect(aiJson(settings, { system: 'S', user: 'U', schema: SCHEMA }, unauthorized)).rejects.toMatchObject({ kind: 'auth' });
  });
});

describe('KI: OpenAI-kompatibler Dienst (Ollama, Hochschul-Dienst)', () => {
  const settings: AiSettings = { provider: 'openai', baseUrl: 'http://localhost:11434/v1/', model: 'llama3.1', apiKey: '' };

  it('ruft /chat/completions auf und liest JSON aus der Antwort', async () => {
    let seen: { url: string; init?: RequestInit } | null = null;
    const fake = (async (url: RequestInfo | URL, init?: RequestInit) => {
      seen = { url: String(url), init };
      return new Response(JSON.stringify({ choices: [{ message: { content: '```json\n{"summary":"Ok"}\n```' }, finish_reason: 'stop' }] }), {
        status: 200,
      });
    }) as typeof fetch;
    const res = await aiJson<{ summary: string }>(settings, { system: 'S', user: 'U', schema: SCHEMA }, fake);
    expect(res.summary).toBe('Ok');
    expect(seen!.url).toBe('http://localhost:11434/v1/chat/completions');
    const body = JSON.parse(String(seen!.init?.body));
    expect(body.messages[0].role).toBe('system');
    expect(new Headers(seen!.init?.headers).get('authorization')).toBeNull();
  });

  it('meldet Netzwerkfehler mit Hinweis auf CORS', async () => {
    const failing = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    await expect(aiJson(settings, { system: 'S', user: 'U', schema: SCHEMA }, failing)).rejects.toMatchObject({ kind: 'network' });
  });

  it('Modelle, die max_tokens und temperature ablehnen: zweiter Versuch ohne diese Angaben', async () => {
    const bodies: Record<string, unknown>[] = [];
    const picky = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      if ('max_tokens' in body)
        return new Response(JSON.stringify({ error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." } }), { status: 400 });
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"summary":"Ok"}' }, finish_reason: 'stop' }] }), { status: 200 });
    }) as typeof fetch;
    await expect(aiJson<{ summary: string }>(settings, { system: 'S', user: 'U', schema: SCHEMA }, picky)).resolves.toEqual({ summary: 'Ok' });
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toMatchObject({ max_completion_tokens: 4000 });
    expect(bodies[1]).not.toHaveProperty('temperature');
  });

  it('andere Fehler werden nicht wiederholt', async () => {
    let calls = 0;
    const broken = (async () => {
      calls++;
      return new Response('{"error":{"message":"model not loaded"}}', { status: 400 });
    }) as typeof fetch;
    await expect(aiJson(settings, { system: 'S', user: 'U', schema: SCHEMA }, broken)).rejects.toThrow(/model not loaded/);
    expect(calls).toBe(1);
  });

  it('eine Webseite statt eines Dienstes ergibt einen Hinweis auf die Adresse', async () => {
    const page = (async () => new Response('<!doctype html><title>Portal</title>', { status: 200 })) as typeof fetch;
    await expect(aiJson(settings, { system: 'S', user: 'U', schema: SCHEMA }, page)).rejects.toMatchObject({ kind: 'format', message: expect.stringContaining('/v1') });
  });
});

describe('KI: unabhängiges Codieren', () => {
  it('gleicht Vorschläge nur mit den sichtbaren Codierungen ab', async () => {
    const { filterSegments } = await import('../src/store/derived');
    const { p, doc, zeit } = sample();
    const [chunk] = chunkDocument(p, doc, false);
    const res = resolveAutocode(doc, chunk, { matches: [{ paragraph: 2, quote: '', reason: '' }] });
    // eine andere Person hat die Stelle schon codiert
    addSegment(p.segments, doc.id, zeit.id, res[0].start, res[0].end, '', 'andere');
    expect(withoutExisting(p, zeit.id, res)).toHaveLength(0);
    const mine = { ...p, segments: filterSegments(p.segments, ['ich']) };
    expect(withoutExisting(mine, zeit.id, res)).toHaveLength(1);
  });
});

describe('KI: Kostenschätzung', () => {
  it('schätzt Token und Preis für bekannte Claude-Modelle', async () => {
    const { estimateCost } = await import('../src/ai/cost');
    const claude: AiSettings = { provider: 'anthropic', baseUrl: '', model: 'claude-opus-5-5', apiKey: 'k' };
    const e = estimateCost(claude, 35_000, 4);
    expect(e.inputTokens).toBe(10_000);
    expect(e.outputTokens).toBe(6_000);
    expect(e.usd).toBeCloseTo((10_000 * 4 + 6_000 * 20) / 1e6, 6);
    // unbekanntes Modell oder eigener Dienst: nur Token
    expect(estimateCost({ ...claude, model: 'claude-irgendwas' }, 3500, 1).usd).toBeNull();
    expect(estimateCost({ provider: 'openai', baseUrl: 'http://x/v1', model: 'llama', apiKey: '' }, 3500, 1)).toEqual({ inputTokens: 1000, outputTokens: 600, usd: null });
  });
});
