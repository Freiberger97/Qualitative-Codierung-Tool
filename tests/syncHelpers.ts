// Gemeinsame Hilfen für die Abgleich-Tests (kein Test).
import { emptyFolderState, folderSyncOnce, type DirLike, type FolderSyncState, type Participant } from '../src/io/folderSync';
import { MemBases } from './memFolder';
import type { Project } from '../src/model/types';

export interface Person {
  who: Participant;
  project: Project;
  /** Abgleichzustand + Ausgangsstände (in der App: IndexedDB, von allen Tabs geteilt) */
  shared: { state: FolderSyncState; bases: MemBases };
  lastWritten: Project | null;
}
export const person = (name: string, id: string, project: Project, shared?: Person['shared']): Person => ({
  who: { id, name },
  project,
  shared: shared ?? { state: emptyFolderState(project.id), bases: new MemBases() },
  lastWritten: null,
});
/** ein Abgleich, wie ihn folderService.syncFolderNow ausführt */
export async function sync(dir: DirLike, p: Person) {
  const r = await folderSyncOnce(dir, p.project, p.who, p.shared.state, p.shared.bases, p.lastWritten);
  p.project = r.project;
  p.shared.state = r.state;
  p.lastWritten = r.writeBlocked ? null : r.project;
  return r;
}
export async function rounds(dir: DirLike, people: Person[], n = 2) {
  for (let i = 0; i < n; i++) for (const p of people) await sync(dir, p);
}
export const codeNames = (p: Project) => Object.values(p.codes).map((c) => c.name);
export const docNames = (p: Project) => Object.values(p.documents).map((d) => d.name);
export const DAV = { url: 'https://cloud.example.org/remote.php/dav/files/anna/Projekt/', user: 'anna', password: 'app-pass' };
