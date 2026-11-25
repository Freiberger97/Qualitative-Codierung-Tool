import { createStore, get, set, del } from 'idb-keyval';
import type { ID, Project } from '../../model/types';
import type { PrevBase, SyncLink } from './syncEngine';

/** Verknüpfung Projekt ↔ Drive-Datei und gemeinsamer Ausgangsstand (Basis) je Projekt. */
let store: ReturnType<typeof createStore> | null = null;
const db = () => (store ??= createStore('qualicode-sync', 'sync'));

export const getLink = (projectId: ID) => get<SyncLink>(`link:${projectId}`, db());
export const setLink = (link: SyncLink) => set(`link:${link.projectId}`, link, db());
export const getBase = (projectId: ID) => get<Project>(`base:${projectId}`, db());
export const setBase = (projectId: ID, base: Project) => set(`base:${projectId}`, base, db());

/** Ausgangsstand vor dem letzten eigenen Hochladen (zum Auffangen überschriebener Fassungen) */
export const getPrevBase = (projectId: ID) => get<PrevBase>(`prev:${projectId}`, db());
export const setPrevBase = (projectId: ID, prev: PrevBase | null) => (prev ? set(`prev:${projectId}`, prev, db()) : del(`prev:${projectId}`, db()));

export async function removeSync(projectId: ID) {
  await del(`link:${projectId}`, db());
  await del(`base:${projectId}`, db());
  await del(`prev:${projectId}`, db());
}
