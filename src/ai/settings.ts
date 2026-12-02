import { createStore, get, set, del, type UseStore } from 'idb-keyval';

/**
 * Einstellungen der KI-Assistenz – nur auf diesem Gerät gespeichert, nie im
 * Projekt, in Sicherungen oder im gemeinsamen Ordner.
 */

export type AiProvider = 'anthropic' | 'openai';

export interface AiSettings {
  provider: AiProvider;
  /** OpenAI-kompatibel: Basisadresse bis einschließlich /v1 */
  baseUrl: string;
  model: string;
  apiKey: string;
  /** false: Schlüssel nur für diese Sitzung (Tab), nicht dauerhaft auf dem Gerät */
  rememberKey?: boolean;
  /** ein Schlüssel ist eingerichtet (auch wenn er gerade nicht vorliegt) */
  hasKey?: boolean;
  /** Dienst, für den der Schlüssel eingegeben wurde (siehe keyDestination) – nur dorthin wird er gesendet */
  keyFor?: string;
}

/**
 * Wohin ein Schlüssel gehört: Anthropic bzw. Rechner (Host) der OpenAI-kompatiblen Adresse.
 * Ein Schlüssel wird nie an einen anderen Dienst gesendet als den, für den er eingegeben wurde.
 */
export function keyDestination(s: Pick<AiSettings, 'provider' | 'baseUrl'>): string {
  if (s.provider === 'anthropic') return 'anthropic';
  try {
    return `openai:${new URL(s.baseUrl.trim()).host.toLowerCase()}`;
  } catch {
    return `openai:${s.baseUrl.trim().toLowerCase()}`;
  }
}

/** Schlüssel für eine Anfrage an `s` – leer, wenn er für einen anderen Dienst eingegeben wurde */
export function keyForRequest(s: AiSettings): string {
  if (!s.apiKey) return '';
  return !s.keyFor || s.keyFor === keyDestination(s) ? s.apiKey : '';
}

const SESSION_KEY = 'qualicode:aiKey';
function sessionKey(): string {
  try {
    return sessionStorage.getItem(SESSION_KEY) ?? '';
  } catch {
    return '';
  }
}
function setSessionKey(v: string | null) {
  try {
    if (v) sessionStorage.setItem(SESSION_KEY, v);
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ohne sessionStorage bleibt der Schlüssel nur im Speicher */
  }
}

export const DEFAULT_MODELS: Record<AiProvider, string> = {
  anthropic: 'claude-opus-5-5',
  openai: 'llama3.1',
};
export const DEFAULT_OPENAI_URL = 'http://localhost:11434/v1';

let store: UseStore | null = null;
const db = () => (store ??= createStore('qualicode-ai', 'settings'));
let cache: AiSettings | null | undefined;
const listeners = new Set<() => void>();

export function onAiSettingsChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function loadAiSettings(): Promise<AiSettings | null> {
  if (cache !== undefined) return cache;
  try {
    const stored = (await get<AiSettings>('settings', db())) ?? null;
    // Schlüssel nur für diese Sitzung: liegt im sessionStorage des Tabs, nicht in IndexedDB
    cache = stored && stored.rememberKey === false ? { ...stored, apiKey: sessionKey() } : stored;
  } catch {
    cache = null;
  }
  return cache;
}

export async function saveAiSettings(s: AiSettings | null): Promise<void> {
  cache = s ? { ...s, hasKey: !!s.apiKey } : null;
  if (s) {
    const remember = s.rememberKey !== false;
    setSessionKey(remember ? null : s.apiKey);
    await set('settings', { ...s, apiKey: remember ? s.apiKey : '', hasKey: !!s.apiKey }, db());
  } else {
    setSessionKey(null);
    await del('settings', db());
  }
  listeners.forEach((fn) => fn());
}

/** Schlüssel nötig, aber in dieser Sitzung (noch) nicht eingegeben */
export function keyMissing(s: AiSettings): boolean {
  return !!s.hasKey && !s.apiKey;
}

/** Lesbare Bezeichnung des Dienstes (für Hinweise und Einwilligung) */
export function serviceLabel(s: AiSettings): string {
  if (s.provider === 'anthropic') return `Anthropic (${s.model})`;
  let host = s.baseUrl;
  try {
    host = new URL(s.baseUrl).host;
  } catch {
    /* Adresse unverändert anzeigen */
  }
  return `${host} (${s.model})`;
}

/** Kennung für die Einwilligung je Projekt: ändert sich der Dienst, wird erneut gefragt */
export function serviceKey(s: AiSettings): string {
  return `${s.provider}|${s.provider === 'openai' ? s.baseUrl : ''}|${s.model}`;
}
