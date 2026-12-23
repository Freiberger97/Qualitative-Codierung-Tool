import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import type { KdfParams, ProjectEncryption } from '../model/types';
import { t } from '../i18n';

/**
 * Verschlüsselung von Projektdateien mit einem Passwort.
 *
 * - Schlüsselableitung: PBKDF2-SHA-256 (600 000 Runden, zufälliges Salz je Projekt)
 * - Verschlüsselung: AES-256-GCM (authentifiziert: Manipulation oder eine
 *   unvollständig übertragene Datei fällt beim Entschlüsseln auf)
 * - Dateinamen für Texte: HMAC-SHA-256 statt Klartext-Prüfsumme
 *
 * Aus dem Passwort werden drei unabhängige Teile abgeleitet: Verschlüsselungs-
 * schlüssel, HMAC-Schlüssel und eine Kennung (keyId), an der sich der richtige
 * Schlüssel erkennen lässt. Das Passwort selbst wird nirgends gespeichert.
 */

export type { KdfParams, ProjectEncryption } from '../model/types';

export interface Keys {
  keyId: string;
  enc: CryptoKey;
  mac: CryptoKey;
}

export interface Envelope {
  format: 'qualicode-encrypted';
  version: 1;
  kdf: KdfParams;
  keyId: string;
  /** Base64, 12 Byte */
  iv: string;
  /** Inhalt vor dem Verschlüsseln komprimiert */
  deflate?: boolean;
  /** Base64: Chiffrat inkl. Authentifizierungs-Tag */
  data: string;
}

export const DEFAULT_ITERATIONS = 600_000;
const ENVELOPE_PREFIX = '{"format":"qualicode-encrypted"';

export class LockedError extends Error {
  constructor(
    public keyId: string,
    public kdf: KdfParams,
  ) {
    super(t('Für dieses verschlüsselte Projekt ist auf diesem Gerät kein Passwort hinterlegt.'));
    this.name = 'LockedError';
  }
}

export class DecryptError extends Error {
  constructor(message = t('Die Datei konnte nicht entschlüsselt werden (falscher Schlüssel, beschädigt oder unvollständig übertragen).')) {
    super(message);
    this.name = 'DecryptError';
  }
}

/* ---------------- Hilfsfunktionen ---------------- */

const subtle = () => globalThis.crypto.subtle;

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

export function newKdf(iterations = DEFAULT_ITERATIONS): KdfParams {
  return { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toBase64(crypto.getRandomValues(new Uint8Array(16))) };
}

/* ---------------- Schlüssel ---------------- */

export async function deriveKeys(password: string, kdf: KdfParams): Promise<Keys> {
  const base = await subtle().importKey('raw', strToU8(password.normalize('NFC')) as Uint8Array<ArrayBuffer>, 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(
    await subtle().deriveBits({ name: 'PBKDF2', hash: kdf.hash, salt: fromBase64(kdf.salt), iterations: kdf.iterations }, base, 768),
  );
  const enc = await subtle().importKey('raw', bits.slice(0, 32), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  const mac = await subtle().importKey('raw', bits.slice(32, 64), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const check = await subtle().digest('SHA-256', bits.slice(64, 96));
  return { keyId: hex(check).slice(0, 24), enc, mac };
}

/** Neue Verschlüsselungseinstellung samt Schlüsseln aus einem Passwort. */
export async function createEncryption(password: string, iterations = DEFAULT_ITERATIONS): Promise<{ config: ProjectEncryption; keys: Keys }> {
  const kdf = newKdf(iterations);
  const keys = await deriveKeys(password, kdf);
  return { config: { kdf, keyId: keys.keyId, since: new Date().toISOString() }, keys };
}

/* ---------------- Ver- und Entschlüsseln ---------------- */

export function isEnvelope(text: string): boolean {
  return text.trimStart().startsWith(ENVELOPE_PREFIX);
}

export function parseEnvelope(text: string): Envelope | null {
  if (!isEnvelope(text)) return null;
  try {
    const e = JSON.parse(text) as Envelope;
    if (e.format !== 'qualicode-encrypted' || !e.keyId || !e.iv || typeof e.data !== 'string' || e.kdf?.name !== 'PBKDF2') return null;
    return e;
  } catch {
    return null;
  }
}

export async function encryptText(keys: Keys, kdf: KdfParams, plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const packed = deflateSync(strToU8(plaintext), { level: 6 });
  const data = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: strToU8(keys.keyId) as Uint8Array<ArrayBuffer> }, keys.enc, packed as Uint8Array<ArrayBuffer>);
  // Feldreihenfolge: „format“ zuerst (Erkennung über das Präfix)
  const env: Envelope = { format: 'qualicode-encrypted', version: 1, kdf, keyId: keys.keyId, iv: toBase64(iv), deflate: true, data: toBase64(new Uint8Array(data)) };
  return JSON.stringify(env);
}

export async function decryptEnvelope(env: Envelope, keys: Keys): Promise<string> {
  if (env.keyId !== keys.keyId) throw new DecryptError(t("Die Datei wurde mit einem anderen Passwort verschlüsselt."));
  let plain: ArrayBuffer;
  try {
    plain = await subtle().decrypt(
      { name: 'AES-GCM', iv: fromBase64(env.iv), additionalData: strToU8(env.keyId) as Uint8Array<ArrayBuffer> },
      keys.enc,
      fromBase64(env.data),
    );
  } catch {
    throw new DecryptError();
  }
  const bytes = new Uint8Array(plain);
  return strFromU8(env.deflate ? inflateSync(bytes) : bytes);
}

/** Inhaltskennung eines Textes (für Dateinamen), ohne den Text preiszugeben. */
export async function macHex(keys: Keys, text: string): Promise<string> {
  return hex(await subtle().sign('HMAC', keys.mac, strToU8(text) as Uint8Array<ArrayBuffer>)).slice(0, 48);
}
