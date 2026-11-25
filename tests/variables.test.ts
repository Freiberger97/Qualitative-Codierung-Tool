import { describe, it, expect } from 'vitest';
import { addDocument, createEmptyProject } from '../src/model/projectOps';
import { applyVariableImport, planPaste, planVariableImport, renameVariable, variablesRows } from '../src/model/variables';
import { parseCsv } from '../src/model/csv';

function setup() {
  const p = createEmptyProject('P');
  const a = addDocument(p, 'Interview A', 'x');
  const b = addDocument(p, 'Interview B', 'x');
  const c = addDocument(p, 'Gespräch Müller', 'x');
  p.variableNames = ['Alter'];
  a.variables = { Alter: '34' };
  return { p, a, b, c };
}

describe('Dokumentvariablen als Tabelle', () => {
  it('plant den Import: ordnet Dokumente am Namen zu, legt neue Variablen an, leere Zellen ändern nichts', () => {
    const { p, a, b, c } = setup();
    const rows = parseCsv('Dokument;alter;Geschlecht\ninterview a.docx;35;w\nInterview B;;m\nGESPRACH MULLER;51;\nUnbekannt;20;d');
    const plan = planVariableImport(p, rows);
    expect(plan.newVariables).toEqual(['Geschlecht']);
    expect(plan.unmatched).toEqual(['Unbekannt']);
    expect(plan.matchedDocuments).toBe(3);
    expect(plan.changes).toBe(4);
    applyVariableImport(p, plan);
    expect(p.variableNames).toEqual(['Alter', 'Geschlecht']);
    expect(a.variables).toEqual({ Alter: '35', Geschlecht: 'w' });
    expect(b.variables).toEqual({ Geschlecht: 'm' });
    expect(c.variables).toEqual({ Alter: '51' });
    // zweiter Import derselben Datei ändert nichts mehr
    expect(planVariableImport(p, rows).changes).toBe(0);
  });

  it('exportiert die Tabelle und liest sie wieder ein', () => {
    const { p } = setup();
    const rows = variablesRows(p, 'Dokument');
    expect(rows).toEqual([['Dokument', 'Alter'], ['Interview A', '34'], ['Interview B', ''], ['Gespräch Müller', '']]);
    expect(planVariableImport(p, rows).changes).toBe(0);
  });

  it('trägt eingefügte Zellen ab der gewählten Zelle ein', () => {
    const { a, b, c } = setup();
    const changes = planPaste([a.id, b.id, c.id], ['Alter', 'Ort'], 1, 0, [['40', 'Leipzig', 'zu viel'], ['41', 'Halle'], ['99', 'außerhalb']]);
    expect(changes).toEqual([
      { documentId: b.id, name: 'Alter', value: '40' },
      { documentId: b.id, name: 'Ort', value: 'Leipzig' },
      { documentId: c.id, name: 'Alter', value: '41' },
      { documentId: c.id, name: 'Ort', value: 'Halle' },
    ]);
  });

  it('benennt Variablen um und nimmt die Werte mit', () => {
    const { p, a } = setup();
    expect(renameVariable(p, 'Alter', 'Alter (Jahre)')).toBe(true);
    expect(p.variableNames).toEqual(['Alter (Jahre)']);
    expect(a.variables).toEqual({ 'Alter (Jahre)': '34' });
    expect(renameVariable(p, 'Alter (Jahre)', ' ')).toBe(false);
  });
});
