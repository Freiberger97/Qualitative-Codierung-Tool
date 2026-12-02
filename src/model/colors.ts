/** Gut unterscheidbare Grundfarben für Hauptkategorien. */
export const PALETTE = [
  '#e6194b', // rot
  '#3cb44b', // grün
  '#4363d8', // blau
  '#f58231', // orange
  '#911eb4', // violett
  '#42b4c8', // türkis
  '#f032e6', // magenta
  '#9a6324', // braun
  '#808000', // oliv
  '#000075', // marine
  '#e6a700', // gold
  '#469990', // petrol
  '#800000', // weinrot
  '#7b8fa1', // grau-blau
];

/** Zusätzliche Farben für den Farbwähler. */
export const EXTENDED_PALETTE = [
  ...PALETTE,
  '#fabed4',
  '#ffd8b1',
  '#fffac8',
  '#aaffc3',
  '#dcbeff',
  '#a9a9a9',
];

export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '').trim();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return [128, 128, 128];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Hellt (amount > 0) oder dunkelt (amount < 0) eine Farbe auf. */
export function shade(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  if (amount >= 0) return rgbToHex(r + (255 - r) * amount, g + (255 - g) * amount, b + (255 - b) * amount);
  return rgbToHex(r * (1 + amount), g * (1 + amount), b * (1 + amount));
}

/** Gibt Schwarz oder Weiß zurück – je nachdem, was auf `hex` besser lesbar ist. */
export function contrastText(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? '#1b1f24' : '#ffffff';
}

export function normalizeHex(input: string | null | undefined, fallback = '#7b8fa1'): string {
  if (!input) return fallback;
  const m = input.trim().match(/^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})/);
  if (!m) return fallback;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return `#${h.toLowerCase()}`;
}

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}){1,2}$/;

/**
 * Farbe aus einer Datei (Projektdatei, gemeinsamer Ordner, Import) übernehmen: gültige
 * Hex-Farben bleiben unverändert, alles andere wird ersetzt. Farben landen in HTML-Exporten
 * in Attributen – ein Wert wie `red"><script>` darf dort nicht ankommen.
 */
export function safeColor(input: unknown, fallback = '#7b8fa1'): string {
  if (typeof input === 'string' && HEX_COLOR.test(input)) return input;
  return normalizeHex(typeof input === 'string' ? input : null, fallback);
}

/** Wählt für eine neue Hauptkategorie die am wenigsten benutzte Palettenfarbe. */
export function nextRootColor(usedColors: string[]): string {
  const counts = new Map<string, number>(PALETTE.map((c) => [c, 0]));
  for (const c of usedColors) {
    const key = c.toLowerCase();
    if (counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best = PALETTE[0];
  let bestCount = Infinity;
  for (const c of PALETTE) {
    const n = counts.get(c) ?? 0;
    if (n < bestCount) {
      best = c;
      bestCount = n;
    }
  }
  return best;
}
