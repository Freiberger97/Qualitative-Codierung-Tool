// „Projekt endgültig löschen“ entfernt alle Kopien der Interviewdaten und Zugangsdaten aus dem Browser.
import 'fake-indexeddb/auto';
import { saveProject, loadProject } from '../src/io/persistence';
import { storeHandle, getStoredHandle } from '../src/io/fileBackup';
import { purgeProject } from '../src/store/purgeProject';
import { createEncryption } from '../src/io/crypto';
import { getKeys, rememberKeys, clearKeyMemory } from '../src/io/keystore';
import { peerBaseStore, saveFolderState, loadFolderState } from '../src/io/folderStore';
import { createStore, get, set } from 'idb-keyval';
import { createSampleProject } from '../src/model/sample';
import type { Project } from '../src/model/types';

const removeLikeProjectStart = purgeProject;

describe('Löschen eines Projekts entfernt alle Kopien und Zugangsdaten', () => {
  let p: Project;
  beforeEach(async () => {
    p = createSampleProject();
    await saveProject(p);
  });

  it('Basisfassungen des gemeinsamen Ordners (vollständige Projektkopien) werden gelöscht', async () => {
    await peerBaseStore(p.id).save('anna.qualicode', p);
    const st = await loadFolderState(p.id);
    await saveFolderState(st);
    await removeLikeProjectStart(p.id);
    expect(await peerBaseStore(p.id).load('anna.qualicode')).toBeUndefined();
  });

  it('Reste eines Google-Drive-Abgleichs früherer Fassungen werden gelöscht', async () => {
    const legacy = createStore('qualicode-sync', 'sync');
    await set(`base:${p.id}`, p, legacy);
    await set(`prev:${p.id}`, { project: p }, legacy);
    await removeLikeProjectStart(p.id);
    expect(await get(`base:${p.id}`, legacy)).toBeUndefined();
    expect(await get(`prev:${p.id}`, legacy)).toBeUndefined();
  });

  it('Nextcloud-App-Passwort (WebDAV) früherer Fassungen wird gelöscht', async () => {
    await storeHandle(`webdav:${p.id}`, { url: 'https://cloud.example.invalid/remote.php/dav/files/a/P/', user: 'a', password: 'app-passwort' });
    await removeLikeProjectStart(p.id);
    expect(await getStoredHandle(`webdav:${p.id}`)).toBeNull();
  });

  it('Transkriptionsentwurf (Interviewtext im localStorage) wird gelöscht', async () => {
    const docId = Object.keys(p.documents)[0];
    const key = `qualicode:transcribeDraft:${p.id}:${docId}`;
    localStorage.setItem(key, JSON.stringify({ text: 'vertraulicher Interviewtext', base: 'x', at: new Date().toISOString() }));
    await removeLikeProjectStart(p.id);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('Projekt selbst und Einstellungen weg; gemerkter Schlüssel nur, wenn kein anderes Projekt ihn nutzt', async () => {
    localStorage.setItem(`qualicode:${p.id}:collapsed`, '{}');
    const { config, keys } = await createEncryption('ein langes Passwort', 1000);
    await rememberKeys(keys, true);
    const enc = { ...p, encryption: config };
    const other = { ...createSampleProject(), encryption: config };
    await saveProject(enc);
    await saveProject(other);
    await purgeProject(enc.id);
    expect(await loadProject(enc.id)).toBeNull();
    expect(localStorage.getItem(`qualicode:${p.id}:collapsed`)).toBeNull();
    clearKeyMemory();
    expect(await getKeys(config.keyId)).not.toBeNull(); // das andere Projekt braucht ihn noch
    await purgeProject(other.id);
    clearKeyMemory();
    expect(await getKeys(config.keyId)).toBeNull();
  });
});
