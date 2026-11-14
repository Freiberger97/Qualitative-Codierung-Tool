/**
 * Umbau für die Übersetzung: umschließt deutsche Oberflächentexte mit t('…').
 * Aufruf: node scripts/i18n-wrap.mjs [--dry]  → schreibt die Dateien um und
 * gibt alle Schlüssel nach scripts/i18n-keys.json aus.
 * Erfasst: JSX-Text, Texte in bestimmten Attributen/Eigenschaften, toast(),
 * Dialoge, Fehlermeldungen. Bezeichner, Klassen, Adressen bleiben unberührt.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const DRY = process.argv.includes('--dry');
const ROOT = path.resolve('src');
const FILES = [];
const walk = (d) => {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (/\.tsx?$/.test(f) && !/\.d\.ts$/.test(f)) FILES.push(p);
  }
};
walk(ROOT);

const INCLUDE = (p) => {
  const r = path.relative(ROOT, p).replace(/\\/g, '/');
  if (r.startsWith('i18n/')) return false;
  if (r.startsWith('components/') || r.startsWith('store/') || r === 'App.tsx' || r === 'pwa.ts') return true;
  return [
    'io/webdav.ts', 'io/crypto.ts', 'io/importDocs.ts', 'io/folderSync.ts', 'io/fileBackup.ts', 'io/refi.ts', 'io/taguette.ts',
    'io/google/drive.ts', 'io/google/auth.ts', 'io/google/syncEngine.ts', 'io/google/picker.ts', 'io/google/loadScript.ts',
    'model/merge.ts', 'model/query.ts', 'io/projectFile.ts', 'io/openFile.ts', 'io/sqlite.ts',
  ].includes(r);
};

const ATTRS = new Set(['title', 'placeholder', 'aria-label', 'label', 'alt', 'hint', 'confirmLabel', 'rootLabel', 'reason', 'description', 'emptyText', 'submitLabel']);
const PROPS = new Set(['label', 'title', 'message', 'hint', 'header', 'confirmLabel', 'rootLabel', 'description', 'placeholder', 'reason', 'error', 'subtitle']);
const CALLS_ALL = new Set(['toast', 'choiceDialog', 'setError', 'alert', 'unlockDialog', 'withUnlock']);
const CALLS_FIRST = new Set(['toast', 'setError', 'alert', 'update', 'setUsage', 'replaceProject']);
const ASSIGN_NAMES = new Set(['title', 'message', 'label', 'text', 'hint', 'error', 'tip', 'subtitle']);
const UI_FILE = (f) => /[\\/](components|store)[\\/]/.test(f);
const PUSH_TARGETS = new Set(['notes', 'warnings', 'lost', 'unreadableNotes']);
const ERROR_CTORS = /Error$/;

function isText(s) {
  if (!s || !/[A-Za-zÄÖÜäöüß]{2}/.test(s)) return false;
  if (/^(https?:|mailto:|data:|\.|#|\/)/.test(s)) return false;
  if (/^[a-z0-9_.:/@*+-]+$/.test(s)) return false; // Bezeichner, Klassen, Pfade
  if (/^[A-Z][a-zA-Z]+(Error|Exception)$/.test(s)) return false;
  if (/^(application|text|image)\//.test(s)) return false;
  if (/^[A-Z_]+$/.test(s)) return false;
  return /\s/.test(s) || /^[A-ZÄÖÜ]/.test(s) || /[äöüß]/.test(s);
}

const keys = new Map();
const addKey = (k, file) => {
  if (!keys.has(k)) keys.set(k, new Set());
  keys.get(k).add(path.relative(ROOT, file));
};

let changedFiles = 0;
for (const file of FILES.filter(INCLUDE)) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  // Name der Übersetzungsfunktion: „t“, außer die Datei nutzt „t“ schon selbst
  let usesT = false;
  const scan = (n) => {
    if ((ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isFunctionDeclaration(n)) && n.name && ts.isIdentifier(n.name) && n.name.text === 't') usesT = true;
    // ein bestehender Import { t } aus i18n ist kein Konflikt
    if (ts.isImportSpecifier(n) && n.name.text === 't' && !/i18n['"]/.test(n.parent.parent.parent.moduleSpecifier.getText(sf))) usesT = true;
    ts.forEachChild(n, scan);
  };
  scan(sf);
  const T = usesT ? 'tr' : 't';
  const edits = [];

  const lit = (s) => `${T}(${JSON.stringify(s)})`;
  /** Ersetzt (rekursiv) Textausdrücke; gibt true zurück, wenn etwas ersetzt wurde. */
  function wrapExpr(e) {
    if (!e) return false;
    if (ts.isParenthesizedExpression(e)) return wrapExpr(e.expression);
    if (ts.isConditionalExpression(e)) {
      const a = wrapExpr(e.whenTrue);
      const b = wrapExpr(e.whenFalse);
      return a || b;
    }
    if (ts.isBinaryExpression(e) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(e.operatorToken.kind)) {
      return wrapExpr(e.right);
    }
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) {
      if (!isText(e.text)) return false;
      edits.push({ start: e.getStart(sf), end: e.getEnd(), text: lit(e.text) });
      addKey(e.text, file);
      return true;
    }
    if (ts.isTemplateExpression(e)) {
      let key = e.head.text;
      const args = [];
      e.templateSpans.forEach((sp, i) => {
        key += `{${i}}` + sp.literal.text;
        args.push(src.slice(sp.expression.getStart(sf), sp.expression.getEnd()));
      });
      const plain = key.replace(/\{\d+\}/g, '');
      if (!isText(plain)) return false;
      // verschachtelte Templates nicht anfassen
      if (args.some((a) => a.includes('`'))) return false;
      edits.push({ start: e.getStart(sf), end: e.getEnd(), text: `${T}(${JSON.stringify(key)}, [${args.join(', ')}])` });
      addKey(key, file);
      return true;
    }
    return false;
  }

  function visit(n) {
    // JSX-Text
    if (ts.isJsxText(n)) {
      const raw = n.getText(sf);
      const trimmed = raw.trim();
      if (trimmed && /[A-Za-zÄÖÜäöüß]{2}/.test(trimmed) && !/^[{}()[\]·→←…×|/:,.;!?–-]+$/.test(trimmed)) {
        const lead = raw.match(/^\s*/)[0];
        const trail = raw.match(/\s*$/)[0];
        const key = trimmed.replace(/\s+/g, ' ');
        const startOff = n.getStart(sf) + lead.length;
        const endOff = n.getEnd() - trail.length;
        const pre = lead.length && !lead.includes('\n') ? "{' '}" : '';
        const post = trail.length && !trail.includes('\n') ? "{' '}" : '';
        edits.push({ start: startOff, end: endOff, text: `${pre}{${lit(key)}}${post}` });
        addKey(key, file);
      }
      return;
    }
    // JSX-Ausdrücke mit Texten als Kind: {cond ? 'A' : 'B'}
    if (ts.isJsxExpression(n) && n.expression && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent))) {
      if (wrapExpr(n.expression)) return;
    }
    // Attribute
    if (ts.isJsxAttribute(n) && n.initializer) {
      const name = n.name.getText(sf);
      if (ATTRS.has(name)) {
        const init = n.initializer;
        if (ts.isStringLiteral(init)) {
          if (isText(init.text)) {
            edits.push({ start: init.getStart(sf), end: init.getEnd(), text: `{${lit(init.text)}}` });
            addKey(init.text, file);
          }
          return;
        }
        if (ts.isJsxExpression(init) && init.expression) {
          wrapExpr(init.expression);
          return;
        }
      }
    }
    // Objekt-Eigenschaften
    if (ts.isPropertyAssignment(n)) {
      const name = n.name.getText(sf).replace(/['"]/g, '');
      const parentConst = n.parent?.parent && ts.isVariableDeclaration(n.parent.parent) ? n.parent.parent.name.getText(sf) : '';
      if (PROPS.has(name) || /LABELS?$/.test(parentConst)) {
        if (wrapExpr(n.initializer)) return;
      }
    }
    // Zuweisungen und Deklarationen typischer Textvariablen: title = '…', const title = …
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left) && ASSIGN_NAMES.has(n.left.text)) {
      if (wrapExpr(n.right)) return;
    }
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isIdentifier(n.name) && (ASSIGN_NAMES.has(n.name.text) || /(Title|Label|Text|Message|Extra)$/.test(n.name.text))) {
      wrapExpr(n.initializer);
    }
    // Rückgabewerte in Oberflächen-Dateien (z. B. relativeTime → „gerade eben“)
    if (ts.isReturnStatement(n) && n.expression && UI_FILE(file)) {
      if (wrapExpr(n.expression)) return;
    }
    // Tabellen wie die Tastenkürzel: items: [['Taste', 'Beschreibung'], …]
    if (ts.isArrayLiteralExpression(n) && ts.isArrayLiteralExpression(n.parent) && ts.isPropertyAssignment(n.parent.parent) && n.parent.parent.name.getText(sf) === 'items') {
      n.elements.forEach((el) => wrapExpr(el));
      return;
    }
    // Aufrufe
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const callee = n.expression;
      let name = '';
      if (ts.isIdentifier(callee)) name = callee.text;
      else if (ts.isPropertyAccessExpression(callee)) name = callee.name.text;
      const args = n.arguments ?? [];
      if (ts.isNewExpression(n) && ERROR_CTORS.test(name) && args[0]) wrapExpr(args[0]);
      else if (CALLS_FIRST.has(name) && args[0]) wrapExpr(args[0]);
      else if (CALLS_ALL.has(name)) args.forEach((a) => wrapExpr(a));
      else if ((name === 'push' || name === 'add') && ts.isPropertyAccessExpression(callee) && PUSH_TARGETS.has(callee.expression.getText(sf)) && args[0]) wrapExpr(args[0]);
    }
    ts.forEachChild(n, visit);
  }
  visit(sf);
  if (!edits.length) continue;
  edits.sort((a, b) => b.start - a.start);
  // überlappende Bearbeitungen (äußere gewinnt nicht – innere wurden nicht erzeugt) prüfen
  let out = src;
  let lastStart = Infinity;
  for (const e of edits) {
    if (e.end > lastStart) continue;
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    lastStart = e.start;
  }
  // Import ergänzen
  const rel = path.relative(path.dirname(file), path.join(ROOT, 'i18n')).replace(/\\/g, '/');
  const spec = rel.startsWith('.') ? rel : `./${rel}`;
  const importLine = T === 't' ? `import { t } from '${spec}';\n` : `import { t as tr } from '${spec}';\n`;
  if (!out.includes(`from '${spec}'`)) {
    const imports = [...out.matchAll(/^import [\s\S]*?from ['"][^'"]+['"];\n/gm)];
    const at = imports.length ? imports[imports.length - 1].index + imports[imports.length - 1][0].length : 0;
    out = out.slice(0, at) + importLine + out.slice(at);
  }
  changedFiles++;
  if (!DRY) fs.writeFileSync(file, out);
}
const list = [...keys.keys()].sort((a, b) => a.localeCompare(b, 'de'));
fs.writeFileSync('scripts/i18n-keys.json', JSON.stringify(Object.fromEntries(list.map((k) => [k, [...keys.get(k)].join(', ')])), null, 1));
console.log(`${changedFiles} Dateien, ${list.length} Texte`);
