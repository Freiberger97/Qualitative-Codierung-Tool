import { produce } from 'immer';
import {
  combineFolderProject,
  emptyFolderState,
  folderSyncOnce,
  ownFileName,
  scanFolderProjects,
  serializeFolderFile,
  slugify,
  type DirLike,
  type FileLike,
  type FolderSyncState,
  type Participant,
  type PeerBaseStore,
} from '../src/io/folderSync';
import { createSampleProject } from '../src/model/sample';
import { addCode, deleteCode } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import { sameContent } from '../src/model/merge';
import type { Project } from '../src/model/types';

/** Gemeinsamer Ordner im Speicher (wie ein von Nextcloud abgeglichener Ordner). */
class MemDir implements DirLike {
  kind = 'directory' as const;
  name = 'Geteilt';
  files = new Map<string, { content: string; lastModified: number }>();
  private clock = 1000;
  writes: string[] = [];

  async *entries(): AsyncIterable<[string, { kind: 'file' | 'directory' }]> {
    for (const name of Array.from(this.files.keys())) yield [name, { kind: 'file' }];
    yield ['Unterordner', { kind: 'directory' }];
  }
  async getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileLike> {
    if (!this.files.has(name)) {
      if (!opts?.create) throw new DOMException('not found', 'NotFoundError');
      this.files.set(name, { content: '', lastModified: ++this.clock });
    }
    return {
      kind: 'file',
      name,
      getFile: async () => {
        const f = this.files.get(name)!;
        return { text: async () => f.content, lastModified: f.lastModified, size: f.content.length };
      },
      createWritable: async () => {
        let buf = '';
        return {
          write: async (d: string | Blob) => {
            buf += typeof d === 'string' ? d : await d.text();
          },
          close: async () => {
            this.files.set(name, { content: buf, lastModified: ++this.clock });
            this.writes.push(name);
          },
        };
      },
    };
  }
  async removeEntry(name: string) {
    this.files.delete(name);
  }
}

class MemBases implements PeerBaseStore {
  m = new Map<string, Project>();
  async load(f: string) {
    return this.m.get(f);
  }
  async save(f: string, p: Project) {
    this.m.set(f, p);
  }
  async remove(f: string) {
    this.m.delete(f);
  }
}

interface Person {
  who: Participant;
  project: Project;
  state: FolderSyncState;
  bases: MemBases;
  lastWritten: Project | null;
}

function person(name: string, id: string, project: Project): Person {
  return { who: { id, name }, project, state: emptyFolderState(project.id), bases: new MemBases(), lastWritten: null };
}

async function sync(dir: MemDir, p: Person) {
  const r = await folderSyncOnce(dir, p.project, p.who, p.state, p.bases, p.lastWritten);
  p.project = r.project;
  p.state = r.state;
  p.lastWritten = r.project;
  return r;
}

const names = (p: Project) => Object.values(p.codes).map((c) => c.name);

describe('Zusammenarbeit über einen gemeinsamen Ordner', () => {
  it('jede Person schreibt nur ihre eigene Datei; Änderungen kommen bei allen an', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const anna = person('Anna Müller', 'a1b2c3', start);
    const r1 = await sync(dir, anna);
    expect(r1.wrote).toBe(true);
    expect(Array.from(dir.files.keys())).toEqual([ownFileName(start, anna.who)]);
    expect(ownFileName(start, anna.who)).toBe('beispiel-erleben-von-homeoffice.anna-muller-a1b2.qcproj');

    // Ben öffnet das Projekt aus dem Ordner
    const { projects } = await scanFolderProjects(dir);
    expect(projects).toHaveLength(1);
    const ben = person('Ben', 'b9b9b9', combineFolderProject(projects[0]));
    expect(ben.project.id).toBe(start.id);
    await sync(dir, ben);
    expect(dir.files.size).toBe(2);

    // parallel arbeiten
    anna.project = produce(anna.project, (d) => {
      addCode(d, { name: 'Code von Anna' });
    });
    ben.project = produce(ben.project, (d) => {
      addCode(d, { name: 'Code von Ben' });
      const doc = Object.values(d.documents)[0];
      addSegment(d.segments, doc.id, Object.values(d.codes).find((c) => c.name === 'Isolation')!.id, 0, 9);
    });
    await sync(dir, anna);
    const rb = await sync(dir, ben);
    expect(rb.mergedFrom).toEqual(['Anna Müller']);
    const ra = await sync(dir, anna);
    expect(ra.mergedFrom).toEqual(['Ben']);
    expect(names(anna.project)).toEqual(expect.arrayContaining(['Code von Anna', 'Code von Ben']));
    expect(sameContent(anna.project, ben.project)).toBe(true);

    // Danach ist alles stabil: keine Schreibvorgänge mehr
    dir.writes = [];
    await sync(dir, ben);
    await sync(dir, anna);
    expect(dir.writes).toEqual([]);
  });

  it('Löschungen werden weitergegeben', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const anna = person('Anna', 'aaaa11', start);
    const ben = person('Ben', 'bbbb22', start);
    await sync(dir, anna);
    await sync(dir, ben);
    await sync(dir, anna);
    const id = Object.values(start.codes).find((c) => c.name === 'Bewegungsmangel')!.id;
    anna.project = produce(anna.project, (d) => {
      deleteCode(d, id);
    });
    await sync(dir, anna);
    await sync(dir, ben);
    expect(ben.project.codes[id]).toBeUndefined();
  });

  it('Umbenennen des Projekts ersetzt die eigene Datei', async () => {
    const dir = new MemDir();
    const anna = person('Anna', 'aaaa11', createSampleProject());
    await sync(dir, anna);
    anna.project = produce(anna.project, (d) => {
      d.name = 'Neuer Name';
    });
    await sync(dir, anna);
    expect(Array.from(dir.files.keys())).toEqual(['neuer-name.anna-aaaa.qcproj']);
  });

  it('ignoriert fremde Projekte und halb übertragene Dateien', async () => {
    const dir = new MemDir();
    const p = createSampleProject();
    const other = createSampleProject();
    const anna = person('Anna', 'aaaa11', p);
    dir.files.set('anderes.ben-1111.qcproj', { content: serializeFolderFile(other, { id: '1111', name: 'Ben' }), lastModified: 5 });
    dir.files.set('kaputt.carla-2222.qcproj', { content: '{"format":"qualicode-project","proj', lastModified: 6 });
    dir.files.set('notizen.txt', { content: 'egal', lastModified: 7 });
    const r = await sync(dir, anna);
    expect(r.otherProjects).toEqual(['anderes.ben-1111.qcproj']);
    expect(r.unreadable).toEqual(['kaputt.carla-2222.qcproj']);
    expect(sameContent(anna.project, p)).toBe(true);
    // Sobald die Datei vollständig ist, wird sie übernommen
    const carla = produce(p, (d) => {
      addCode(d, { name: 'von Carla' });
    });
    dir.files.set('kaputt.carla-2222.qcproj', { content: serializeFolderFile(carla, { id: '2222', name: 'Carla' }), lastModified: 8 });
    const r2 = await sync(dir, anna);
    expect(r2.mergedFrom).toEqual(['Carla']);
    expect(names(anna.project)).toContain('von Carla');
  });

  it('erzeugt lesbare, eindeutige Dateinamen', () => {
    expect(slugify('Ärger & Überstunden – Studie 2026')).toBe('arger-uberstunden-studie-2026');
    expect(slugify('Straße')).toBe('strasse');
  });
});
