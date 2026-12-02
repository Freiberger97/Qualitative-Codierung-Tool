import type { Project } from '../model/types';
import { decryptEnvelope, encryptText, LockedError, macHex, parseEnvelope, type Keys } from './crypto';
import { getKeys } from './keystore';

/**
 * Projektdateien, die den Browser verlassen (gemeinsamer Ordner, Google Drive,
 * Sicherungsdatei, Export), werden verschlüsselt, sobald im Projekt eine
 * Verschlüsselung eingestellt ist.
 */

export async function keysFor(project: Project) {
  if (!project.encryption) return null;
  const keys = await getKeys(project.encryption.keyId);
  if (!keys) throw new LockedError(project.encryption.keyId, project.encryption.kdf);
  return keys;
}

/** Verschlüsselt `plain`, falls das Projekt verschlüsselt ist (sonst unverändert). */
export async function sealForProject(project: Project, plain: string): Promise<string> {
  const keys = await keysFor(project);
  return keys ? encryptText(keys, project.encryption!.kdf, plain) : plain;
}

/**
 * Nachweis fürs absichtliche Ausschalten der Verschlüsselung – nur mit dem Schlüssel zu erzeugen.
 * Gebunden an das Projekt und an die Verschlüsselungsphase (`since`): Ein Nachweis aus einem
 * anderen Projekt mit demselben Passwort oder aus einer früheren Phase (danach wieder
 * eingeschaltet) lässt sich nicht wiederverwenden.
 */
export function encryptionOffProof(keys: Keys, projectId: string, since: string, at: string): Promise<string> {
  return macHex(keys, `qualicode-encryption-off|v2|${projectId}|${keys.keyId}|${since}|${at}`);
}

/**
 * Darf eine unverschlüsselt vorgefundene Fassung für dieses Projekt gelten? Ist das
 * Projekt hier verschlüsselt, dann nur mit dem gültigen Nachweis, dass jemand mit dem
 * Passwort die Verschlüsselung ausgeschaltet hat. Eine alte Klartextfassung (aus dem
 * Versionsverlauf des Servers, eine Konfliktkopie, eine untergeschobene Datei) zählt nicht.
 */
export async function acceptsPlaintext(local: Project, remote: Project): Promise<boolean> {
  const enc = local.encryption;
  if (!enc) return true;
  const off = remote.encryptionOff;
  if (remote.encryption || !off || off.keyId !== enc.keyId || remote.id !== local.id) return false;
  const keys = await getKeys(enc.keyId);
  if (!keys) return false;
  return (await encryptionOffProof(keys, local.id, enc.since, off.at)) === off.proof;
}

/** Entschlüsselt eine Datei, falls sie verschlüsselt ist (sonst unverändert). */
export async function openSealed(text: string): Promise<string> {
  const env = parseEnvelope(text);
  if (!env) return text;
  const keys = await getKeys(env.keyId);
  if (!keys) throw new LockedError(env.keyId, env.kdf);
  return decryptEnvelope(env, keys);
}
