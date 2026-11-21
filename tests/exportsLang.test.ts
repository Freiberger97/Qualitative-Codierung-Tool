import { describe, it, expect, afterEach } from 'vitest';
import { _setLangForTests } from '../src/i18n';
import { createSampleProject } from '../src/model/sample';
import { segmentsCsv, codebookMarkdown, summaryTableHtml } from '../src/io/exportCodebook';
import { mappingCsv, parseMappingCsv } from '../src/model/anonymize';
import { exportName } from '../src/io/download';

describe('Exporte folgen der Sprache der Oberfläche', () => {
  afterEach(() => _setLangForTests('de'));

  it('deutsch: Semikolon, deutsche Spalten und Absatzangaben', () => {
    const p = createSampleProject();
    const csv = segmentsCsv(p, Object.values(p.segments).slice(0, 1));
    const [head, row] = csv.replace(/^﻿/, '').split('\r\n');
    expect(head.startsWith('Dokument;Fundstelle;Code;')).toBe(true);
    expect(row).toMatch(/;Abs\. \d+/);
    expect(exportName('Worthäufigkeiten', 'Mein Projekt')).toBe('Worthaeufigkeiten_Mein_Projekt');
  });

  it('englisch: Komma, englische Spalten, Überschriften und Dateinamen', () => {
    _setLangForTests('en');
    const p = createSampleProject();
    const csv = segmentsCsv(p, Object.values(p.segments).slice(0, 1));
    const [head, row] = csv.replace(/^﻿/, '').split('\r\n');
    expect(head.startsWith('Document,Location,Code,')).toBe(true);
    expect(row).toMatch(/,para\. \d+/);
    expect(codebookMarkdown(p).split('\n')[0]).toBe(`# Coding guide: ${p.name}`);
    expect(summaryTableHtml(p, { documentIds: [], codeIds: [], withCase: true, withVariables: false })).toContain('<html lang="en">');
    expect(exportName('Worthäufigkeiten', 'My project')).toBe('Word_frequencies_My_project');
    // Zuordnungsliste wird in beiden Sprachen wieder eingelesen
    const back = parseMappingCsv(mappingCsv([{ find: 'Müller', replace: '[A]', regex: true }]));
    expect(back).toEqual([{ find: 'Müller', replace: '[A]', regex: true }]);
  });
});
