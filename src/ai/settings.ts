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
    cache = (await get<AiSettings>('settings', db())) ?? null;
  } catch {
    cache = null;
  }
  return cache;
}

export async function saveAiSettings(s: AiSettings | null): Promise<void> {
  cache = s;
  if (s) await set('settings', s, db());
  else await del('settings', db());
  listeners.forEach((fn) => fn());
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
