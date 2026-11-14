/** Listet deutsche Texte in der Oberfläche, die (noch) nicht mit t() übersetzt werden. */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve('src');
const files = [];
const walk = (d) => fs.readdirSync(d).forEach((f) => { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) && files.push(p); });
walk(path.join(ROOT, 'components'));
walk(path.join(ROOT, 'store'));
files.push(path.join(ROOT, 'App.tsx'), path.join(ROOT, 'pwa.ts'));
const GERMAN = /[äöüßÄÖÜ]|\b(und|der|die|das|nicht|mit|für|eine?|ist|zu|von|auf|oder|Sie|werden|wird|alle|keine|noch|wählen|Dokument|Codes|Segmente)\b/;
const SKIP = /^(qualicode|application\/|text\/|[a-z-]+$)/;
let n = 0;
for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = (node, inT) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ['t', 'tr'].includes(node.expression.text)) inT = true;
    if (ts.isImportDeclaration(node)) return;
    let text = null;
    if (!inT && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) text = node.text;
    else if (!inT && ts.isTemplateExpression(node)) text = node.head.text + node.templateSpans.map((s) => '…' + s.literal.text).join('');
    else if (!inT && ts.isJsxText(node)) text = node.text.trim();
    if (text && GERMAN.test(text) && !SKIP.test(text)) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      console.log(`${path.relative(ROOT, file)}:${line + 1}: ${text.replace(/\s+/g, ' ').slice(0, 110)}`);
      n++;
    }
    ts.forEachChild(node, (c) => visit(c, inT));
  };
  visit(sf, false);
}
console.log(`${n} Stellen`);
