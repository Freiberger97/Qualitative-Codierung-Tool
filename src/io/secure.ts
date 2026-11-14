import type { Project } from '../model/types';
import { decryptEnvelope, encryptText, LockedError, parseEnvelope } from './crypto';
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

/** Entschlüsselt eine Datei, falls sie verschlüsselt ist (sonst unverändert). */
export async function openSealed(text: string): Promise<string> {
  const env = parseEnvelope(text);
  if (!env) return text;
  const keys = await getKeys(env.keyId);
  if (!keys) throw new LockedError(env.keyId, env.kdf);
  return decryptEnvelope(env, keys);
}
