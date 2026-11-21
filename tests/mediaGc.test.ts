import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { saveMedia, saveOriginal, mediaKeys } from '../src/io/mediaStore';
import { saveProject } from '../src/io/persistence';
import { addDocument, createEmptyProject } from '../src/model/projectOps';
import { collectMediaGarbage } from '../src/store/mediaGc';
import { useStore } from '../src/store/store';

describe('Aufräumen verwaister Aufnahmen und PDFs', () => {
  it('entfernt nur Dateien von Dokumenten, die es nirgends mehr gibt', async () => {
    const stored = createEmptyProject('gespeichert');
    const kept = addDocument(stored, 'A', 'Text');
    await saveProject(stored);
    const open = createEmptyProject('geöffnet');
    const openDoc = addDocument(open, 'B', 'Text');
    useStore.setState({ project: open });
    const blob = new Blob(['x']);
    await saveMedia(kept.id, blob);
    await saveOriginal(kept.id, blob);
    await saveMedia(openDoc.id, blob);
    await saveMedia('geloescht', blob);
    await saveOriginal('geloescht', blob);
    expect(await collectMediaGarbage()).toBe(2);
    expect((await mediaKeys()).sort()).toEqual([kept.id, openDoc.id, `orig:${kept.id}`].sort());
  });
});
