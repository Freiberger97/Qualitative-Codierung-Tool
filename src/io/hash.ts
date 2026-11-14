/** SHA-256 eines Textes als Hex-Zeichenkette. */
export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Merkt sich den Hash des zuletzt gesehenen Textes je Schlüssel (spart erneutes Hashen unveränderter Texte). */
export function hashCache() {
  const cache = new Map<string, { text: string; hash: string }>();
  return async (key: string, text: string): Promise<string> => {
    const hit = cache.get(key);
    if (hit && hit.text === text) return hit.hash;
    const hash = await sha256(text);
    cache.set(key, { text, hash });
    return hash;
  };
}
