// Drei Personen, gemeinsamer Ordner. Wer bei „beide haben dasselbe Feld geändert“
// gewinnt, entscheidet der Änderungszeitpunkt DIESES Feldes – nicht der des ganzen Objekts. Sonst
// fiele die Entscheidung bei einer Person, die danach etwas anderes am selben Objekt ändert, anders
// aus als bei den anderen, die schon entschieden und ihre Datei als Ausgangsstand gemerkt
// haben – dauerhaft verschiedene Stände, ohne dass der Abgleich es bemerkt.
import { sameContent } from '../src/model/merge';
import { createSampleProject } from '../src/model/sample';
import { MemDir } from './memFolder';
import { person, rounds, sync } from './syncHelpers';
import { apply } from './syncFuzz';

describe('drei Personen – dieselbe Kollision, verschiedene Entscheidungen', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-03-01T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());
  const at = (s: number) => vi.setSystemTime(new Date(Date.UTC(2027, 2, 1, 10, 0, s)));

  it('Ben und Cleo tragen verschiedene „Branche“ ein, Ben ändert danach das Memo desselben Dokuments', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const doc = Object.values(start.documents)[0];
    const anna = person('Anna', 'aaaa11', start);
    const ben = person('Ben', 'bbbb22', start);
    const cleo = person('Cleo', 'cccc33', start);
    await rounds(dir, [anna, ben, cleo], 2);

    at(10);
    apply(ben, (d) => void (d.documents[doc.id].variables.Branche = 'Logistik'));
    await sync(dir, ben);
    at(15);
    apply(cleo, (d) => void (d.documents[doc.id].variables.Branche = 'Handel'));
    await sync(dir, cleo); // Cleo: ihre Eintragung ist neuer → Handel
    await sync(dir, anna); // Anna: ebenso → Handel (Bens Datei wird ihr Ausgangsstand)
    at(17);
    apply(ben, (d) => void (d.documents[doc.id].memo = 'Interview wurde gekürzt.')); // Ben, noch ohne Abgleich
    at(20);
    await rounds(dir, [ben, anna, cleo], 4);
    dir.writes = [];
    await rounds(dir, [ben, anna, cleo], 2);

    const vals = [anna, ben, cleo].map((p) => `${p.who.name}: ${p.project.documents[doc.id].variables.Branche}`);
    expect.soft(new Set(vals.map((v) => v.split(': ')[1])).size).toBe(1); // alle gleich
    expect.soft(vals).toEqual(['Anna: Handel', 'Ben: Handel', 'Cleo: Handel']); // die zuletzt eingetragene Fassung
    expect.soft(sameContent(anna.project, ben.project)).toBe(true);
    expect.soft(dir.writes.length).toBe(0);
  });
});
