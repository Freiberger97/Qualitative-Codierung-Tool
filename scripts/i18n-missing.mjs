/** Listet Schlüssel, die im Quelltext mit t()/tr() verwendet werden, aber im englischen Katalog fehlen. */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
const en = JSON.parse(fs.readFileSync('src/i18n/en.json', 'utf8'));
const used = new Set();
const walk = (d) => fs.readdirSync(d).forEach((f) => { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) && scan(p); });
function scan(file) {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const v = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['t', 'tr', 'tn'].includes(n.expression.text)) {
      const count = n.expression.text === 'tn' ? 2 : 1;
      n.arguments.slice(0, count).forEach((a) => (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) && used.add(a.text));
    }
    ts.forEachChild(n, v);
  };
  v(sf);
}
walk('src');
const missing = [...used].filter((k) => !(k in en)).sort();
const unused = Object.keys(en).filter((k) => !used.has(k));
fs.writeFileSync('scripts/i18n-missing.json', JSON.stringify(Object.fromEntries(missing.map((k) => [k, ''])), null, 1));
if (process.argv.includes('--prune')) {
  for (const k of unused) delete en[k];
  fs.writeFileSync('src/i18n/en.json', JSON.stringify(Object.fromEntries(Object.entries(en).sort(([a], [b]) => (a < b ? -1 : 1))), null, 1) + '\n');
}
console.log(`verwendet ${used.size}, fehlend ${missing.length}, ungenutzt ${unused.length}`);
