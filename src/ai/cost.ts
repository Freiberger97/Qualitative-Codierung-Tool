import type { AiSettings } from './settings';

/**
 * Grobe Kostenschätzung vor großen KI-Aufträgen (z. B. „Stellen finden“ über
 * alle Dokumente). Token werden aus der Zeichenzahl geschätzt; deutscher Text
 * braucht etwa ein Token je 3,5 Zeichen.
 */

const CHARS_PER_TOKEN = 3.5;
/** Ausgabe je Anfrage: JSON-Antwort plus Denkschritte des Modells (Claude denkt bei Bedarf mit) */
const OUTPUT_TOKENS_PER_REQUEST = { anthropic: 1500, openai: 600 } as const;

/** Listenpreise in US-$ je 1 Mio. Token (Eingabe, Ausgabe); Stand November 2026 */
export const PRICES: Record<string, [number, number]> = {
  'claude-fable-5-2': [8, 40],
  'claude-fable-5-1': [10, 50],
  'claude-fable-5': [10, 50],
  'claude-opus-5-5': [4, 20],
  'claude-opus-5': [5, 25],
  'claude-opus-4-8': [5, 25],
  'claude-opus-4-7': [5, 25],
  'claude-opus-4-6': [5, 25],
  'claude-sonnet-5-5': [2, 10],
  'claude-sonnet-5': [2, 10],
  'claude-sonnet-4-6': [3, 15],
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-haiku-4-5': [1, 5],
};
export const PRICES_AS_OF = '11/2026';

export interface CostEstimate {
  inputTokens: number;
  outputTokens: number;
  /** US-$; null, wenn der Preis des Modells nicht bekannt ist */
  usd: number | null;
}

export function estimateCost(s: AiSettings, promptChars: number, requests: number): CostEstimate {
  const inputTokens = Math.ceil(promptChars / CHARS_PER_TOKEN);
  const outputTokens = requests * OUTPUT_TOKENS_PER_REQUEST[s.provider];
  const price = s.provider === 'anthropic' ? PRICES[s.model] : undefined;
  const usd = price ? (inputTokens * price[0] + outputTokens * price[1]) / 1e6 : null;
  return { inputTokens, outputTokens, usd };
}
