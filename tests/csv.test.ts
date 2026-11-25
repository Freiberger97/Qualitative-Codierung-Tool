import { describe, it, expect, afterEach } from 'vitest';
import { parseCsv, toCsv } from '../src/model/csv';
import { mappingCsv, parseMappingCsv } from '../src/model/anonymize';
import { _setLangForTests } from '../src/i18n';

describe('CSV lesen und schreiben', () => {
  afterEach(() => _setLangForTests('de'));

  it('erkennt Semikolon, Komma und Tab; schützt Trennzeichen und Zeilenumbrüche in Zellen', () => {
    expect(parseCsv('a;b;c\n1;2;3')).toEqual([['a', 'b', 'c'], ['1', '2', '3']]);
    expect(parseCsv('a,b\r\n"x, y","z ""q"""\r\n')).toEqual([['a', 'b'], ['x, y', 'z "q"']]);
    expect(parseCsv('﻿Name\tAlter\nAnna\t34\n\nBen\t\n')).toEqual([['Name', 'Alter'], ['Anna', '34'], ['Ben', '']]);
    expect(parseCsv('a;"Zeile 1\nZeile 2";c')).toEqual([['a', 'Zeile 1\nZeile 2', 'c']]);
    // Dezimalkomma in einer Semikolon-Datei bleibt in der Zelle
    expect(parseCsv('Fall;Stunden\nA;38,5')).toEqual([['Fall', 'Stunden'], ['A', '38,5']]);
  });

  it('schreibt so, dass jede Sprachfassung die Datei wieder lesen kann', () => {
    const rows = [['Name', 'Notiz'], ['Müller, Anna', 'a;b'], ['Ben', 'x\ty']];
    const de = toCsv(rows);
    expect(parseCsv(de)).toEqual(rows);
    _setLangForTests('en');
    const en = toCsv(rows);
    expect(en).toContain('Name,Notiz');
    expect(parseCsv(en)).toEqual(rows);
    // Zuordnungsliste mit Komma im Namen: deutsch geschrieben, überall lesbar
    _setLangForTests('de');
    const list = mappingCsv([{ find: 'Müller, Anna', replace: '[Person A]' }]);
    expect(parseMappingCsv(list)).toEqual([{ find: 'Müller, Anna', replace: '[Person A]', regex: false }]);
  });
});
