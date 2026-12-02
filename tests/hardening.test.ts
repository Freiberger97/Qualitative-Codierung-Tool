import { segClass, segIdOfClass } from '../src/components/viewer/segClass';
import { parseProjectFile, serializeProject } from '../src/io/projectFile';
import { codebookHtml, segmentsHtml } from '../src/io/exportCodebook';
import { codedDocumentHtml } from '../src/io/exportCodedDocument';
import { createSampleProject } from '../src/model/sample';

describe('Härtung gegen präparierte Projektdateien', () => {
  it('Codierungs-IDs ergeben gültige, umkehrbare CSS-Klassen', () => {
    const uuid = '3f2a9c1e-0b7d-4c55-9a10-6e2f8d7c1b2a';
    expect(segClass(uuid)).toBe(`s-${uuid}`);
    for (const id of [uuid, 'x} body{display:none', '{GUID-1}', 'a_b', 'ü 😀']) {
      const cls = segClass(id);
      expect(cls).toMatch(/^s-[A-Za-z0-9_-]+$/);
      expect(segIdOfClass(cls)).toBe(id);
    }
    expect(segIdOfClass('tx')).toBeNull();
  });

  it('Codierungen mit ungültigen Positionen werden beim Laden verworfen', () => {
    const p = createSampleProject();
    const [a, b] = Object.keys(p.segments);
    const raw = JSON.parse(serializeProject(p));
    raw.project.segments[a].start = 'x';
    delete raw.project.segments[b].end;
    const loaded = parseProjectFile(JSON.stringify(raw));
    expect(loaded.segments[a]).toBeUndefined();
    expect(loaded.segments[b]).toBeUndefined();
    expect(Object.keys(loaded.segments).length).toBe(Object.keys(p.segments).length - 2);
  });

  it('HTML-Exporte verbieten Skripte (auch im Druckfenster)', () => {
    const p = createSampleProject();
    const doc = Object.values(p.documents)[0];
    for (const html of [codebookHtml(p), codebookHtml(p, { forWord: true }), segmentsHtml(p, Object.values(p.segments), 'x'), codedDocumentHtml(p, doc.id)])
      expect(html).toContain(`Content-Security-Policy" content="default-src 'none'`);
  });
});
