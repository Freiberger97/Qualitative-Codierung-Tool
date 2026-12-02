// importQdpx entpackt nur Projektbeschreibung und Texte, nicht Audio/Video/PDF-Quellen (bei echten
// MAXQDA/NVivo/ATLAS.ti-Projekten oft hunderte MB). Sichtbar gemacht über einen Medieneintrag mit
// einer von fflate nicht unterstützten Kompression (Deflate64, Methode 9 – Windows nutzt sie für
// große Dateien): Wird der Eintrag nicht entpackt, gelingt der Import der Textquellen.
import { unzipSync, zipSync } from 'fflate';
import { exportQdpx, importQdpx } from '../src/io/refi';
import { createSampleProject } from '../src/model/sample';

function withMediaEntry(qdpx: Uint8Array, method: number): Uint8Array {
  const files = unzipSync(qdpx);
  const media = new Uint8Array(64 * 1024).fill(7);
  const zip = zipSync({ ...files, 'sources/interview_01.mp4': [media, { level: 0 }] });
  // Kompressionsmethode des Medieneintrags umschreiben (lokaler Kopf: +8, Zentralverzeichnis: +10)
  const name = new TextEncoder().encode('sources/interview_01.mp4');
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const matchesName = (at: number) => name.every((b, i) => zip[at + i] === b);
  for (let i = 0; i < zip.length - 46; i++) {
    const sig = dv.getUint32(i, true);
    if (sig === 0x04034b50 && matchesName(i + 30)) dv.setUint16(i + 8, method, true);
    if (sig === 0x02014b50 && matchesName(i + 46)) dv.setUint16(i + 10, method, true);
  }
  return zip;
}

describe('QDPX-Import entpackt nur, was er braucht', () => {
  it('ein nicht benötigter Medieneintrag verhindert den Import der Texte nicht', () => {
    const p = createSampleProject();
    const data = withMediaEntry(exportQdpx(p), 9);
    const { project } = importQdpx(data);
    expect(Object.keys(project.documents).length).toBe(Object.keys(p.documents).length);
  });
});
