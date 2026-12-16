import { createStore, get, set, del, keys, delMany } from 'idb-keyval';
import type { ID, Project } from '../model/types';
import { emptyFolderState, type FolderSyncState, type PeerBaseStore } from './folderSync';

/** Schlüssel des gespeicherten Ordnerzugriffs je Projekt */
export const dirHandleKey = (projectId: ID) => `dir:${projectId}`;
/** Nextcloud-Zugangsdaten (WebDAV) früherer Fassungen mit Netzanbindung – nur noch zum Entfernen */
export const legacyWebdavConfigKey = (projectId: ID) => `webdav:${projectId}`;

/** Abgleichzustand und zuletzt gelesene Fassungen je Projekt (IndexedDB). */
let store: ReturnType<typeof createStore> | null = null;
const db = () => (store ??= createStore('qualicode-folder', 'folder'));

export async function loadFolderState(projectId: ID): Promise<FolderSyncState> {
  return (await get<FolderSyncState>(`state:${projectId}`, db())) ?? emptyFolderState(projectId);
}

export function saveFolderState(state: FolderSyncState) {
  return set(`state:${state.projectId}`, state, db());
}

export function peerBaseStore(projectId: ID): PeerBaseStore {
  const k = (file: string) => `base:${projectId}:${file}`;
  return {
    load: (file) => get<Project>(k(file), db()),
    save: (file, p) => set(k(file), p, db()),
    remove: (file) => del(k(file), db()),
  };
}

export async function clearFolderData(projectId: ID) {
  const all = (await keys(db())) as string[];
  await delMany(
    all.filter((k) => k === `state:${projectId}` || k.startsWith(`base:${projectId}:`)),
    db(),
  );
}
