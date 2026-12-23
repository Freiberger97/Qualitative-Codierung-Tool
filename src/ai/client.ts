import { keyForRequest, type AiSettings } from './settings';
import { parseJsonLoose } from './json';
import { t } from '../i18n';

/**
 * Anfragen an den gewählten Dienst. Zwei Wege:
 * - Anthropic (Claude) über das offizielle SDK, erst bei Bedarf geladen;
 * - OpenAI-kompatible Schnittstelle (Ollama, LM Studio, vLLM, Hochschul-Dienste) per fetch.
 */

export interface AiRequest {
  system: string;
  user: string;
  /** JSON-Schema der gewünschten Antwort (dann wird JSON zurückgegeben) */
  schema?: Record<string, unknown>;
  /** Denktiefe bei Claude: low für schnelle Vorschläge, medium für Zusammenfassungen */
  effort?: 'low' | 'medium' | 'high';
  maxTokens?: number;
  signal?: AbortSignal;
}

export class AiError extends Error {
  constructor(
    message: string,
    readonly kind: 'auth' | 'rate' | 'network' | 'refusal' | 'truncated' | 'format' | 'other' = 'other',
  ) {
    super(message);
  }
}

/** Modelle, die die serverseitige Ausweichlösung bei Ablehnungen kennen */
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);
/** aktuelle Claude-Modelle mit Denktiefe (effort) und strukturierter Ausgabe */
const MODERN = /^claude-(opus|sonnet|haiku|fable|mythos)-(5|4-[6-9])/;

type AnthropicModule = typeof import('@anthropic-ai/sdk');

async function anthropicText(s: AiSettings, req: AiRequest, fetchImpl?: typeof fetch): Promise<string> {
  const mod: AnthropicModule = await import('@anthropic-ai/sdk');
  const Anthropic = mod.default;
  // Der Schlüssel gehört der Person selbst und liegt nur auf ihrem Gerät; ohne eigenen Server geht es nicht anders.
  const client = new Anthropic({
    apiKey: keyForRequest(s),
    dangerouslyAllowBrowser: true,
    maxRetries: 2,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
  const modern = MODERN.test(s.model);
  const outputConfig = modern
    ? {
        effort: req.effort ?? 'medium',
        ...(req.schema ? { format: { type: 'json_schema' as const, schema: req.schema } } : {}),
      }
    : undefined;
  try {
    const stream = client.beta.messages.stream(
      {
        model: s.model,
        max_tokens: req.maxTokens ?? 16000,
        system: req.system,
        messages: [{ role: 'user', content: req.user }],
        ...(outputConfig ? { output_config: outputConfig } : {}),
        // bei einer Ablehnung durch Sicherheitsfilter übernimmt automatisch ein anderes Modell
        ...(FALLBACK_MODELS.has(s.model)
          ? {
              betas: ['server-side-fallback-2026-07-01'],
              fallbacks: 'default' as const,
            }
          : {}),
      },
      { signal: req.signal },
    );
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new AiError(t('Der Dienst hat die Anfrage abgelehnt.'), 'refusal');
    if (msg.stop_reason === 'max_tokens') throw new AiError(t('Die Antwort wurde abgeschnitten (zu lang).'), 'truncated');
    return msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (e instanceof mod.AuthenticationError) throw new AiError(t('Der API-Schlüssel wurde abgelehnt.'), 'auth');
    if (e instanceof mod.PermissionDeniedError) throw new AiError(t('Keine Berechtigung für dieses Modell.'), 'auth');
    if (e instanceof mod.NotFoundError) throw new AiError(t('Modell „{0}“ nicht gefunden.', [s.model]), 'other');
    if (e instanceof mod.RateLimitError) throw new AiError(t('Zu viele Anfragen – bitte kurz warten.'), 'rate');
    if (e instanceof mod.APIUserAbortError) throw new AiError(t('Abgebrochen.'), 'other');
    if (e instanceof mod.APIConnectionError) throw new AiError(t('Der Dienst ist nicht erreichbar.'), 'network');
    if (e instanceof mod.APIError) throw new AiError(t('Fehler {0}: {1}', [e.status ?? '', e.message]), 'other');
    throw e;
  }
}

async function openaiText(s: AiSettings, req: AiRequest, fetchImpl: typeof fetch = fetch): Promise<string> {
  const url = `${s.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const send = (limits: Record<string, number>) =>
    fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(keyForRequest(s) ? { Authorization: `Bearer ${keyForRequest(s)}` } : {}),
      },
      body: JSON.stringify({
        model: s.model,
        ...limits,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
      }),
      signal: req.signal,
    });
  const max = req.maxTokens ?? 4000;
  let res: Response;
  try {
    res = await send({ temperature: 0.2, max_tokens: max });
    // Manche Modelle (z. B. Denkmodelle von OpenAI) lehnen diese Angaben ab und nennen sie in der Meldung
    if (res.status === 400 && /max_tokens|temperature/.test(await res.clone().text())) res = await send({ max_completion_tokens: max });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new AiError(t('Abgebrochen.'), 'other');
    throw new AiError(
      t('Der Dienst ist nicht erreichbar (Adresse prüfen; der Dienst muss Anfragen aus dem Browser erlauben, z. B. OLLAMA_ORIGINS).'),
      'network',
    );
  }
  if (res.status === 401 || res.status === 403) throw new AiError(t('Der API-Schlüssel wurde abgelehnt.'), 'auth');
  if (res.status === 429) throw new AiError(t('Zu viele Anfragen – bitte kurz warten.'), 'rate');
  if (!res.ok) throw new AiError(t('Fehler {0}: {1}', [res.status, (await res.text().catch(() => '')).slice(0, 200)]), 'other');
  let data: { choices?: { message?: { content?: string }; finish_reason?: string }[] };
  try {
    data = await res.json();
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new AiError(t('Abgebrochen.'), 'other');
    throw new AiError(t('Unter dieser Adresse antwortet kein KI-Dienst (Adresse prüfen, sie endet meist auf /v1).'), 'format');
  }
  const choice = data.choices?.[0];
  if (choice?.finish_reason === 'length') throw new AiError(t('Die Antwort wurde abgeschnitten (zu lang).'), 'truncated');
  return choice?.message?.content ?? '';
}

export async function aiText(s: AiSettings, req: AiRequest, fetchImpl?: typeof fetch): Promise<string> {
  return s.provider === 'anthropic' ? anthropicText(s, req, fetchImpl) : openaiText(s, req, fetchImpl);
}

export async function aiJson<T>(s: AiSettings, req: AiRequest & { schema: Record<string, unknown> }, fetchImpl?: typeof fetch): Promise<T> {
  // Für Dienste ohne strukturierte Ausgabe steht das Schema zusätzlich in der Anweisung
  const system = `${req.system}\n\nAntworte ausschließlich mit einem JSON-Objekt nach diesem Schema, ohne weiteren Text:\n${JSON.stringify(req.schema)}`;
  const text = await aiText(s, { ...req, system }, fetchImpl);
  try {
    return parseJsonLoose<T>(text);
  } catch {
    throw new AiError(t('Die Antwort hatte nicht das erwartete Format.'), 'format');
  }
}
