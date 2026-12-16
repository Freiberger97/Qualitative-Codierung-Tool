import type { DirLike, FileLike, PeerBaseStore } from '../src/io/folderSync';
import type { Project } from '../src/model/types';

/** Wird vor dem Lesen bzw. Schreiben einer Datei aufgerufen; darf warten (Zeitpunkte erzwingen) oder werfen (Fehler). */
export type AccessHook = (op: 'read' | 'write', path: string) => Promise<void>;
const hooks = new WeakMap<MemDir, AccessHook>();

/** Gemeinsamer Ordner im Speicher (wie ein von Nextcloud abgeglichener Ordner), mit Unterordnern. */
export class MemDir implements DirLike {
  kind = 'directory' as const;
  files = new Map<string, { content: string; lastModified: number }>();
  dirs = new Map<string, MemDir>();
  writes: string[] = [];
  private static clock = 1000;
  constructor(public name = 'Geteilt', private root?: MemDir) {}

  /** Für Tests: Zugriffe auf Dateien dieses Ordners (und seiner Unterordner) abfangen */
  setHook(hook: AccessHook | null) {
    if (hook) hooks.set(this, hook);
    else hooks.delete(this);
  }
  private async hook(op: 'read' | 'write', name: string) {
    await hooks.get(this.root ?? this)?.(op, this.root ? `${this.name}/${name}` : name);
  }

  async *entries(): AsyncIterable<[string, { kind: 'file' | 'directory' }]> {
    for (const name of Array.from(this.files.keys())) yield [name, { kind: 'file' }];
    for (const name of Array.from(this.dirs.keys())) yield [name, { kind: 'directory' }];
  }
  async getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<DirLike> {
    let d = this.dirs.get(name);
    if (!d) {
      if (!opts?.create) throw new DOMException('not found', 'NotFoundError');
      this.dirs.set(name, (d = new MemDir(name, this.root ?? this)));
    }
    return d;
  }
  async getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileLike> {
    if (!this.files.has(name)) {
      if (!opts?.create) throw new DOMException('not found', 'NotFoundError');
      this.files.set(name, { content: '', lastModified: ++MemDir.clock });
    }
    return {
      kind: 'file',
      name,
      getFile: async () => {
        const f = this.files.get(name)!;
        return {
          text: async () => {
            await this.hook('read', name);
            return f.content;
          },
          lastModified: f.lastModified,
          size: f.content.length,
        };
      },
      createWritable: async () => {
        let buf = '';
        return {
          write: async (d: string | Blob) => {
            buf += typeof d === 'string' ? d : await d.text();
          },
          close: async () => {
            await this.hook('write', name);
            this.files.set(name, { content: buf, lastModified: ++MemDir.clock });
            (this.root ?? this).writes.push(this.root ? `${this.name}/${name}` : name);
          },
        };
      },
    };
  }
  async removeEntry(name: string) {
    this.files.delete(name);
  }
}

export class MemBases implements PeerBaseStore {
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

