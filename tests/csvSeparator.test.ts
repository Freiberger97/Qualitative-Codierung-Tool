// parseCsv: Trennzeichen der Kopfzeile gilt für die Datei. Deutsches Excel speichert mit „;“ und setzt
// Kommas in Zellen nicht in Anführungszeichen – sie dürfen eine Zeile nicht zerschneiden.

import { parseCsv } from '../src/model/csv';
import { parseMappingCsv } from '../src/model/anonymize';
import { planVariableImport } from '../src/model/variables';
import { addDocument, createEmptyProject } from '../src/model/projectOps';

describe('CSV aus deutschem Excel (Semikolon, Kommas unquotiert)', () => {
  it('Variablen-Import: Wert mit mehreren Kommas bleibt eine Zelle', () => {
    const csv = 'Dokument;Beruf\r\nInterview 1;Pflege\r\nInterview 2;Pflege, Teilzeit, befristet\r\n';
    const rows = parseCsv(csv);
    expect(rows[2]).toEqual(['Interview 2', 'Pflege, Teilzeit, befristet']);

    const p = createEmptyProject('P');
    addDocument(p, 'Interview 1', 'a');
    addDocument(p, 'Interview 2', 'b');
    const plan = planVariableImport(p, rows);
    expect(plan.unmatched).toEqual([]);
  });

  it('Anonymisierungsliste: Original mit Kommas wird nicht zerlegt', () => {
    const csv = 'Original;Pseudonym\r\nKlinik am See, Station 3, Haus B;[Ort 1]\r\nMüller;[Person A]\r\n';
    const rules = parseMappingCsv(csv);
    expect(rules[0]).toMatchObject({ find: 'Klinik am See, Station 3, Haus B', replace: '[Ort 1]' });
  });
});
