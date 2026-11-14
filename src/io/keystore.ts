import { createStore, get, set, del, type UseStore } from 'idb-keyval';
import { deriveKeys, type KdfParams, type Keys } from './crypto';

/**
 * Schlüssel verschlüsselter Projekte auf diesem Gerät. Gespeichert werden nur
 * nicht exportierbare CryptoKey-Objekte (das Passwort selbst nie). Ohne
 * „merken“ bleibt der Schlüssel nur bis zum Schließen des Tabs im Speicher.
 */

const memory = new Map<string, Keys>();
const listeners = new Set<() => void>();
let store: UseStore | null = null;
const db = () => (store ??= createStore('qualicode-keys', 'keys'));

export function onKeysChange(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const notify = () => listeners.forEach((l) => l());

export async function getKeys(keyId: string): Promise<Keys | null> {
  const m = memory.get(keyId);
  if (m) return m;
  try {
    const stored = await get<{ enc: CryptoKey; mac: CryptoKey }>(keyId, db());
    if (stored?.enc && stored.mac) {
      const keys = { keyId, enc: stored.enc, mac: stored.mac };
      memory.set(keyId, keys);
      return keys;
    }
  } catch {
    /* IndexedDB nicht verfügbar */
  }
  return null;
}

export function hasKeysInMemory(keyId: string): boolean {
  return memory.has(keyId);
}

export async function isRemembered(keyId: string): Promise<boolean> {
  try {
    return !!(await get(keyId, db()));
  } catch {
    return false;
  }
}

export async function rememberKeys(keys: Keys, persist: boolean): Promise<void> {
  memory.set(keys.keyId, keys);
  try {
    if (persist) await set(keys.keyId, { enc: keys.enc, mac: keys.mac }, db());
    else await del(keys.keyId, db());
  } catch {
    /* dann nur für diese Sitzung */
  }
  notify();
}

export async function forgetKeys(keyId: string): Promise<void> {
  memory.delete(keyId);
  try {
    await del(keyId, db());
  } catch {
    /* egal */
  }
  notify();
}

/** Prüft ein Passwort gegen die erwartete Kennung; liefert die Schlüssel oder null. */
export async function unlockWithPassword(password: string, kdf: KdfParams, keyId: string): Promise<Keys | null> {
  const keys = await deriveKeys(password, kdf);
  return keys.keyId === keyId ? keys : null;
}

/** Nur für Tests */
export function clearKeyMemory() {
  memory.clear();
}
