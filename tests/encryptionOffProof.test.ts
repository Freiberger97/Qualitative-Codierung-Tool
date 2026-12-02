import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { createEncryption } from '../src/io/crypto';
import { clearKeyMemory, rememberKeys } from '../src/io/keystore';
import { acceptsPlaintext, encryptionOffProof } from '../src/io/secure';
import { createSampleProject } from '../src/model/sample';
import type { Project } from '../src/model/types';

const FAST = 1000;
beforeEach(() => clearKeyMemory());

/**
 * „Verschlüsselung ausgeschaltet“ gilt bei den anderen nur mit einem Nachweis, der zu genau diesem
 * Projekt und dieser Verschlüsselungsphase gehört.
 */
describe('Nachweis fürs Ausschalten der Verschlüsselung', () => {
  async function setup() {
    const { config, keys } = await createEncryption('ein langes Passwort', FAST);
    await rememberKeys(keys, false);
    const local: Project = { ...createSampleProject(), encryption: config };
    const turnedOff = async (projectId: string, since: string): Promise<Project> => {
      const at = new Date().toISOString();
      const { encryption: _drop, ...rest } = local;
      void _drop;
      return { ...rest, encryptionOff: { keyId: config.keyId, at, proof: await encryptionOffProof(keys, projectId, since, at) } } as Project;
    };
    return { config, keys, local, turnedOff };
  }

  it('gilt für dasselbe Projekt in derselben Phase', async () => {
    const { local, config, turnedOff } = await setup();
    expect(await acceptsPlaintext(local, await turnedOff(local.id, config.since))).toBe(true);
  });

  it('nicht aus einem anderen Projekt mit demselben Passwort', async () => {
    const { local, config, turnedOff } = await setup();
    const fromOther = await turnedOff('anderes-projekt', config.since);
    expect(await acceptsPlaintext(local, fromOther)).toBe(false);
  });

  it('nicht aus einer früheren Phase (danach wieder eingeschaltet)', async () => {
    const { local, config, turnedOff } = await setup();
    const old = await turnedOff(local.id, config.since);
    const reEnabled: Project = { ...local, encryption: { ...config, since: new Date(Date.parse(config.since) + 60_000).toISOString() } };
    expect(await acceptsPlaintext(reEnabled, old)).toBe(false);
  });

  it('ohne oder mit gefälschtem Nachweis nicht', async () => {
    const { local, config, turnedOff } = await setup();
    const forged = await turnedOff(local.id, config.since);
    forged.encryptionOff = { ...forged.encryptionOff!, proof: '00'.repeat(32) };
    expect(await acceptsPlaintext(local, forged)).toBe(false);
    const { encryptionOff: _x, ...none } = forged;
    void _x;
    expect(await acceptsPlaintext(local, none as Project)).toBe(false);
  });
});
